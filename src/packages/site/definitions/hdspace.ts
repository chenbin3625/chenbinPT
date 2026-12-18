/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Definitions/hdspace.yml
 */
import type { ISiteMetadata } from "../types.ts";
import type { TQueryFilter } from "../utils/filter.ts";
import { set } from "es-toolkit/compat";
import { buildCategoryOptionsFromDict } from "../utils.ts";
import { extractTextExcluding } from "../utils/html.ts";

const categoryMap: Record<number, string> = {
  15: "Movie / Blu-ray",
  40: "Movie / Remux",
  18: "Movie / 720p",
  19: "Movie / 1080p",
  46: "Movie / 2160p",
  21: "TV Show / 720p HDTV",
  22: "TV Show / 1080p HDTV",
  45: "TV Show / 2160p HDTV",
  24: "Documentary / 720p",
  25: "Documentary / 1080p",
  47: "Documentary / 2160p",
  27: "Animation / 720p",
  28: "Animation / 1080p",
  48: "Animation / 2160p",
  30: "Music / HQ Audio",
  31: "Music / Videos",
  33: "XXX / 720p",
  34: "XXX / 1080p",
  49: "XXX / 2160p",
  36: "Trailers",
  37: "Software",
  38: "Others",
  41: "Movie / 4K UHD",
};

const statsFilter = (query?: string) => {
  if (!query || query.startsWith("--")) return 0;
  return Number(query);
};

/**
 * SITECORE-1：`Today at 09:17:08` / `Yesterday at 17:11:03` 里的「今天/昨天」是站点服务器的日历日，
 * 时分秒是站点墙上时间。原实现用宿主 `new Date()` 取日历日再 `setHours`，得到的是**宿主时区**的绝对
 * 时间，结果随运行主机漂移（+0800 宿主相对站点 +0000 差 8 小时）。
 * 这里只把日期词归一化成 `yyyy-MM-dd HH:mm:ss` 墙上时间串：日期取 UTC 日历（与
 * parseValidTimeStringInZone 在缺少年/月/日时使用的 UTC 参考日历一致，且与宿主时区无关），
 * 真正的时区换算交给紧随其后的具名 `parseFuzzyTime`（runQueryFilters 会按 metadata.timezoneOffset
 * 走 parseValidTimeStringInZone；解析不出时再退回 TTL 解析，见 E3-7）。
 */
const timeFilterWithDay = (query: string): string => {
  // Today at 09:17:08
  // Yesterday at 17:11:03
  const dateParts = query.trim().split(/\s+at\s+/i);
  // E3-7：不是 Today/Yesterday（例如「3 days ago」、或 `:contains('day')` 误命中的 Sunday）时
  // **原样返回 query**，而不是返回 null。null 会继续进入下游 parseTime → parseTimeWithZone(null) → 0，
  // 时间字段被静默写成空值；原样返回让紧随其后的 parseFuzzyTime 有机会按 TTL（"3 days ago"）解析。
  if (dateParts.length < 2) return query;

  const dayText = dateParts[0].trim().toLowerCase();
  if (dayText !== "today" && dayText !== "yesterday") return query;

  const now = new Date();
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const date = new Date(dayStart - (dayText === "yesterday" ? 86_400_000 : 0));
  return `${date.toISOString().slice(0, 10)} ${dateParts[1].trim()}`;
};
const timeFilterWithoutDay: TQueryFilter = { name: "parseTime", args: ["MMMM dd, yyyy,\u00A0HH:mm:ss"] };
/**
 * 2026-12-17 改版（Jackett 同步，上游 53e811c）：列表第 5 列变成 `16/12/2026<br>09:39`
 * （dd/MM/yyyy HH:mm，站点时间 GMT）。这里归一成 `yyyy-MM-dd HH:mm:ss` 墙上时间串，
 * 再交给紧随其后的 parseTime 按 metadata.timezoneOffset 换算；旧版文本原样透传。
 */
