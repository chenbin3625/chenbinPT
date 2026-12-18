/**
 * GazelleGames 列表页 / 详情页侧边栏解析回归：
 * - 列表页多页面共用的 DOM 解析走 fork 的 selectElements（替代上游的 Sizzle），包括 :has() 行定位；
 * - parseTorrentRowForTitle 保持纯数字游戏名为字符串 title / 干净 subTitle。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@ptd/site/utils/adapter.ts", () => ({
  axios: { request: vi.fn() },
  isCloudflareBlocked: vi.fn(() => false),
  retrieve: vi.fn(async () => null),
  sleep: vi.fn(async () => {}),
  store: vi.fn(async () => {}),
  logMessage: vi.fn(),
}));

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

const { default: GazelleGames, siteMetadata } = await import("@ptd/site/definitions/gazellegames.ts");

function makeDoc(html: string, url: string): Document {
  const doc = new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
  Object.defineProperty(doc, "URL", { value: url, configurable: true });
  return doc;
}

function makeSite() {
  return new GazelleGames(
    { ...siteMetadata, urls: ["https://gazellegames.net/"] } as any,
    { inputSetting: { token: "gg-token" } } as any,
  );
}

describe("gazellegames 列表页解析", () => {
  it("主种子列表页：解析 id/link/url/title/subTitle/category/状态/数值/tags", async () => {
    const site = makeSite();
    const doc = makeDoc(
      `<table id="torrent_table">
        <tr class="group group_100"><td class="cats_col"><div title="PC">PC</div></td></tr>
        <tr class="group_torrent groupid_100">
          <td>
            <a href="torrents.php?id=100&torrentid=123" title="Permalink">2048 <strong class="freeleech_label">Freeleech!</strong><span class="torrent_info_tags">[Action, Freeleech!]</span></a>
            <span id="color_seeding"></span>
            <a href="torrents.php?action=download&id=456&authkey=ak&torrent_pass=pk">DL</a>
          </td>
          <td><span class="time" title="2024-01-02 03:04:05">now</span></td>
          <td> alice </td>
          <td>1.5 GiB</td>
          <td>10</td>
          <td>5</td>
          <td>2</td>
        </tr>
      </table>`,
      "https://gazellegames.net/torrents.php",
    );

    const { torrents } = await site.transformListPage(doc);
    expect(torrents).toHaveLength(1);
    const torrent = torrents[0] as any;
    expect(torrent.id).toBe(456);
    expect(torrent.title).toBe("2048");
    expect(torrent.subTitle).toBe("Action");
    expect(torrent.url).toBe("https://gazellegames.net/torrents.php?id=100&torrentid=123");
    expect(torrent.link).toContain("action=download&id=456");
    expect(torrent.category).toBe("PC");
    expect(torrent.size).toBeGreaterThan(0);
    expect(torrent.completed).toBe(10);
    expect(torrent.seeders).toBe(5);
    expect(torrent.leechers).toBe(2);
    expect(torrent.progress).toBe(100);
    expect((torrent.tags ?? []).map((tag: any) => tag.name)).toContain("Free");
  });

  it("组详情页：解析侧边栏平台、封面与 onclick 标题锚点", async () => {
    const site = makeSite();
    const doc = makeDoc(
      `<div id="display_name"><h2>– Game <span id="groupplatform"><a href="artist.php?id=1">PC</a></span></h2></div>
      <div id="group_cover"><img src="https://gazellegames.net/cover.jpg"></div>
      <div class="main_column">
        <table class="torrent_table">
          <tr class="group_torrent">
            <td>
              <a onclick="torrent_123_toggle(); return false;" href="#">2048</a>
              <a href="torrents.php?id=100&torrentid=321" title="Permalink">P</a>
              <a href="torrents.php?action=download&id=321&authkey=ak&torrent_pass=pk">DL</a>
            </td>
            <td><span class="time" title="2024-01-02 03:04:05">now</span></td>
            <td>alice</td>
            <td>1 GiB</td>
            <td>4</td>
            <td>3</td>
            <td>1</td>
          </tr>
        </table>
      </div>`,
      "https://gazellegames.net/torrents.php?id=100",
    );

    const { torrents } = await site.transformListPage(doc);
    expect(torrents).toHaveLength(1);
    const torrent = torrents[0] as any;
    expect(torrent.title).toBe("2048");
    expect(torrent.category).toBe("PC");
    expect(torrent.cover).toContain("cover.jpg");
    expect(torrent.id).toBe(321);
  });
});
