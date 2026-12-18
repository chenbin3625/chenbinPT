/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Indexers/Definitions/PassThePopcorn.cs
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/passthepopcorn.me/config.json
 */
import { selectElements } from "../utils/selector";
import Gazelle, { SchemaMetadata } from "../schemas/Gazelle.ts";
import { parseInertHtmlFragment } from "../schemas/AbstractBittorrentSite.ts";
import {
  parseValidTimeString,
  parseValidTimeStringInZone,
  parseSizeString,
  buildCategoryOptionsFromList,
  logMessage,
  siteErrorLogData,
} from "../utils";
import type { ISiteMetadata, ITorrent, ISearchInput } from "../types";
import { ETorrentStatus, NoTorrentsError } from "../types";

/**
 * 从脚本内容中按 JSON 字符串与大括号配平提取 `var PageData = { ... }` 对象字面量，
 * 避免非贪婪正则 `/var PageData\s*=\s*({.*?});/s` 在 JSON 字符串值内部出现 `});` 时提前截断。
 */
function extractPageDataJson(scriptContent: string): string | null {
  const assignMatch = /var\s+PageData\s*=\s*/.exec(scriptContent);
  if (!assignMatch) return null;

  const start = scriptContent.indexOf("{", assignMatch.index + assignMatch[0].length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < scriptContent.length; i++) {
    const ch = scriptContent[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return scriptContent.slice(start, i + 1);
      }
    }
  }

  return null;
}

