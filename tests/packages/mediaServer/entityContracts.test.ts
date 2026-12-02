/**
 * C2 修复回归：媒体服务器实体契约与 fnOS 并发/缓存。
 *
 * - C2-M-1：Plex `ping()` 必须 resolve false，而不是 reject（与 emby/jellyfin/fnos 一致）
 * - C2-M-2：Plex 非 401 失败落 `parseError`（而不是 unknownError）
 * - C2-M-3：fnOS movie 跳转链接优先用影片主键 item.Id，而不是封面图 tag
 * - C2-M-4：fnOS 并发登录单飞（并发 401 只发一次 AuthenticateByName）
 * - C2-M-5：fnOS 海报缓存按条目数 + 字节预算淘汰（evictCaches 无生产调用点，已在复检中删除死代码）
 */
import axios, { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ptd/site/utils/adapter.ts", () => ({ logMessage: vi.fn() }));

import Plex from "@ptd/mediaServer/entity/plex.ts";
import FnOS from "@ptd/mediaServer/entity/fnos.ts";
import { EResultParseStatus } from "@ptd/site";
import { getMediaServer } from "@ptd/mediaServer";

const PlexCtor = Plex as unknown as new (config: any) => Plex;
const FnOSCtor = FnOS as unknown as new (config: any) => FnOS;

const plexConfig = () => ({
  id: "plex-1",
  type: "plex",
  name: "Plex",
  address: "https://plex.example",
  auth: { apikey: "token" },
  timeout: 5000,
});

const fnosConfig = () => ({
  id: "fnos-1",
  type: "fnos",
  name: "fnOS",
  address: "https://fnos.example",
  auth: { username: "user", password: "password", accessCode: "", parentId: "" },
  timeout: 5000,
});

function axiosErrorWithStatus(status: number): AxiosError {
  return new AxiosError(`Request failed with status code ${status}`, "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: status === 401 ? "Unauthorized" : "Error",
    headers: {},
    config: {} as any,
    data: {},
  });
}

