/**
 * 当前文档是否运行在宿主页面（内容脚本）而非扩展页面。
 *
 * 宿主页面里即使能拿到 `chrome.storage`，也不应直接读写扩展存储：
 * 扩展页通过 `chrome.runtime.getURL("")` 前缀区分；没有扩展 context 的本地预览页同样走降级路径。
 */
export function isContentScriptStorageContext(): boolean {
  try {
    const runtimeId = globalThis.chrome?.runtime?.id;
    const href = globalThis.location?.href;
    if (!runtimeId || typeof href !== "string") {
      return false;
    }
    const extensionBase = globalThis.chrome?.runtime?.getURL?.("");
    if (extensionBase && href.startsWith(extensionBase)) {
      return false;
    }
    return /^(https?|file):/.test(globalThis.location?.protocol ?? "");
  } catch {
    return false;
  }
}