export const siteMetadata: ISiteMetadata = {
  ...SchemaMetadata,
  version: 1,
  id: "passthepopcorn",
  name: "PassThePopcorn",
  aka: ["PTP"],
  description: "PassThePopcorn (PTP) is a Private site for MOVIES",
  tags: ["电影"],
  timezoneOffset: "+0000",
  collaborator: ["lengmianxia", "birdplane", "enigmaz"],
  type: "private",
  schema: "Gazelle",
  urls: ["https://passthepopcorn.me/"],

  noLoginAssert: {
    matchSelectors: [
      // 未登录时站点会直接返回 Gazelle 登录表单（URL 可能不变，无法靠 urlPatterns 判断）
      "form#loginform",
      "form[action*='login.php']",
      "input#username[name='username']",
    ],
  },

  // 搜索分类
  category: [
    {
      name: "Category",
      key: "filter_cat",
      options: [
        { value: 1, name: "Feature Film" },
        { value: 2, name: "Short Film" },
        { value: 3, name: "Miniseries" },
        { value: 4, name: "Stand-up Comedy" },
        { value: 5, name: "Live Performance" },
        { value: 6, name: "Movie Collection" },
      ],
      cross: { mode: "appendQuote" },
    },
    {
      name: "Container",
      key: "encoding",
      options: buildCategoryOptionsFromList(["AVI", "MPG", "MKV", "MP4", "VOB IFO", "ISO", "m2ts"]),
    },
    {
      name: "Codec",
      key: "format",
      options: buildCategoryOptionsFromList([
        ["XviD", "DivX", "H.264", "x264", "H.265", "x265"],
        ["DVD5", "DVD9", "BD25", "BD50", "BD66", "BD100"],
      ]),
    },
    {
      name: "Source",
      key: "media",
      options: buildCategoryOptionsFromList([
        ["CAM", "TS", "R5", "DVD-Screener", "VHS", "WEB"],
        ["DVD", "TV", "HDTV", "HD-DVD", "Blu-ray"],
      ]),
    },
    {
      name: "Resolution",
      key: "resolution",
      options: [
        { value: "anysd", name: "Any SD" },
        { value: "anyhd", name: "Any HD" },
        { value: "anyhdplus", name: "Any HD+" },
        { value: "anyuhd", name: "Any UHD" },
        ...buildCategoryOptionsFromList(["NTSC", "PAL", "480p", "576p", "720p", "1080i", "1080p", "2160p"]),
      ],
    },
    {
      name: "Release type",
      key: "scene",
      options: [
        { value: "2", name: "Golden Popcorn" },
        { value: "3", name: "Personal" },
        { value: "4", name: "Personal GP" },
        { value: "0", name: "Non-Scene" },
        { value: "1", name: "Scene" },
      ],
    },
    {
      name: "Leech type",
      key: "freetorrent",
      options: [
        { value: "0", name: "Normal" },
        { value: "1", name: "Free" },
        { value: "2", name: "Half" },
        { value: "3", name: "Neutral" },
        { value: "4", name: "Any X-Leech" },
      ],
    },
    /* {
      name: "Grouping",
      key: "grouping",
      options: [
        { value: "1", name: "Yes" },
        { value: "0", name: "No"},
      ],
    }, */
  ],

  search: {
    ...SchemaMetadata.search,
    requestConfig: {
      url: "/torrents.php",
      responseType: "document",
      params: { noredirect: 1, grouping: 0 },
    },
    selectors: {},
  },

  userInfo: {
    ...SchemaMetadata.userInfo,
    process: [
      {
        requestConfig: { url: "/index.php", responseType: "document" },
        fields: ["id", "name", "messageCount"],
      },
      {
        requestConfig: {
          url: "/user.php",
          params: {/* id: flushUserInfo.id */},
          responseType: "document",
        },
        assertion: { id: "params.id" },
        fields: [
          "uploaded",
          "downloaded",
          "ratio",
          "levelName",
          "bonus",
          "bonusPerHour",
          "joinTime", // Gazelle 基础项
          "lastAccessAt",
          "seeding",
          "seedingSize",
          "uploads",
        ],
      },
    ],
    selectors: {
      ...SchemaMetadata.userInfo.selectors!,
      id: {
        ...SchemaMetadata.userInfo.selectors!.id!,
        selector: ["a[href*='user.php?id=']:first"],
      },
      name: {
        selector: ["a[href*='user.php?id=']:first"],
      },
      uploaded: {
        ...SchemaMetadata.userInfo.selectors!.uploaded!,
        selector: "div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Uploaded:')",
      },
      downloaded: {
        ...SchemaMetadata.userInfo.selectors!.downloaded!,
        selector: "div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Downloaded:')",
      },
      ratio: {
        ...SchemaMetadata.userInfo.selectors!.ratio!,
        selector: "div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Ratio:')",
      },
      levelName: {
        ...SchemaMetadata.userInfo.selectors!.levelName!,
        selector: "div.panel__heading:contains('Personal') + div.panel__body > ul.list > li:contains('Class:')",
      },
      bonus: {
        selector: "div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Points:')",
        filters: [
          (query: string) => {
            query = query.replace(/,/g, "");
            const queryMatch = query.match(/Points.+?([\d.]+)/);
            return queryMatch && queryMatch.length >= 2 ? parseFloat(queryMatch[1]) : 0;
          },
        ],
      },
      bonusPerHour: {
        selector: "div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Points per hour:')",
        filters: [
          (query: string) => {
            query = query.replace(/,/g, "");
            const queryMatch = query.match(/Points per hour.+?([\d.]+)/);
            return queryMatch && queryMatch.length >= 2 ? parseFloat(queryMatch[1]) : 0;
          },
        ],
      },
      joinTime: {
        selector: ["div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Joined:') > span"],
        elementProcess: (element: HTMLElement) => (element.getAttribute("title") || element.innerText).trim(),
        // SITECORE-1：elementProcess 里拿不到站点时区，解析交给具名 parseTime（args 传站点格式）
        filters: [{ name: "parseTime", args: ["MMM dd yyyy, HH:mm"] }],
      },
      lastAccessAt: {
        selector: [
          "div.panel__heading:contains('Stats') + div.panel__body > ul.list > li:contains('Last Seen') > span",
        ],
        // fork：与 joinTime 一致（SITECORE-1），elementProcess 只取原文，由具名 parseTime 按站点时区换算
        elementProcess: (element: HTMLElement) => (element.getAttribute("title") || element.innerText).trim(),
        filters: [{ name: "parseTime", args: ["MMM dd yyyy, HH:mm"] }],
      },
      seeding: {
        selector: ["div.panel__heading:contains('Community') + div.panel__body > ul.list > li:contains('Seeding:')"],
        filters: [
          (query: string) => {
            query = query.replace(/,/g, "");
            const queryMatch = query.match(/Seeding.+?([\d.]+)/);
            return queryMatch && queryMatch.length >= 2 ? parseFloat(queryMatch[1]) : 0;
          },
        ],
      },
      seedingSize: {
        selector: [
          "div.panel__heading:contains('Community') + div.panel__body > ul.list > li:contains('Seeding size:')",
        ],
        filters: [
          (query: string) => {
            const queryMatch = query.replace(/,/g, "").match(/Seeding size.+?([\d.]+ ?[ZEPTGMK]?i?B)/);
            return queryMatch && queryMatch.length >= 2 ? parseSizeString(queryMatch[1]) : 0;
          },
        ],
      },
      uploads: {
        selector: ["div.panel__heading:contains('Community') + div.panel__body > ul.list > li:contains('Uploaded:')"],
        filters: [
          (query: string) => {
            const queryMatch = query.replace(/,/g, "").match(/Uploaded:.+?([\d]+)/);
            return queryMatch && queryMatch.length >= 2 ? parseFloat(queryMatch[1]) : 0;
          },
        ],
      },
    },
  },

  levelRequirements: [
    {
      id: 1,
      name: "User",
      privilege: "Upload torrents. Download torrents",
    },
    {
      id: 2,
      name: "Member",
      interval: "P1W",
      uploaded: "40GB",
      ratio: 1.05,
      privilege: "Create requests. Hide username from peerlists. Download a .zip file of snatches on their profile",
    },
    {
      id: 3,
      name: "Power User",
      nameAka: ["PU"],
      interval: "P4W",
      uploaded: "80GB",
      ratio: 1.05,
      uploads: 1,
      isKept: true,
      privilege:
        "Immunity to inactivity pruning. Access to PU forums. Access to invite forums. Freeleech access in advanced search. Can send bonus points to other users. Can edit movie group information. Access to on-site notifications. Access to the IRC announce channels. Create collections and edit existing ones",
    },
    {
      id: 4,
      name: "Elite",
      interval: "P10W",
      uploaded: "500GB",
      ratio: 1.05,
      uploads: 50,
      isKept: true,
      privilege: "Access to Elite forums. Can purchase invites from the bonus point store",
    },
    {
      id: 5,
      name: "Torrent Master",
      nameAka: ["TM"],
      interval: "P16W",
      uploaded: "1TB",
      ratio: 1.05,
      uploads: 200,
      isKept: true,
      privilege: "Access to TM forums. Receive 2 invites per month",
    },
    {
      id: 6,
      name: "Torrent King",
      nameAka: ["TK"],
      interval: "P24W",
      uploaded: "5TB",
      ratio: 1.05,
      uploads: 500,
      isKept: true,
      privilege:
        "Can create personal collections to feature on their profile. Granted ability to double post in forums. Unlimited search and log results. Immunity from ratio-based demotion",
    },
    {
      id: 7,
      name: "Custom Class",
      nameAka: ["CC"],
      interval: "P36W",
      uploaded: "10TB",
      ratio: 1.05,
      uploads: 1000,
      isKept: true,
      privilege: "Can chose their own class title. Immunity from ratio-based demotion",
    },
  ],
};