const timeFilterAbsDate = (raw: string): string => {
  const m = /(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})/.exec(String(raw ?? ""));
  return m ? `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}:00` : String(raw ?? "");
};
// E3-7：归一化出的 `yyyy-MM-dd HH:mm:ss` 墙上时间串交给 parseFuzzyTime —— runQueryFilters 会先按
// metadata.timezoneOffset 走 parseValidTimeStringInZone；解析不出时再退回 TTL 解析（旧实现用的
// parseTime 在失败时原样返回字符串，最终由 parseWholeTorrentFromRow 变成 0）。
const timeFilterInZone: TQueryFilter = { name: "parseFuzzyTime" };

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "hdspace",
  name: "HD-Space",
  aka: ["HD-S"],
  description: "HD-Space (HDS) is a Private Torrent Tracker for HD MOVIES / TV",
  tags: ["影视"],
  timezoneOffset: "+0000",

  type: "private",
  // E3-8：schemas/ 下没有 XBTIT 实现，写它只会静默回落 AbstractPrivateSite（且未来新增同名引擎会让行为突变）
  schema: "AbstractPrivateSite",

  urls: ["uggcf://uq-fcnpr.bet/"],

  category: [
    {
      name: "类别",
      key: "category",
      options: buildCategoryOptionsFromDict(categoryMap),
      cross: { mode: "custom" },
      generateRequestConfig: (selectedOptions) => {
        const params = { category: "" };
        params.category = (selectedOptions as string[] | number[]).join(";");
        return { requestConfig: { params } };
      },
    },
    {
      name: "种子状态",
      key: "active",
      options: [
        { name: "活种", value: 1 },
        { name: "死种", value: 2 },
      ],
    },
  ],

  search: {
    keywordPath: "params.search",
    requestConfig: {
      url: "/index.php",
      responseType: "document",
      params: {
        page: "torrents",
        options: 0,
        active: 0,
        order: "created",
        by: "desc",
      },
    },
    advanceKeywordParams: {
      imdb: {
        requestConfigTransformer: ({ keywords, searchEntry, requestConfig }) => {
          set(requestConfig!, searchEntry!.keywordPath!, keywords?.replace("tt", ""));
          requestConfig!.params!.options = 2;
          return requestConfig!;
        },
      },
    },
    selectors: {
      // 2026-12-17 Jackett 更新（https://github.com/Jackett/Jackett/commit/b146ae54c65ca48671609ffec2c5638e2712a60a ）：
      // 列表页改版为 `table.tl-list`（旧版是 `table.lista[width="100%"] > tbody > style ~ tr`，已是旧模板）。
      // 同时保留旧选择器以兼容尚未切换的镜像/缓存页面。
      rows: { selector: "table.tl-list > tbody > tr, table.lista[width='100%'] > tbody > style ~ tr" },
      category: {
        selector: "td a[href^='index.php?page=torrents&category=']",
        attr: "href",
        filters: [{ name: "querystring", args: ["category"] }, (catId: number) => categoryMap[catId]],
      },
      title: { selector: "td a[href^='index.php?page=torrent-details']" },
      url: { selector: "td a[href^='index.php?page=torrent-details']", attr: "href" },
      link: { selector: "a[href^='download.php?id=']", attr: "href" },
      // 改版后第 5 列是 `16/12/2026<br>09:39` 这类 dd/MM/yyyy HH:mm（时间线仍兼容旧模板的 Today/Yesterday 与相对时间）。
      time: {
        selector: ["td:nth-child(5):contains('day')", "td:nth-child(5):not(:contains('day'))"],
        switchFilters: {
          "td:nth-child(5):contains('day')": [timeFilterWithDay, timeFilterInZone],
          "td:nth-child(5):not(:contains('day'))": [timeFilterAbsDate, timeFilterWithoutDay],
        },
      },
      size: { selector: "td:nth-child(6)", filters: [{ name: "parseSize" }] },
      seeders: { selector: "td:nth-child(8)" },
      leechers: { selector: "td:nth-child(9)" },
      completed: { selector: "td:nth-child(10)", filters: [statsFilter] }, // D-10：完成数在第 10 列（Jackett hdspace.yml 的 grabs）
      comments: { selector: "td:nth-child(3)", filters: [statsFilter] },
      subTitle: {
        selector: "td:nth-child(2) > span",
        elementProcess: (el: HTMLElement) => {
          // 等价于「cloneNode + 删除全部后代 <a> + innerText.trim()」：
          // 克隆体是脱离文档的节点，其 innerText 按规范等于 textContent（见 docs/performance-audit.md P2-14）。
          return extractTextExcluding(el, "a").trim();
        },
      },
      tags: [
        {
          // E3-6：Jackett hdspace.yml 的 downloadvolumefactor 里 `images/sf.png`（side freeleech）同样是 0 下载量，
          // 只匹配 gold.png 会让侧边栏/活动位的免费种子在结果里不带 Free 标签。
          name: "Free",
          selector: "img[src*='gold.png'], img[src*='sf.png']",
        },
        {
          name: "50%",
          selector: "img[src*='silver.png']",
        },
        {
          name: "Internal",
          selector: "img[src*='internal.png']",
          color: "red",
        },
      ],

      ext_imdb: {
        selector: "td a[href*='imdb.com/title/tt']",
        attr: "href",
        filters: [{ name: "extImdbId" }],
      },
    },
  },

  list: [
    {
      urlPattern: ["/index\\.php\\?page\\=torrents"],
    },
  ],

  detail: {
    urlPattern: ["/index\\.php\\?page\\=torrent-details"],
    selectors: {
      title: { selector: "a[href^='download.php?id=']", filters: [{ name: "trim" }] },
      link: { selector: "a[href^='download.php?id=']", attr: "href" },
    },
  },

  userInfo: {
    pickLast: ["id", "name", "joinTime"],
    process: [
      {
        requestConfig: { url: "/index.php", responseType: "document" },
        selectors: {
          id: {
            selector: "a[href*='index.php?page=usercp']:first",
            attr: "href",
            filters: [{ name: "querystring", args: ["uid"] }],
          },
          name: { selector: "td[align='center'][style='text-align:center;']:contains('Welcome back')>span" },
          messageCount: {
            selector: ["a[href*='do=pm']"],
            filters: [{ name: "parseNumber" }],
          },
          uploaded: {
            selector: "td.green:contains('UP')",
            filters: [{ name: "parseSize" }],
          },
          downloaded: {
            selector: "td.red:contains('DL')",
            filters: [{ name: "parseSize" }],
          },
          ratio: { selector: "td.yellow:contains('Ratio')", filters: [{ name: "parseNumber" }] },
          levelName: {
            selector: "td[align='center'][style='text-align:center;']:contains('Rank')",
            filters: [{ name: "replace", args: ["Rank: ", ""] }],
          },
          bonus: {
            selector: "td.green:contains('Bonus')",
            filters: [{ name: "replace", args: ["Bonus: ", ""] }, { name: "parseNumber" }],
          },
          seeding: { selector: "img[src='images/actseed.png'] ~ font[color='green']" },
        },
      },
      {
        requestConfig: {
          url: "/index.php",
          responseType: "document",
          params: { page: "usercp" },
        },
        assertion: { id: "params.uid" },
        selectors: {
          joinTime: {
            selector: [
              "td.header:contains('Joined on') + td:not(:contains('day'))",
              "td.header:contains('Joined on') + td:contains('day')",
            ],
            switchFilters: {
              "td.header:contains('Joined on') + td:not(:contains('day'))": [timeFilterWithoutDay],
              "td.header:contains('Joined on') + td:contains('day')": [timeFilterWithDay, timeFilterInZone],
            },
          },
          lastAccessAt: {
            selector: [
              "td.header:contains('Last access') + td:contains('day')",
              "td.header:contains('Last access') + td:not(:contains('day'))",
            ],
            switchFilters: {
              "td.header:contains('Last access') + td:contains('day')": [timeFilterWithDay, timeFilterInZone],
              "td.header:contains('Last access') + td:not(:contains('day'))": [timeFilterWithoutDay],
            },
          },
          // TODO uploads / seedingSize：需本站总数及体积样本；上游 -1 哨兵不是真实统计。
        },
      },
      {
        requestConfig: {
          url: "/index.php",
          responseType: "document",
          params: { page: "modules", module: "seedbonus" },
        },
        selectors: {
          bonusPerHour: { selector: "td[valign='top'] > h3", filters: [{ name: "parseNumber" }] },
        },
      },
    ],
  },

  levelRequirements: [
    {
      id: 1,
      name: "Members",
      privilege: "Have access to Torrents, Seed Bonus, Upload, Helpdesk, Lottery pages.",
    },
    {
      id: 2,
      name: "HD Spacer",
      uploaded: "100GB",
      ratio: 1.05,
      privilege: "Have access to BlackJack, Expected, Catalog, Games pages.",
    },
    {
      id: 3,
      name: "HD Astronaut",
      uploaded: "500GB",
      ratio: 2.25,
      privilege: "Have access to HD Spacer extras and Top 10, Members, Requests, Episode pages.",
    },
    {
      id: 4,
      name: "HD Alien",
      uploaded: "2TB",
      ratio: 4.25,
      privilege: "Same access like HD Astronaut.",
    },
    {
      id: 5,
      name: "HD Internal",
      privilege: "Same access like HD Alien. Plus Golden Status for the uploaded torrents.",
    },
    {
      id: 6,
      name: "VIP",
      groupType: "vip",
      nameAka: ["V.I.P."],
      privilege: "Same access like HD Astronaut, immune to automatic demotion, automated HnR warnings and ratio watch.",
    },
    {
      id: 7,
      name: "Uploader",
      groupType: "manager",
      uploads: 20,
      privilege: "Access to HD Spacer and HD Astronaut extras. May upload and download any torrents.",
    },
    {
      id: 8,
      name: "Elite Uploader",
      groupType: "manager",
      uploaded: "20TB",
      ratio: 7,
      uploads: 100,
      privilege: "Same access like Uploader.",
    },
  ],
};
