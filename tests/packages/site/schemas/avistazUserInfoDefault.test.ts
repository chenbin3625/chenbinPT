/**
 * 默认构建（未设置 VITE_ENABLE_AVISTAZ_USER_INFO_FETCHING）下 AvistaZ 系的行为：
 * - 引擎不挂载 SchemaMetadata.userInfo，四个站点只剩搜索能力（hasUserInfo=false）；
 * - AnimeZ 的 userInfo 同样由宏控制，默认不挂载；
 * - getUserInfoResult 先看 allowQueryUserInfo，不可查询时直接返回 passParse。
 */
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("__BROWSER__", "chrome");
vi.stubGlobal("chrome", {
  storage: {
    local: {
      get: () => Promise.resolve({}),
      set: () => Promise.resolve(),
      remove: () => Promise.resolve(),
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    onChanged: { addListener: () => {}, removeListener: () => {} },
  },
  runtime: {
    id: "test",
    onMessage: { addListener: () => undefined, removeListener: () => undefined },
    sendMessage: () => Promise.resolve(undefined),
    getURL: (path: string) => `chrome-extension://test/${path}`,
  },
  cookies: { get: () => Promise.resolve(null), set: () => Promise.resolve(), getAll: () => Promise.resolve([]) },
});

const {
  default: AvistazNetwork,
  SchemaMetadata,
  avzNetUserInfo,
  enableAvistazUserInfoFetching,
} = await import("@ptd/site/schemas/AvistazNetwork.ts");
const { checkSiteMetadataAllow } = await import("@ptd/site/utils/helper.ts");
const { EResultParseStatus } = await import("@ptd/site/types.ts");

describe("AvistaZ 系默认构建（宏关闭）", () => {
  it("引擎默认不提供 userInfo，但导出可供子类复用的选择器", () => {
    expect(enableAvistazUserInfoFetching).toBe(false);
    expect(SchemaMetadata.userInfo).toBeUndefined();
    expect(avzNetUserInfo?.selectors?.name).toBeTruthy();
  });

  it.each([
    ["avistaz", "@ptd/site/definitions/avistaz.ts"],
    ["cinemaz", "@ptd/site/definitions/cinemaz.ts"],
    ["exoticaz", "@ptd/site/definitions/exoticaz.ts"],
    ["privatehd", "@ptd/site/definitions/privatehd.ts"],
    ["animez", "@ptd/site/definitions/animez.ts"],
  ])("%s 的 userInfo 未挂载，hasUserInfo 为 false", async (_id, modulePath) => {
    const { siteMetadata } = (await import(/* @vite-ignore */ modulePath)) as { siteMetadata: any };
    expect(siteMetadata.userInfo).toBeUndefined();
    expect(checkSiteMetadataAllow(siteMetadata, "userInfo")).toBe(false);
  });

  it("不可查询用户信息的站点直接返回 passParse，不进入宏提示分支", async () => {
    const metadata = {
      ...SchemaMetadata,
      id: "avz-test",
      name: "AvistaZ Test",
      type: "private",
      urls: ["https://avz.example/"],
    } as any;
    const site = new AvistazNetwork(metadata, { inputSetting: { username: "me" } } as any);

    const result = await site.getUserInfoResult({});
    expect(result.status).toBe(EResultParseStatus.passParse);
    expect(result.levelName).toBeUndefined();
  });
});
