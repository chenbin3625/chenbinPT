/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Indexers/Definitions/BeyondHDAPI.cs
 */
import { omit, toMerged } from "es-toolkit";
import type { AxiosRequestConfig, AxiosResponse } from "axios";

import {
  EResultParseStatus,
  ETorrentStatus,
  type ISearchInput,
  type ISiteMetadata,
  type IUserInfo,
  type ITorrent,
  type ITorrentTag,
  NoUserInputError,
} from "../types";
import PrivateSite from "../schemas/AbstractPrivateSite.ts";
import { isElementNode } from "../schemas/AbstractBittorrentSite";
import {
  buildCategoryOptionsFromList,
  classifySiteError,
  convertIsoDurationToSeconds,
  logMessage,
  siteErrorLogData,
} from "../utils";

/**
 * 解析 BeyondHD 的时长格式（如 "1Y 2M 3D 1h 7m 1s"、"1h 7m 1s"、"5m 10s"）：
 * 区分大小写的大写 M（月）与小写 m（分钟），分别组装日期与时间段后再交由 convertIsoDurationToSeconds。
 */
function parseBeyondHDDuration(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }

  const datePart = (trimmed.match(/\d+(?:[YyWwDd]|M)/g) ?? []).map((token) => token.toUpperCase()).join("");
  const timePart = (trimmed.match(/\d+(?:[HhSs]|m)/g) ?? []).map((token) => token.toUpperCase()).join("");
  if (!datePart && !timePart) {
    return undefined;
  }

  const isoDuration = `P${datePart}${timePart ? `T${timePart}` : ""}`;
  return convertIsoDurationToSeconds(isoDuration);
}