export default class PassThePopcorn extends Gazelle {
  /** 用惰性文档解析：API 返回的标题/时间来自站点，不能放进活动文档（<img src> 会真的发请求） */
  protected createTempDiv(rawHtml: string): ParentNode {
    return parseInertHtmlFragment(rawHtml).body ?? document.createElement("div");
  }

  protected parseMovieTorrent(movie: any, torrent: any, authKey: string, torrentPass: string): Partial<ITorrent> {
    if (!torrent) return {};

    const movieId = movie.GroupId || "";
    const movieName = movie.Title || "";
    const movieYear = movie.Year || "";
    const movieImdbId = movie.ImdbId ? `tt${movie.ImdbId}` : "";
    const category = movie.CategoryName || "";

    const id = torrent.TorrentId;
    const tempTitleDiv = this.createTempDiv(torrent.Title);
    const rawTitle = selectElements("a", tempTitleDiv)[0]?.getAttribute("title") || "";
    const titleParts = rawTitle.split("\n");
    const title = titleParts.length > 1 ? titleParts[1].trim() : rawTitle.trim();
    const subTitlePart = selectElements("a", tempTitleDiv)[0]?.textContent?.trim() || "";
    const subTitle = `${movieName} ${movieYear} ${movieImdbId} ${subTitlePart}`.trim();

    const url = `${this.url}torrents.php?id=${movieId}&torrentid=${id}`;
    const link = `${this.url}torrents.php?action=download&id=${id}&authkey=${authKey}&torrent_pass=${torrentPass}`;

    const tempTimeDiv = this.createTempDiv(torrent.Time);
    const timeStr = selectElements("span", tempTimeDiv)[0]?.getAttribute("title") || "";
    // SITECORE-1：API 返回的 Time 是站点墙上时间，按 metadata.timezoneOffset 解析；
    // 解析失败时返回 undefined，避免把原始字符串当成 number 写入 torrent.time
    const parsedTime = this.metadata.timezoneOffset
      ? parseValidTimeStringInZone(timeStr, ["MMM dd yyyy, HH:mm"], this.metadata.timezoneOffset)
      : parseValidTimeString(timeStr, ["MMM dd yyyy, HH:mm"]);
    const time = typeof parsedTime === "number" && Number.isFinite(parsedTime) ? parsedTime : undefined;

    const size = parseSizeString(torrent.Size);
    const seeders = parseFloat(torrent.Seeders);
    const leechers = parseFloat(torrent.Leechers);
    const completed = parseFloat(torrent.Snatched);

    const colorType = torrent.ColorType;
    let status = ETorrentStatus.unknown;
    let progress = 0;
    switch (colorType) {
      case "seeding":
        status = ETorrentStatus.seeding;
        progress = 100;
        break;
      case "snatched":
        status = ETorrentStatus.completed;
        progress = 100;
        break;
      case "downloaded":
        status = ETorrentStatus.inactive;
        break;
    }

    return {
      site: this.metadata.id,
      id,
      category,
      title,
      subTitle,
      url,
      link,
      time,
      size,
      seeders,
      leechers,
      completed,
      status,
      progress,
    };
  }

