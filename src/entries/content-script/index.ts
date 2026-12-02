// This file is the entry point for the content script（WXT 入口：src/entrypoints/content.ts）
//
// 此入口应保持轻量（仅做"当前页面是否需要挂载"的判断），
// 重资源（Vue/组件库/站点包）都在 content-scripts/cs-app.js 中，确认需要挂载后才由后台注入当前 frame；
// social 匹配判断经消息由 offscreen 代查，避免把 social 包打进引导（见 issue #1467）。
//
// 性能说明（见 docs/performance-audit.md P1-3）：引导在每次页面加载时都会执行，
// 早期实现通过 getExtStorage 读取**整份** config 与 metadata（其中 metadata 含
// 所有站点配置与 lastUserInfo，体积可达数百 KB ~ MB 级）却只用到 2~3 个字段。
// 现改为 getExtStoragePath 精确取值，跨进程传输量与反序列化开销都降为常数级。

import { getHostFromUrl } from "@ptd/site/utils/html.ts";
import { matchSocialPageHost } from "@ptd/social/hosts.ts";

import { sendMessage } from "@/messages.ts";
import { setContentScriptAppProps } from "@/shared/contentScriptApp.ts";
import type { IConfigPiniaStorageSchema } from "@/shared/types/storages/config.ts";

/** 首次注入失败后的重试间隔（毫秒） */
const APP_INJECT_RETRY_DELAY = 300;

/**
 * 交给 offscreen 做社交站点匹配的 URL：只取 `origin + pathname`。
 * 完整 `location.href` 可能带 `passkey` / 一次性 token 等查询参数，而匹配逻辑本身只用 origin+pathname
 * （见 `@ptd/social` 的 matchSocialPageUrl），减少凭据在跨上下文消息链路里的暴露面。
 */
function getSocialMatchUrl(): string {
  try {
    return `${window.location.origin}${window.location.pathname}`;
  } catch {
    return window.location.href;
  }
}

async function loadApp(props: Parameters<(typeof import("./app/init.ts"))["mountApp"]>[1]) {
  // 挂载参数先放到 isolated world 的 globalThis，再请后台用 scripting.executeScript 把
  // content-scripts/cs-app.js 注入当前 frame（UI 侧在 app/entry.ts 里取走参数并挂载）。
  // 这样站点页面不需要访问任何扩展内的 JS chunk（不再暴露 assets/* / vendor/* 为 WAR）。
  setContentScriptAppProps(props);
  console.debug("[PTD] requesting content script app injection");

  try {
    await sendMessage("injectContentScriptApp", undefined);
  } catch (firstError) {
    // 常见于：扩展刚重载、service worker 正在唤醒的瞬时失败。重试一次，仍失败则抛出，
    // 交由引导链外层的 catch 降级。
    console.warn("[PTD] failed to inject content script app, retrying once...", firstError);
    await new Promise((resolve) => setTimeout(resolve, APP_INJECT_RETRY_DELAY));
    await sendMessage("injectContentScriptApp", undefined);
  }

  console.debug("[PTD] content script app injected");
}

let bootstrapDataPromise: Promise<any> | null = null;

function getContentScriptBootstrapData() {
  bootstrapDataPromise ??= sendMessage("getContentScriptBootstrapData", undefined);
  return bootstrapDataPromise;
}