// Beyond-HD 普通列表页（/torrents）与热门页（/torrents/popular）共用的 DOM 选择器
const bhdListCommonSelectors: NonNullable<ISiteMetadata["list"]>[number]["selectors"] = {
  keywords: {
    selector: ":self",
    elementProcess: (doc: Document) => {
      const input =
        doc.querySelector<HTMLInputElement>("form.form-torrent-search input[name='search']") ??
        doc.querySelector<HTMLInputElement>("input#query");
      const inputVal = input?.value?.trim();
      if (inputVal) return inputVal;
      try {
        return new URL(doc.URL).searchParams.get("search")?.trim() ?? "";
      } catch {
        return "";
      }
    },
  },
  rows: { selector: "div.table-torrents table > tbody > tr:has(a.torrent-name)" },
  id: {
    selector: "a.torrent-name",
    elementProcess: (el: HTMLAnchorElement) => {
      const attrId = el.getAttribute("torrent")?.trim();
      if (attrId && /^\d+$/.test(attrId)) return attrId;
      const href = el.getAttribute("href")?.trim() ?? "";
      const path = href.split(/[?#]/, 1)[0].replace(/\/+$/, "");
      return path.match(/\.(\d+)$/)?.[1] || href;
    },
  },
  title: { selector: "a.torrent-name" },
  url: { selector: "a.torrent-name", attr: "href" },
  link: { selector: "a[href*='/download/']", attr: "href" },
  cover: {
    selector: "img.torrent-poster-img-small",
    attr: "src",
    filters: [(src: string) => (src.includes("/img/person.png") ? "" : src)],
  },
  time: {
    selector: "span.text-age",
    filters: [
      { name: "parseTTL" },
      // 非标准相对时间解析失败时 parseTTL 返回原串，转为空串由基类删除 time，避免 parseTimeWithZone 抛错清空整页
      (val: number | string) => (typeof val === "number" && Number.isFinite(val) ? val : ""),
    ],
  },
  size: {
    selector: "span.text-size",
    filters: [{ name: "parseSize" }],
  },
  author: {
    selector: ["span.font-smaller a.beta-link-hide", "span.font-smaller i.fa-user-secret"],
    text: "N/A",
    elementProcess: (el: HTMLElement) => (el.tagName === "A" ? el.textContent?.trim() || undefined : "ANONYMOUS"),
  },
  category: {
    selector: "td[id^='resulttorrent'] i.torrent-icon",
    attr: "title",
    filters: [(title: string) => title.replace(/\s+Torrent$/i, "").trim()],
  },
  seeders: { selector: ["td.torrent-seeders span[title='Seeders']", "td.torrent-seeders"] },
  leechers: { selector: ["td.torrent-leechers span[title='Leechers']", "td.torrent-leechers"] },
  comments: {
    selector: "span.commenttorrentbuttons span[id^='commenttorrentcount']",
    filters: [{ name: "parseNumber" }],
  },
  status: {
    // 实站核对：BHD 列表页状态图标位于末列直接子 <i>（绿苗 Seeding、粉红下箭头 Not Seeding=下载中、青勾 Snatched、灰叉 Not Snatched）
    selector:
      "td:last-child > i.fa-seedling, td:last-child > i.fa-arrow-down, td:last-child > i.fa-check[title='Snatched'], td:last-child > i.fa-times",
    text: ETorrentStatus.unknown,
    case: {
      "i.fa-seedling": ETorrentStatus.seeding,
      "i.fa-arrow-down": ETorrentStatus.downloading,
      "i.fa-check[title='Snatched']": ETorrentStatus.completed,
    },
  },
  progress: {
    selector: "td:last-child > i.fa-seedling, td:last-child > i.fa-check[title='Snatched']",
    text: 0,
    case: {
      "i.fa-seedling, i.fa-check[title='Snatched']": 100,
    },
  },
  tags: [
    {
      name: "Free",
      selector:
        "span.meta-stat a[href*='free=1'], span.meta-stat a[href*='freeleech=1'], span.meta-stat a[href*='nl=1'], span.meta-stat i.fas.fa-star[title*='100%'], span.meta-stat i.fa-peace[title*='100% Free']",
      color: "blue",
    },
    {
      // Limited UL 仅表示免费下载且上传计分有上限，单独保留非 Free 名称的说明标签避免被 normalizeTorrentPromotion 折叠丢弃
      name: "Limited UL",
      selector: "span.meta-stat a[href*='nl=1'], span.meta-stat i.fa-peace[title*='100% Free']",
      color: "blue-lighten-3",
    },
    {
      name: "75%",
      selector: "span.meta-stat a[href*='dl25=1'], span.meta-stat i.fas.fa-star[title*='25% Free']",
      color: "lime-darken-3",
    },
    {
      name: "50%",
      selector: "span.meta-stat a[href*='dl50=1'], span.meta-stat i.fas.fa-star[title*='50% Free']",
      color: "orange",
    },
    {
      name: "25%",
      selector: "span.meta-stat a[href*='dl75=1'], span.meta-stat i.fas.fa-star[title*='75% Free']",
      color: "purple",
    },
    {
      name: "可退款",
      selector: "span.meta-stat a[href*='refund=1'], span.meta-stat i.fa-percentage[title='Refundable']",
      color: "gray",
    },
    {
      name: "Rescue",
      selector: "span.meta-stat a[href*='rescue=1'], span.meta-stat i.fa-life-ring[title='Rescuable']",
    },
    {
      name: "Rewind",
      selector: "span.meta-stat a[href*='rewind=1'], span.meta-stat i.fa-popcorn[title='Rewind']",
    },
    {
      name: "Reboot",
      selector: "span.meta-stat a[href*='reboot=1'], span.meta-stat i.fa-redo[title='Rebootable']",
    },
    {
      name: "完结",
      selector: "a[href*='pack=1'], i.fa-tv-retro[title='TV Pack']",
    },
    {
      // 注意：非匿名上传者的 span.font-smaller 也带 .badge-internal，限定在分类列 td[id^='resulttorrent'] 内的官标/Quality Seal
      name: "官方",
      selector:
        "td[id^='resulttorrent'] span.badge-null.badge-internal, td[id^='resulttorrent'] i[title$='Quality Seal']",
      color: "blue-darken-2",
    },
    {
      name: "置顶",
      selector: "td.bg-pinned, i.fa-thumbtack",
      color: "red",
    },
    {
      // BHD 全站实行 H&R 规则，借由 rows 必有的 a.torrent-name 标记，避免 `*` 全子树遍历
      name: "H&R",
      selector: "a.torrent-name",
      color: "red",
    },
  ],
};

export const siteMetadata: ISiteMetadata = {
  version: 2,
  id: "beyondhd",
  name: "BeyondHD",
  aka: ["BHD"],
  description:
    "Beyond Your Imagination, BeyondHD is a community-built Movie/TV database." +
    "Every piece of data has been added by our amazing community since 2012.",
  tags: ["电影", "电视剧"],
  timezoneOffset: "+0000",

  collaborator: ["lengmianxia"],

  type: "private",
  schema: "F3NIX",

  urls: ["uggcf://orlbaq-uq.zr/"],

  category: [
    {
      name: "Category",
      key: "categories",
      keyPath: "data",
      options: [
        { name: "Movies", value: "1" },
        { name: "TV", value: "2" },
      ],
      cross: false,
    },
    {
      name: "Type",
      key: "types",
      keyPath: "data",
      options: buildCategoryOptionsFromList([
        ["UHD 100", "UHD 66", "UHD 50", "UHD Remux"],
        ["BD 50", "BD 25", "BD Remux"],
        ["2160p", "1080p", "1080i", "720p", "576p", "540p"],
        ["DVD 9", "DVD 5", "DVD Remux"],
        ["480p", "Other"],
      ]),
      cross: { mode: "comma" },
    },
    {
      name: "Source",
      key: "sources",
      keyPath: "data",
      options: buildCategoryOptionsFromList(["Blu-ray", "HD-DVD", "WEB", "HDTV", "DVD"]),
      cross: { mode: "comma" },
    },
    {
      name: "ReleaseGroup",
      key: "groups",
      keyPath: "data",
      options: buildCategoryOptionsFromList([
        "FraMeSToR",
        "BHDStudio",
        "BeyondHD",
        "RPG",
        "iROBOT",
        "iFT",
        "ZR",
        "MKVULTRA",
      ]),
      cross: { mode: "comma" },
    },
    // 原有一组 { name: "Internal", key: "internal", options: [{ name: "Yes", value: "1" }] }，已移除（审查 B-20a 的后续）。
    // 理由：它发出的 data.internal=1 **不是** BeyondHD API 的参数。依据上游 Jackett 的 BeyondHDAPI.cs
    // （本文件头部引用的来源）里 BHDParams 的**全量**枚举，与 internal 相关的只有 groups
    // （"Any internal release groups separated by comma(s)"），没有布尔型 internal 参数；
    // 而本节的其它组（Discount/SpecialDiscount/Special/Health）都用 cross: { mode: "append", key: "" }
    // 把选项的 value 直接当参数名发出（freeleech/limited/promo25/refund/alive…，全部在参数表内），
    // 唯独 Internal 没有对应参数——留着它只会让用户以为筛过了。想只看内部组请用上方 ReleaseGroup 组。
    {
      name: "Discount",
      key: "discount",
      keyPath: "data",
      options: [
        { name: "Freeleech", value: "freeleech" },
        { name: "Freeleech (Limited)", value: "limited" },
        { name: "25% Promo", value: "promo25" },
        { name: "50% Promo", value: "promo50" },
        { name: "75% Promo", value: "promo75" },
      ],
      cross: { mode: "append", key: "" },
    },
    {
      name: "SpecialDiscount",
      key: "specialDiscount",
      keyPath: "data",
      options: [
        { name: "Refund", value: "refund" },
        { name: "Rescue", value: "rescue" },
        { name: "Rewind", value: "rewind" },
        { name: "Reboot", value: "reboot" },
      ],
      cross: { mode: "append", key: "" },
    },
    {
      name: "Special",
      key: "special",
      keyPath: "data",
      options: [
        { name: "SD", value: "sd" },
        { name: "TV Pack", value: "pack" },
        { name: "Stream Optimized", value: "stream" },
        { name: "h264 codec", value: "h264" },
        { name: "h265 codec", value: "h265" },
      ],
      cross: { mode: "append", key: "" },
    },
    {
      name: "Health",
      key: "health",
      keyPath: "data",
      options: [
        { name: "Alive", value: "alive" },
        { name: "Dying", value: "dying" },
        { name: "Dead", value: "dead" },
        { name: "Reseed", value: "reseed" },
      ],
      cross: { mode: "append", key: "" },
    },
    {
      name: "种子状态",
      key: "seedStatus",
      // E1b-C10：本站搜索是 POST /api/torrents，筛选参数都在 body 的 data 里（同文件其余 7 组都写了 keyPath: "data"）。
      // 缺 keyPath 时会落到 params，发出 ?seeding=1 这类 query 而 API 不读，筛选静默无效。
      keyPath: "data",
      options: [
        { name: "seeding", value: "seeding" },
        { name: "leeching", value: "leeching" },
        { name: "completed", value: "completed" },
        { name: "incomplete", value: "incomplete" },
        // cross 为 append + key:"" 时参数名取自选项值（types/search.ts:232），故这里必须用该站 API 的
        // 参数名 notdownloaded（Jackett BeyondHDAPI.cs 与 moistari/bhdapi 均为 notdownloaded）；
        // 原先的 notdownload 会被服务端当成未知参数忽略。
        { name: "notdownloaded", value: "notdownloaded" },
      ],
      cross: { mode: "append", key: "" },
    },
    // 该站点提供的搜索参数过多，仅列举常用部分
  ],

  search: {
    skipNonLatinCharacters: true,
    keywordPath: "data.search",
    requestConfig: {
      url: "/api/torrents",
      method: "POST",
      data: {
        action: "search",
      },
      responseType: "json",
    },
    advanceKeywordParams: {
      imdb: {
        requestConfigTransformer: ({ requestConfig: config }) => {
          if (config?.data?.search) {
            config.data.imdb_id = config.data.search;
            delete config.data.search;
          }
          return config!;
        },
      },
      tmdb: {
        requestConfigTransformer: ({ requestConfig: config }) => {
          if (config?.data?.search) {
            config.data.tmdb_id = config.data.search;
            delete config.data.search;
          }
          return config!;
        },
      },
    },
    selectors: {
      rows: { selector: "results" },
      id: { selector: "id" },
      title: { selector: "name" },
      // 该站点类似于Unit3D，不提供或者说没有subTitle
      url: { selector: "url" },
      // 不设置 RSSKEY时，推断下载连接
      link: {
        selector: ["download_url", "url"],
        filters: [
          // E1b-C9：BHD 在未配置 rsskey 时返回 `download_url: null`。getFieldData 的多选择器只在取到
          // `undefined` 时才换下一个选择器，null 会让循环直接 break，随后 `String(null)` → "null"，
          // fixLink 把它拼成 `<site>/api/null` 且因为是真值不会再走详情页兜底（下载链路整条 404）。
          // 这里把 null/空值归一成空串，让基类 getTorrentDownloadLink 回落到详情页的 .download_link。
          (q: string | null | undefined) => (q ? String(q).replace("torrents", "download") : ""),
        ],
      },
      time: { selector: "created_at", filters: [{ name: "parseTime" }] },
      size: { selector: "size" },
      author: { text: "N/A", selector: "uploaded_by" },
      seeders: { selector: "seeders" },
      leechers: { selector: "leechers" },
      completed: { selector: "times_completed" },
      // API 不返回评论数，留空（避免以字符串 "N/A" 污染数字字段）
      category: { selector: "category" },
      // tags 交由 parseTorrentRowForTags 处理
      ext_imdb: { selector: "imdb_id" },
    },
  },

  list: [
    {
      // /torrents/popular 第 10 列为 Rank 而非完成数，单独匹配以省略 completed 字段
      urlPattern: ["^https?://[^/?#]+/torrents/popular/?(?:[?#].*)?$"],
      mergeSearchSelectors: false,
      selectors: bhdListCommonSelectors,
    },
    {
      urlPattern: ["^https?://[^/?#]+/torrents/?(?:[?#].*)?$"],
      mergeSearchSelectors: false,
      selectors: {
        ...bhdListCommonSelectors,
        completed: { selector: "td.torrent-completes span[title='Times Completed']" },
      },
    },
  ],

  detail: {
    urlPattern: ["/torrents/(.+)\\.(\\d+)"],
    selectors: {
      id: {
        selector: ":self",
        elementProcess: (element: Document) => {
          // 尝试从页面 URL 中获取 ID，例如 /torrent/158672
          const url = element.URL;
          const urlIdMatch = url.match(/\/torrents\/(.+)\.(\d+)/);
          if (urlIdMatch && urlIdMatch[2]) {
            return urlIdMatch[2];
          }

          // 如果两种方式都找不到 ID，则返回 undefined
          return undefined;
        },
      },
      title: {
        selector: ["tr:has(td:first-child:contains('Name')) > td:last-child"],
        switchFilters: {
          "tr:has(td:first-child:contains('Name')) > td:last-child": [
            (element: string) => {
              if (!element) {
                return undefined;
              }

              return element;
            },
          ],
        },
      },
      link: {
        selector: ["a[href*='/download/']"],
        attr: "href",
      },
    },
  },

  userInfo: {
    pickLast: ["name", "id"],
    selectors: {
      // '/'
      name: { selector: ["img.beta-image-avatar"], attr: "title" },
      id: { selector: ["meta[name='secret-id']"], attr: "content" },
      uploaded: { selector: ["ul#beta-stats li a:has(> i.fas.fa-arrow-up)"], filters: [{ name: "parseSize" }] },
      downloaded: { selector: ["ul#beta-stats li a:has(> i.fas.fa-arrow-down)"], filters: [{ name: "parseSize" }] },
      ratio: { selector: ["ul#beta-stats li a:has(> span > i.fas.fa-sync-alt)"], filters: [{ name: "parseNumber" }] },
      bonus: { selector: ["ul#beta-stats li a:has(> i.fas.fa-star)"], filters: [{ name: "parseNumber" }] },
      seeding: { selector: ["ul#beta-stats li a:has(> i.fas.fa-seedling)"], filters: [{ name: "parseNumber" }] },
      hnrUnsatisfied: {
        selector: ["ul#beta-stats li a:has(> i.fas.fa-skull-crossbones)"],
        filters: [{ name: "parseNumber" }],
      },
      // '/users/$user.name$.$user.id$'
      levelName: {
        selector: ["div[style*='margin-left'] a.beta-alert"],
        attr: "title",
      },
      uploads: {
        selector: [".button-right .bhd-block:nth-child(1) .class-highlight"],
        filters: [(text) => text.replace(/,/g, "").match(/\d+/)?.[0] ?? ""],
      },
      leeching: {
        selector: [".button-right .bhd-block:nth-child(2) .bhd-tidbit-icon"],
        filters: [{ name: "parseNumber" }],
      },
      snatches: {
        selector: [".button-right .bhd-block:nth-child(4) .bhd-tidbit-icon"],
        filters: [{ name: "parseNumber" }],
      },
      trueRatio: {
        selector: ["td.bhd-user-left:contains('Real Ratio') + td span.badge-user"],
        filters: [{ name: "parseNumber" }],
      },
      joinTime: {
        selector: ["div.button-holder h5:contains('Member Since: ')"],
        filters: [
          (text: string) => {
            const match = text.match(/Member Since:\s*(\d{4}-\d{2}-\d{2})/);
            return match ? match[1] : text;
          },
          { name: "parseTime", args: ["yyyy-MM-dd"] },
        ],
      },
      lastAccessAt: {
        selector: ["td.bhd-user-left:contains('Last Active') + td .bhd-sub-cell"],
        filters: [
          { name: "split", args: ["(", 0] },
          (text: string) => text.replace(/\s+/g, " ").trim(),
          { name: "parseTime", args: ["EEE, MMM d, yyyy h:mm a"] },
        ],
      },
      seedingSize: {
        selector: ["td.bhd-user-left:contains('Active Seed Size') + td span.badge-user"],
        filters: [{ name: "parseSize" }],
      },
      seedingTime: {
        selector: ["td.bhd-user-left:contains('Total Seedtime') + td span.badge-user"],
        // 该站点提供 "1Y 2M 3D 1h 7m 1s"，需区分大小写 M/m 并转换至秒存储
        elementProcess: (element: HTMLElement) => parseBeyondHDDuration(element.textContent ?? ""),
      },
      averageSeedingTime: {
        selector: ["td.bhd-user-left:contains('Average Seedtime') + td span.badge-user"],
        elementProcess: (element: HTMLElement) => parseBeyondHDDuration(element.textContent ?? ""),
      },
      specialSeedingSize: {
        selector: ["td.bhd-user-left:contains('Special Seed Size') + td span.badge-user"],
        filters: [{ name: "parseSize" }],
      },
      messageCount: {
        text: 0,
        selector: [".beta-alert[title='Private Messages'] .notify"],
        // E1b-C18：站点只提供「有无未读」，原实现命中元素时无条件返回 11（伪造数字）。
        // 改为：能解析出真实数量就用数量，否则用 1 表达「有未读」（无未读时选择器不命中 → text: 0）。
        elementProcess: (element: HTMLElement) => {
          const parsed = Number.parseInt((element.textContent ?? "").trim(), 10);
          return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
        },
      },
      // '/bp'
      bonusPerHour: {
        selector: [".panel-body.no-padding .hd-table > div:first-child .class-bold"],
        filters: [{ name: "parseNumber" }],
      },
    },
  },

  levelRequirements: [
    {
      id: 1,
      name: "Recruit",
      ratio: 0.25,
      privilege:
        "Can Download; Can rescue 5 torrents per day until 25 pending completion; Members in this class are capped at receiving 1,000 BP in gifts/tips per member.",
    },
    {
      id: 2,
      name: "User",
      ratio: 0.25,
      uploaded: "50GiB",
      interval: "P14D",
      seedingTime: "P25D",
      snatches: 5,
      privilege:
        "Can Request Reseeds; Can Request Torrents; Can Remove HNRs (with BP); Bypass Upload Moderation; Change Avatar;Can rescue 6 torrents per day until 30 pending completion.",
    },
    {
      id: 3,
      name: "Member",
      ratio: 0.4,
      uploaded: "400GiB",
      interval: "P1M",
      averageSeedingTime: "P10D",
      seedingTime: "P8M10D",
      snatches: 25,
      privilege:
        "View Workhouse; View Internals; View Staff; View Site Stats; Change Title; Change About; Change Signature; Can rescue 10 torrents per day until 30 pending completion.",
    },
    {
      id: 4,
      name: "Expert",
      ratio: 0.55,
      uploaded: "800GiB",
      interval: "P3M",
      averageSeedingTime: "P15D",
      seedingTime: "P2Y20D",
      snatches: 50,
      privilege:
        "Send Invites; View Torrent Peers; View Torrent History; Change Profile Cover; Can rescue 11 torrents per day until 33 pending completion.",
    },
    {
      id: 5,
      name: "Pro",
      ratio: 0.7,
      uploaded: "1.25TiB",
      interval: "P6M",
      averageSeedingTime: "P30D",
      seedingTime: "P4Y11M",
      specialSeedingSize: "500GiB",
      snatches: 60,
      privilege: "View Invite Forum; View Chat History; Can rescue 12 torrents per day until 36 pending completion.",
    },
    {
      id: 6,
      name: "Elite",
      ratio: 0.85,
      uploaded: "2.5TiB",
      interval: "P9M",
      averageSeedingTime: "P45D",
      seedingTime: "P9Y3M",
      specialSeedingSize: "2TiB",
      snatches: 75,
      privilege:
        "Can rescue 15 torrents per day until 45 pending completion. Receive 2 FL token(s) for every 30 days this class is retained.",
    },
    {
      id: 7,
      name: "Master",
      ratio: 1.0,
      uploaded: "8TiB",
      interval: "P1Y",
      averageSeedingTime: "P60D",
      seedingTime: "P41Y1M5D",
      specialSeedingSize: "4TiB",
      snatches: 250,
      privilege:
        "View Torrent Changes; View Movie / TV Edits; Can rescue 16 torrents per day until 48 pending completion. Receive 2 FL token(s) for every 30 days this class is retained. Receive 25% discount on all downloads.",
    },
    {
      id: 8,
      name: "King",
      ratio: 1.25,
      uploaded: "24TiB",
      interval: "P2Y",
      averageSeedingTime: "P90D",
      seedingTime: "P123Y3M15D",
      specialSeedingSize: "8TiB",
      snatches: 500,
      privilege:
        "Edit Movie / TV Details; Can rescue 20 torrents per day until 60 pending completion. Receive 2 FL token(s) for every 30 days this class is retained. Receive 50% discount on all downloads.",
    },
    {
      id: 9,
      name: "Emperor",
      ratio: 4,
      uploaded: "96TiB",
      downloaded: "24TiB",
      interval: "P5Y",
      averageSeedingTime: "P180D",
      seedingTime: "P123Y3M15D",
      specialSeedingSize: "48TiB",
      snatches: 10000,
      privilege:
        "Can rescue 40 torrents per day until 120 pending completion. Receive 5 FL token(s) for every 30 days this class is retained. Receive 1 invite(s) for every 30 days this class is retained. Receive 100% discount on all downloads.",
    },
    // Special Classes Overview
    { id: 100, name: "Pirater", groupType: "vip" },
    { id: 101, name: "Celebrity", groupType: "vip" },
    { id: 102, name: "Legend", groupType: "vip" },
    { id: 103, name: "Uploader", groupType: "vip" },
    { id: 104, name: "Internal", groupType: "vip" },
    // Staff Classes
    { id: 200, name: "Moderator", groupType: "manager" },
    { id: 201, name: "Bot", groupType: "manager" },
    { id: 202, name: "SysOp", groupType: "manager" },
  ],

  userInputSettingMeta: [
    {
      name: "apikey",
      label: "API Key（不设置将无法进行搜索）",
      hint: "Find the API keys under your security settings (your profile picture -> my security)",
      required: false,
    },
    {
      name: "rsskey",
      label: "RSS Key",
      hint: "Your personal RSS key (RID) if you wish get download_url without cookies",
      required: false,
    },
  ],
};

interface IBhdRawTorrent {
  id: number;
  name: string;
  folder_name: string;
  info_hash: string;
  size: number;
  uploaded_by: string | null;
  category: string;
  type: string;
  dv: number;
  hdr10: number;
  "hdr10+": number;
  hlg: number;
  audios: string;
  subtitles: string;
  commentary: number;
  description: string;
  mediainfo: number;
  nfo: number;
  seeders: number;
  leechers: number;
  times_completed: number;
  imdb_id: string | null;
  tmdb_id: string | null;
  bhd_rating: number | null;
  tmdb_rating: number | null;
  imdb_rating: number | null;
  year: number;
  exclusive: number;
  internal: number;
  tv_pack: number;
  promo25: number;
  promo50: number;
  promo75: number;
  freeleech: number;
  rewind: number;
  refund: number;
  reboot: number;
  limited: number;
  rescue: number;
  bumped_at: string;
  created_at: string;
  url: string;
  download_url: string | null;
}

interface IBhdSearchRawResp<T> {
  status_code: number;
  page: number;
  results: T;
  total_pages: number;
  total_results: number;
  success: boolean;
}

export default class BeyondHD extends PrivateSite {
  public override async getUserInfoResult(lastUserInfo: Partial<IUserInfo> = {}): Promise<IUserInfo> {
    let flushUserInfo: IUserInfo = {
      status: EResultParseStatus.unknownError,
      updateAt: +new Date(),
      site: this.metadata.id,
    };

    if (!this.allowQueryUserInfo) {
      flushUserInfo.status = EResultParseStatus.passParse;
      return flushUserInfo;
    }

    try {
      // 获取基础信息
      flushUserInfo = toMerged(flushUserInfo, await this.getUserBaseInfoFromSite());

      // 获取扩展信息：优先使用本次首页解析出的最新 name/id，缺失时再回落到 lastUserInfo
      const userName = flushUserInfo.name || lastUserInfo?.name;
      const userId = flushUserInfo.id || lastUserInfo?.id;
      if (userName && userId) {
        flushUserInfo = toMerged(
          flushUserInfo,
          await this.getUserExtendInfoFromDetails(String(userName), String(userId)),
        );
      }

      // 获取时魔
      flushUserInfo = toMerged(flushUserInfo, await this.getBonusPerHourFromBonus());

      if (this.metadata.levelRequirements && flushUserInfo.levelName && typeof flushUserInfo.levelId === "undefined") {
        flushUserInfo.levelId = this.guessUserLevelId(flushUserInfo as IUserInfo);
      }

      flushUserInfo.status = EResultParseStatus.success;
    } catch (e) {
      // E1b-C12：与原基类一致——网络/5xx 归为可重试的 unknownError，needLogin 单独映射，
      // 并透传 statusMsg + 写日志；原实现只有 parseError/needLogin 两档，网络错误会被误报成「解析失败」。
      const { status, statusMsg, retryable } = classifySiteError(e);
      flushUserInfo.status = status;
      flushUserInfo.statusMsg = statusMsg;
      logMessage(
        `[Site] ${this.name} getUserInfoResult failed (status=${EResultParseStatus[status]}, retryable=${retryable})`,
        { site: this.metadata.id, status, retryable, error: siteErrorLogData(e) },
        retryable ? "warn" : "error",
      );
    }

    return flushUserInfo;
  }

  protected async getUserBaseInfoFromSite(): Promise<Partial<IUserInfo>> {
    const { data: dataDocument } = await this.request<Document>({ url: "/", responseType: "document" }, true);

    const selectors = this.metadata.userInfo?.selectors!;
    // E1b-C12 / H-6：基类 getUserInfoResult 的「零命中」保护在本类是整段重写的，必须在这里复刻。
    const matches = this.checkUserInfoSelectorMatches(dataDocument, selectors, ["id", "name"], []);
    if (matches.declared > 0 && matches.matched === 0) {
      throw new Error(`用户信息页未命中 id/name（${matches.declared} 个 selector 全部落空），页面可能已改版`);
    }

    return this.getFieldsData(dataDocument, selectors, ["id", "name"], {
      dropEmptyMisses: true,
    }) as Partial<IUserInfo>;
  }

  protected async getUserExtendInfoFromDetails(userName: string, userId: string): Promise<Partial<IUserInfo>> {
    const { data: dataDocument } = await this.request<Document>({
      url: `/users/${userName}.${userId}`,
      responseType: "document",
    });

    const selectors = this.metadata.userInfo?.selectors!;
    const selectorFields = Object.keys(omit(selectors, ["id", "name", "bonusPerHour"]));
    // E1b-C12 / H-6：关键字段（uploaded/downloaded）未命中由 checkUserInfoSelectorMatches 直接抛错；
    // 其余字段全落空时也抛错，避免把空值当成 success 写进历史。
    const matches = this.checkUserInfoSelectorMatches(dataDocument, selectors, selectorFields);
    if (matches.declared > 0 && matches.matched === 0) {
      throw new Error(
        `用户信息页未命中任何字段（${matches.declared} 个 selector 全部落空），页面可能已改版或不是用户信息页`,
      );
    }

    return this.getFieldsData(dataDocument, selectors, selectorFields, {
      dropEmptyMisses: true,
    }) as Partial<IUserInfo>;
  }

  protected async getBonusPerHourFromBonus(): Promise<Partial<IUserInfo>> {
    const { data: dataDocument } = await this.request<Document>({ url: "/bp", responseType: "document" });

    return this.getFieldsData(dataDocument, this.metadata.userInfo?.selectors!, ["bonusPerHour"], {
      dropEmptyMisses: true,
    }) as Partial<IUserInfo>;
  }

  public override async request<T>(axiosConfig: AxiosRequestConfig, checkLogin = true): Promise<AxiosResponse<T>> {
    if (axiosConfig.url === "/api/torrents") {
      const apikey = this.userConfig.inputSetting?.apikey;
      if (!apikey) {
        throw new NoUserInputError("API Key"); // 未填写 API Key 时直接拦截，避免搜索被误判为需要登录
      }
      const rsskey = this.userConfig.inputSetting?.rsskey ?? "";
      axiosConfig.url = `/api/torrents/${apikey}`;
      axiosConfig.data = { ...axiosConfig.data, rsskey: `${rsskey}` };
    }
    return await super.request<T>(axiosConfig, checkLogin);
  }

  protected override loggedCheck(raw: AxiosResponse<IBhdSearchRawResp<any>>): boolean {
    const isApiResp = raw.config.url?.startsWith("/api") ?? false;
    if (isApiResp) {
      // E1b-C9：loggedCheck 的语义是「是否已登录」。原实现把任意业务失败（限流、参数不合法、维护）
      // 都当成未登录，request() 随即抛 NeedLoginError（不可重试），用户去重新登录也无法解决。
      // 只有明确的鉴权特征才返回 false，其余交给业务层 / 后续的 4xx/5xx ServerError。
      const data = (raw.data ?? {}) as { message?: unknown; error?: unknown; status_message?: unknown };
      const message = `${data.message ?? data.error ?? data.status_message ?? ""}`;
      const authFailed =
        raw.status === 401 ||
        raw.status === 403 ||
        /api[-_ ]?key|unauthori[sz]ed|invalid\s+(api\s+)?key|not\s+logged\s+in|please\s+log\s*in/i.test(message);
      return !authFailed;
    }
    return super.loggedCheck(raw);
  }

  protected override parseTorrentRowForTags(
    torrent: Partial<ITorrent>,
    row: Element | IBhdRawTorrent,
    searchConfig: ISearchInput,
  ): Partial<ITorrent> {
    // 列表页（/torrents 与 /torrents/popular）走 DOM 行：沿用基类的 tags 选择器解析
    if (isElementNode(row)) {
      return super.parseTorrentRowForTags(torrent, row, searchConfig);
    }

    const tags: ITorrentTag[] = [];

    const statusTags: Record<string, { name: string; color?: string }> = {
      exclusive: { name: "Excl.", color: "deep-orange-darken-1" },
      // E1b-C11：BHD 的 promo25 表示「减免 25%」（实付 75%），promo75 表示「减免 75%」（实付 25%），
      // 与 Jackett BeyondHDAPI.cs 的 DownloadVolumeFactor 映射一致（.75/.50/.25）。
      // Unit3D 引擎的标签约定同样是「百分比 = 减免比例」，原实现把两个标签互换，用户会按错误折扣挑种。
      promo25: { name: "25%", color: "lime-darken-3" },
      promo50: { name: "50%", color: "orange" },
      promo75: { name: "75%", color: "purple" },
      freeleech: { name: "Free", color: "blue" },
      rewind: { name: "Rewind" },
      refund: { name: "Refund" },
      rescue: { name: "Rescue" },
      reboot: { name: "Reboot" },
      tv_pack: { name: "完结" },
      internal: { name: "官方", color: "blue" },
      dv: { name: "DoVi", color: "indigo" },
      hdr10: { name: "HDR10", color: "orange" },
      "hdr10+": { name: "HDR10+", color: "deep-orange" },
      hlg: { name: "HLG", color: "purple" },
      commentary: { name: "评论音轨", color: "teal" },
    };

    for (const key of Object.keys(statusTags)) {
      const flag = (row as unknown as Record<string, unknown>)[key];
      if (flag === 1 || flag === true || flag === "1") {
        tags.push(statusTags[key as keyof typeof statusTags]);
      }
    }

    if (row.limited === 1) {
      tags.push({ name: "Free", color: "blue" }, { name: "Limited UL", color: "blue-lighten-3" });
    }

    const languageRegex = /(Chinese|Cantonese)(\s*\(.*\))?/i;
    const audioArray = row.audios?.split(/\s*,\s*/).filter((item) => item.trim() !== "");
    if (audioArray?.some((audio) => languageRegex.test(audio))) {
      tags.push({ name: "中配", color: "cyan" });
    }
    const subtitleArray = row.subtitles?.split(/\s*,\s*/).filter((item) => item.trim() !== "");
    if (subtitleArray?.some((subtitle) => languageRegex.test(subtitle))) {
      tags.push({ name: "中字", color: "lime" });
    }

    // DEFS2-2 收尾（统一判据：站点是否全站 H&R，而非选择器形状）：
    // 本站属上游 fb79a2a7「feat: add default H&R tags with red color for global sites」(PR #336)
    // 明确列出的全站 H&R 站点——站点规则对**全部**下载都规定 H&R 义务，故对每一行无条件贴 H&R
    //（效果等价于恒真 selector:"*"，属刻意设计，不得按「恒真伪标签」删除；与 torrenting.ts 同一约定）。
    tags.push({ name: "H&R", color: "red" });

    torrent.tags = tags;
    return torrent;
  }
}