beforeEach(() => {
  vi.stubGlobal("__EXT_VERSION__", "v0.0.0");
  (FnOS as any).sessionCache.clear();
  (FnOS as any).posterUrlCache.clear();
  (FnOS as any).posterUrlCacheBytes = 0;
  (FnOS as any).accessCodeGrants.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("C2-M-1 / C2-M-2：Plex 契约", () => {
  it("ping 在请求失败时 resolve(false) 而不是 reject", async () => {
    const client = new PlexCtor(plexConfig());
    (client as any).request = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(client.ping()).resolves.toBe(false);
  });

  it("非 401 的搜索失败落 parseError 并保留 errorMessage", async () => {
    const client = new PlexCtor(plexConfig());
    (client as any).getServerIdentity = vi.fn().mockResolvedValue("machine-1");
    (client as any).request = vi.fn().mockRejectedValue(new Error("timeout of 5000ms exceeded"));

    const result = await client.getSearchResult("matrix");

    expect(result.status).toBe(EResultParseStatus.parseError);
    expect(result.errorMessage).toContain("timeout of 5000ms exceeded");
    expect(result.items).toEqual([]);
  });

  it("401 的搜索失败仍映射为 needLogin", async () => {
    const client = new PlexCtor(plexConfig());
    (client as any).getServerIdentity = vi.fn().mockResolvedValue("machine-1");
    (client as any).request = vi.fn().mockRejectedValue(axiosErrorWithStatus(401));

    const result = await client.getSearchResult("matrix");

    expect(result.status).toBe(EResultParseStatus.needLogin);
  });
});

describe("C2-M-3：fnOS 影片链接主键", () => {
  it("movie 链接使用 guid，而不是封面路径", () => {
    const client = new FnOSCtor(fnosConfig());

    const url = (client as any).getItemWebUrl({
      guid: "movie-guid",
      type: "Movie",
      title: "test",
      poster: "/posters/image-tag-hash.webp",
    });

    expect(url).toContain("/v/movie/movie-guid");
    expect(url).not.toContain("image-tag-hash");
  });

  it("TV / Season / Episode 链接继续使用 guid", () => {
    const client = new FnOSCtor(fnosConfig());
    expect((client as any).getItemWebUrl({ guid: "series-guid", type: "TV", title: "s" })).toContain(
      "/v/tv/series-guid",
    );
    expect((client as any).getItemWebUrl({ guid: "season-guid", type: "Season", title: "s1" })).toContain(
      "/v/tv/season/season-guid",
    );
    expect((client as any).getItemWebUrl({ guid: "ep-guid", type: "Episode", title: "e1" })).toContain(
      "/v/tv/episode/ep-guid",
    );
  });
});

describe("媒体中心的用户列表和媒体库", () => {
  it.each([
    ["emby", "/Users/user-1/Items/Resume", "/Users/user-1/Items", "/Users/user-1/Views", "Filters"],
    ["jellyfin", "/UserItems/Resume", "/Items", "/UserViews", "filters"],
  ])("%s 使用对应的继续播放、收藏和媒体库接口", async (type, resume, favorite, views, filterKey) => {
    const client = await getMediaServer({
      id: "server-1",
      type,
      name: type,
      address: "https://media.example",
      auth: { apikey: "key", userId: "user-1" },
    });
    const mock = vi.spyOn(axios, "request").mockImplementation(async ({ url, responseType }: any) => {
      if (responseType === "blob") return { data: new Blob(["poster"], { type: "image/png" }) } as any;
      if (url === views) return { data: { Items: [{ Id: "lib", Name: "我的库", CollectionType: "movies" }] } } as any;
      return { data: { Items: [{ Id: "movie", Name: "影片", Type: "Movie", MediaType: "Video" }] } } as any;
    });

    await expect(client.getResumeItems()).resolves.toMatchObject([{ id: "movie", type: "Movie" }]);
    await expect(client.getFavoriteItems()).resolves.toMatchObject([{ id: "movie", type: "Movie" }]);
    await expect(client.getLibraries()).resolves.toMatchObject([
      { id: "lib", name: "我的库", url: expect.stringContaining("parentId=lib") },
    ]);
    expect(mock).toHaveBeenCalledWith(expect.objectContaining({ url: resume }));
    expect(mock).toHaveBeenCalledWith(
      expect.objectContaining({ url: favorite, params: expect.objectContaining({ [filterKey]: "IsFavorite" }) }),
    );
    expect(mock).toHaveBeenCalledWith(expect.objectContaining({ url: views }));
    client.config.auth.userId = "";
    await expect(client.getResumeItems()).resolves.toBeUndefined();
  });

  it("Plex 的观看列表来自账号服务，详情不按 PMS 本地 ID 查询", async () => {
    const client = new PlexCtor(plexConfig());
    const mock = vi.spyOn(axios, "request").mockResolvedValue({
      data: {
        MediaContainer: {
          Metadata: [
            {
              ratingKey: "1",
              type: "show",
              title: "Plex series",
              publicPagesURL: "https://watch.plex.tv/show/series",
              duration: 90_000,
            },
          ],
        },
      },
    } as any);

    const [item] = await client.getFavoriteItems();
    expect(item).toMatchObject({
      name: "Plex series",
      type: "Series",
      url: "https://watch.plex.tv/show/series",
      duration: 90,
      user: { IsFavorite: true },
    });
    expect(item.id).toBeUndefined();
    expect(mock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: "https://discover.provider.plex.tv",
        url: "/library/sections/watchlist/all",
        headers: expect.objectContaining({ "X-Plex-Token": "token" }),
      }),
    );
  });

  it("fnOS 的继续播放只显示进度，媒体库打开原生页面", async () => {
    const client = new FnOSCtor(fnosConfig());
    const request = vi.fn().mockImplementation(async (url: string) => {
      if (url === "/mdb/list") return [{ guid: "movies", name: "电影" }];
      const item = { guid: "fnos-movie", title: "Movie", type: "Movie", ts: 60, duration: 600 };
      if (url === "/favorite/list") return { list: [{ ...item, is_favorite: 1 }] };
      if (url === "/play/list") return [item];
      throw new Error(`unexpected URL: ${url}`);
    });
    (client as any).request = request;

    await expect(client.getResumeItems()).resolves.toMatchObject([
      { user: { IsPlayed: false, playbackPosition: 60, playedPercentage: 10 } },
    ]);
    await expect(client.getFavoriteItems()).resolves.toMatchObject([{ user: { IsFavorite: true } }]);
    await expect(client.getLibraries()).resolves.toMatchObject([
      { url: "https://fnos.example/v/library/movies", id: "movies", name: "电影" },
    ]);
  });
});

describe("C2-M-4：fnOS 登录单飞", () => {
  it("并发登录（含 force）只发一次 loginByPassword 与一次 user/info", async () => {
    const client = new FnOSCtor(fnosConfig());
    let loginCalls = 0;
    let userInfoCalls = 0;
    vi.spyOn(axios, "request").mockImplementation(async (cfg: any) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (String(cfg.url).includes("/v/api/v2/user/loginByPassword")) {
        loginCalls += 1;
        return { data: { code: 0, data: { token: "native-token" } } } as any;
      }
      if (String(cfg.url).includes("/v/api/v1/user/info")) {
        userInfoCalls += 1;
        return { data: { code: 0, data: { guid: "user-guid" } } } as any;
      }
      throw new Error(`unexpected request: ${cfg.url}`);
    });

    const results = await Promise.all([
      (client as any).login(true),
      (client as any).login(true),
      (client as any).login(),
    ]);

    expect(loginCalls).toBe(1);
    expect(userInfoCalls).toBe(1);
    expect(results[0]).toEqual({ token: "native-token" });
    expect((FnOS as any).sessionCache.size).toBe(1);
  });
});