  protected parseMovieTorrents(movie: any, authKey: string, torrentPass: string): Partial<ITorrent>[] {
    const results: Partial<ITorrent>[] = [];
    const qualities = Array.isArray(movie?.GroupingQualities) ? movie.GroupingQualities : [];
    for (const quality of qualities) {
      const groupTorrents = Array.isArray(quality?.Torrents) ? quality.Torrents : [];
      for (const torrent of groupTorrents) {
        const parsed = this.parseMovieTorrent(movie, torrent, authKey, torrentPass);
        if (parsed.id) {
          results.push(parsed);
        }
      }
    }
    return results;
  }

  protected parsePageData(movie: any, authKey: string, torrentPass: string): Partial<ITorrent> {
    return this.parseMovieTorrents(movie, authKey, torrentPass)[0] ?? {};
  }

  public override async transformSearchPage(doc: Document, _searchConfig: ISearchInput): Promise<ITorrent[]> {
    const torrents: ITorrent[] = [];

    const scripts = selectElements("script", doc) as HTMLScriptElement[];
    let pageDataContent = "";
    for (const script of scripts) {
      if (script.textContent?.includes("var PageData")) {
        pageDataContent = script.textContent;
        break;
      }
    }
    let pageData: any = {};
    if (pageDataContent) {
      const pageDataJson = extractPageDataJson(pageDataContent);
      if (pageDataJson) {
        try {
          pageData = JSON.parse(pageDataJson);
        } catch (error) {
          logMessage(
            `[Site] PassThePopcorn Error parsing PageData`,
            { site: this.metadata.id, error: siteErrorLogData(error) },
            "warn",
          );
        }
      }
    }

    if (Array.isArray(pageData?.Movies)) {
      const authKey = pageData.AuthKey;
      const torrentPass = pageData.TorrentPass;
      pageData.Movies.forEach((movie: any) => {
        for (const parsed of this.parseMovieTorrents(movie, authKey, torrentPass)) {
          const torrent = parsed as ITorrent;
          if (torrent.id && torrent.title && torrent.link) {
            torrents.push(torrent);
          }
        }
      });
    }
    if (torrents.length === 0) {
      throw new NoTorrentsError();
    }

    return torrents;
  }
}