sendMessage("getExtStoragePath", {
  key: "config",
  path: "contentScript",
  defaultValue: {},
})
  .then(async (contentScriptConfig) => {
    const contentScript = (contentScriptConfig ?? {}) as IConfigPiniaStorageSchema["contentScript"];

    if (contentScript.enabled ?? true) {
      const host = getHostFromUrl(window.location.href); // 获取当前页面的 host

      // P1：先在本地按 host 后缀预筛（只有 6 组域名），命中才去问 offscreen。
      // 否则每个普通网页都会先发 ensureOffscreenDocument 再发 matchSocialPage，
      // 为一次必然落空的匹配唤醒 offscreen 文档并多做两次跨进程往返。
      // 用 hostname（不含端口），与 matchSocialPageUrl 内部的 parsed.hostname 保持一致。
      if ((contentScript.enabledAtSocialSite ?? true) && matchSocialPageHost(window.location.hostname)) {
        // B2-3：社交站点匹配是可选的旁路（消息会先唤醒/创建 offscreen 文档），它的失败
        // （offscreen 创建失败、被回收、端口断开…）不得阻断后续的 PT 站点识别与挂载。
        // 失败按「不是社交站点」降级；这里刻意不新增 console 调用 —— 引导包是每次页面加载都要执行
        // 的轻量入口（console 基线由 eslint-suppressions 固定），且该失败不影响用户功能。
        const socialSite = await sendMessage("matchSocialPage", getSocialMatchUrl()).catch(() => null);
        if (socialSite) {
          if (
            Array.isArray(contentScript.disabledSocialSites) &&
            contentScript.disabledSocialSites.includes(socialSite)
          ) {
            return;
          }
          console.debug(`[PTD] Social site detected: ${socialSite}, loading app...`);
          await loadApp({ socialSite, ...(await getContentScriptBootstrapData()) });
          return; // 找到匹配的 social site 后，直接加载应用并退出
        }
      }

      // 优先读独立的 siteIndex 小 key（见 docs/performance-audit.md P2-17）：
      // metadata 很大且会被高频写入反复失效，这里只需要 host → siteId 映射表。
      // 旧数据（尚未生成 siteIndex）时回落到 metadata。
      let siteHostMap = (await sendMessage("getExtStoragePath", {
        key: "siteIndex",
        path: "siteHostMap",
        defaultValue: undefined,
      })) as Record<string, string> | undefined;

      // 空对象同样视为「未生成/不可用」：SW 侧 siteIndex 自愈会把无效空表清成 null 再重建，
      // 但自愈与页面加载之间存在竞态，这里再兜底一次，避免空表让页面识别不到站点。
      if (!siteHostMap || Object.keys(siteHostMap).length === 0) {
        siteHostMap =
          ((await sendMessage("getExtStoragePath", {
            key: "metadata",
            path: "siteHostMap",
            defaultValue: {},
          })) as Record<string, string>) ?? {};
      }

      // A-3/S-2：必须用 Object.hasOwn 取自有属性。单标签 host（例如内网/DNS 后缀名
      // `http://constructor/`）会沿原型链命中 `Object.prototype.constructor`，
      // 得到一个真值非字符串的 siteId 并继续流入消息路径与 createSiteInstance。
      const siteId = Object.hasOwn(siteHostMap, host) ? siteHostMap[host] : undefined;

      if (siteId) {
        // 如果当前页面的 host 在 siteHostMap 中有对应的 siteId，加载 app
        if (contentScript.allowExceptionSites === true) {
          const allowContentScript = await sendMessage("getExtStoragePath", {
            key: "metadata",
            path: ["sites", siteId, "allowContentScript"],
            defaultValue: true,
          });
          if (allowContentScript === false) {
            console.debug(`[PTD] Content script is disabled for site: ${siteId}`);
            return; // 如果允许排除站点，且站点配置中禁用了 contentScript，则不加载应用
          }
        }

        console.debug(`[PTD] host found for site: ${siteId}, loading app...`);
        await loadApp({ siteId, ...(await getContentScriptBootstrapData()) });
      }
    }
  })
  .catch((error) => {
    // 引导链的唯一兜底出口：SW 未就绪、扩展上下文失效（Extension context invalidated）、
    // UI 注入在一次重试后仍失败，都在这里留下可诊断信息（UI 自身的挂载错误由 app/entry.ts 记录），
    // 而不是变成静默的 unhandled rejection（页面侧永不挂载且无任何提示）。
    // 该脚本运行在宿主页面：页面控制台是当前唯一对开发者可见的渠道，
    // 因此这里刻意保留 console.error（不引入 Vue/站点包，保持入口轻量，也不影响宿主页面 UI）。
    console.error("[PTD] content script bootstrap failed, app will not be mounted:", error);
  });