describe("C2-M-5：fnOS 静态缓存回收", () => {
  it("条目数超过上限时按 FIFO 淘汰", () => {
    const client = new FnOSCtor(fnosConfig());
    const maxEntries = (FnOS as any).POSTER_CACHE_MAX_ENTRIES as number;

    for (let i = 0; i < maxEntries + 5; i++) {
      (client as any).setPosterCache(`key-${i}`, "x");
    }

    expect((FnOS as any).posterUrlCache.size).toBeLessThanOrEqual(maxEntries);
  });

  it("字节预算超限时继续淘汰（不只看条目数）", () => {
    const client = new FnOSCtor(fnosConfig());
    const maxBytes = (FnOS as any).POSTER_CACHE_MAX_BYTES as number;
    // 每张海报 2MB 字符 ≈ 4MB（UTF-16），两张即超过 8MB 预算
    const poster = "a".repeat(2 * 1024 * 1024);

    (client as any).setPosterCache("big-1", poster);
    (client as any).setPosterCache("big-2", poster);
    (client as any).setPosterCache("big-3", poster);

    expect((FnOS as any).posterUrlCache.size).toBeLessThanOrEqual(Math.floor(maxBytes / (poster.length * 2)));
    expect((FnOS as any).posterUrlCacheBytes).toBeLessThanOrEqual(maxBytes);
  });
});

describe("fnOS 海报抓取：并发与体积上限", () => {
  it("单张海报响应超过 5MB 时降级为空串", async () => {
    const client = new FnOSCtor(fnosConfig());
    (client as any).login = vi.fn().mockResolvedValue({ token: "native-token" });
    vi.spyOn(axios, "request").mockResolvedValue({ data: { size: 5 * 1024 * 1024 + 1 }, headers: {} } as any);

    await expect((client as any).getPoster({ guid: "movie-1", poster: "/posters/tag-1.webp" })).resolves.toBe("");
  });

  it("搜索结果的海报请求并发不超过 4", async () => {
    const client = new FnOSCtor(fnosConfig());
    (client as any).login = vi.fn().mockResolvedValue({ token: "native-token" });

    const items = Array.from({ length: 12 }, (_, i) => ({
      guid: `item-${i}`,
      title: "n",
      type: "Movie",
      poster: `/posters/tag-${i}.webp`,
    }));

    let active = 0;
    let maxActive = 0;
    vi.spyOn(axios, "request").mockImplementation(async (config: any) => {
      if (config?.responseType === "blob") {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return { data: new Blob(["image"], { type: "image/png" }), headers: { "content-type": "image/png" } } as any;
      }
      return { data: { code: 0, data: { list: items, total: items.length } } } as any;
    });

    const result = await client.getSearchResult("");

    expect(result.items).toHaveLength(12);
    expect(maxActive).toBe(4);
  });
});

describe("fnOS getLibraryOverview：末页保持恒定 page_size 避免分页偏移回卷与重复计数", () => {
  it("pageSize=5、maxItems=7 时每页均请求 page_size=5，本地截断至 7 条且不重复统计", async () => {
    const client = new FnOSCtor(fnosConfig());
    const allItems = Array.from({ length: 10 }, (_, idx) => ({
      guid: `item-${idx + 1}`,
      title: `Movie ${idx + 1}`,
      type: "Movie",
      media_stream: { resolutions: [idx < 5 ? "1080p" : "4K"] },
    }));

    const requests: Array<{ page: number; page_size: number }> = [];
    (client as any).request = vi.fn().mockImplementation(async (_url: string, config: any) => {
      const { page, page_size } = config.data;
      requests.push({ page, page_size });
      const start = (page - 1) * page_size;
      return {
        list: allItems.slice(start, start + page_size),
        total: allItems.length,
      };
    });

    const overview = await client.getLibraryOverview({ pageSize: 5, maxItems: 7 });

    expect(requests).toEqual([
      { page: 1, page_size: 5 },
      { page: 2, page_size: 5 },
    ]);
    expect(overview?.totalItems).toBe(7);
    expect(overview?.truncated).toBe(true);
    // 前 5 条是 1080p，第 6、7 条是 4K（若末页缩小 page_size 回卷取到第 3、4 条，1080p 会变成 7 且 4K 为 0）
    expect(overview?.byResolution.find((entry) => entry.key === "1080p")?.count).toBe(5);
    expect(overview?.byResolution.find((entry) => entry.key === "4K")?.count).toBe(2);
  });

  it("服务端总数恰好等于 maxItems 时不误标 truncated", async () => {
    const client = new FnOSCtor(fnosConfig());
    const allItems = Array.from({ length: 7 }, (_, idx) => ({
      guid: `item-${idx + 1}`,
      title: `Movie ${idx + 1}`,
      type: "Movie",
    }));

    (client as any).request = vi.fn().mockImplementation(async (_url: string, config: any) => {
      const { page, page_size } = config.data;
      const start = (page - 1) * page_size;
      return {
        list: allItems.slice(start, start + page_size),
        total: allItems.length,
      };
    });

    const overview = await client.getLibraryOverview({ pageSize: 5, maxItems: 7 });
    expect(overview?.totalItems).toBe(7);
    expect(overview?.truncated).toBe(false);
  });
});
