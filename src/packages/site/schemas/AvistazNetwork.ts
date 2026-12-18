import { type AxiosRequestConfig, type AxiosResponse } from "axios";
import urlJoin from "url-join";
import { selectElements } from "../utils/selector";

import PrivateSite from "./AbstractPrivateSite";

import {
  EResultParseStatus,
  ETorrentStatus,
  TSchemaMetadataListSelectors,
  type ISiteMetadata,
  type IUserInfo,
  type ITorrent,
  type ITorrentTag,
  type ISearchInput,
  type IElementQuery,
  NeedLoginError,
  NoTorrentsError,
  NoUserInputError,
  type TSchemaMetadata,
} from "../types";
import {
  parseSizeString,
  mapWithConcurrency,
  classifySiteError,
  logMessage,
  siteErrorLogData,
  isNetworkLikeError,
  ServerError,
} from "../utils";
import { getElementText as getText, normalizeText } from "../utils/html.ts";

export const enableAvistazUserInfoFetching = import.meta.env.VITE_ENABLE_AVISTAZ_USER_INFO_FETCHING === "true";

interface AuthSuccessResp {
  token: string;
  expiry: number;
}

interface AuthFailResp {
  message: string;
}

type AvzNetAuthResp = AuthSuccessResp | AuthFailResp;

function isAuthSuccessResp(data: unknown): data is AuthSuccessResp {
  return (
    !!data &&
    typeof data === "object" &&
    "token" in data &&
    typeof data.token === "string" &&
    data.token.trim().length > 0 &&
    "expiry" in data &&
    typeof data.expiry === "number" &&
    Number.isFinite(data.expiry) &&
    data.expiry > 0
  );
}

function isAuthFailResp(data: unknown): data is AuthFailResp {
  return !!data && typeof data === "object" && "message" in data && typeof data.message === "string";
}

const commonListSelectors: TSchemaMetadataListSelectors = {
  subTitle: { text: "" },
  comments: { text: "N/A" },
  category: { selector: "i[data-original-title]", attr: "data-original-title" },
};

function getOwnText(element?: Element | null): string {
  if (!element) return "";
  return normalizeText(
    Array.from(element.childNodes)
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent ?? "")
      .join(" "),
  );
}

function getProfileTableValue(document: Document, label: string): string {
  const labelPattern = new RegExp(`^${label}$`, "i");
  for (const row of selectElements("table tr", document)) {
    const cells = Array.from(row.children);
    if (cells.length < 2) continue;

    const rowLabel = getText(cells[0]).replace(/^[^A-Za-z]+/, "");
    if (labelPattern.test(rowLabel)) {
      const ownText = getOwnText(cells[1]);
      if (ownText) return ownText;

      const semanticValue = selectElements(".user-group, .badge-user, .badge, strong, span", cells[1])[0];
      return getText(semanticValue) || getText(cells[1]);
    }
  }
  return "";
}

function getTorrentRowSize(row: Element): number {
  const selectors = [
    "span.badge-extra.fa-database",
    "div.d-block span.text-yellow",
    "td[data-label='Size']",
    ".torrent-size",
    ".text-yellow",
  ];

  for (const selector of selectors) {
    const element = selectElements(selector, row)[0];
    if (!element) continue;

    const size = parseSizeString(getText(element));
    if (size > 0) return size;
  }

  const sizeMatch = getText(row).match(/\d[\d,]*(?:\.\d+)?\s*[ZEPTGMK]i?B\b/i);
  if (sizeMatch) return parseSizeString(sizeMatch[0]);

  return 0;
}

function isSeedingTorrentRow(row: Element): boolean {
  const cells = Array.from(row.children);
  return cells.some((cell) => /^(?:seed|seeding)$/i.test(getText(cell)));
}

function getActivePageCount(document: Document): number {
  return selectElements("a[href*='page=']", document).reduce((maxPage, link) => {
    const pageMatch = link.getAttribute("href")?.match(/[?&]page=(\d+)/);
    return pageMatch ? Math.max(maxPage, Number(pageMatch[1])) : maxPage;
  }, 1);
}

function getSeedingSize(document: Document): number {
  return selectElements("table tr", document).reduce((total, row) => {
    if (!isSeedingTorrentRow(row)) return total;
    return total + getTorrentRowSize(row);
  }, 0);
}

function getBonusPerHour(document: Document): string {
  for (const row of selectElements("table tr", document)) {
    const cells = Array.from(row.children);
    if (cells.length < 2) continue;

    const label = getText(cells[0]);
    if (/^(?:Total Earnings|Projected Hourly Rate)\b/i.test(label)) {
      return getText(cells[cells.length - 1]);
    }
  }

  for (const heading of selectElements("h1, h2, h3, h4, h5, h6", document)) {
    const text = getText(heading);
    if (/\d[\d,.]*\s*(?:points per hour|BP\/hr)/i.test(text)) return text;
  }

  return "";
}

function getProfileCounterValue(document: Document, labels: string[]): string {
  const escapedLabels = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const labelPattern = new RegExp(`(?:${escapedLabels.join("|")})`, "i");
  for (const item of selectElements(".card .tag, .well li", document)) {
    const text = getText(item);
    if (labelPattern.test(text)) {
      return text;
    }
  }
  return "";
}

function getRatioBarValue(document: Document, label: string): string {
  const titledElement = selectElements(`.ratio-bar [title='${label}']`, document)[0];
  if (titledElement) {
    return getText(titledElement);
  }

  const labelPattern = new RegExp(`\\b${label}\\s*:`, "i");
  for (const item of selectElements(".ratio-bar li, .ratio-bar .d-inline-block", document)) {
    const text = getText(item);
    if (labelPattern.test(text)) {
      return text;
    }
  }
  return "";
}

/**
 * 合并「可选页面」的解析结果：这些页面（做种列表 / 时魔等）失败只应丢掉对应字段，
 * 因此保留既有的「吞掉异常」语义，但记一条日志，避免网络失败被无声地当成「站点没有该数据」。
 */
async function mergeUserInfo<T extends Partial<IUserInfo>>(
  userInfo: IUserInfo,
  parseAction: () => Promise<T>,
  optionalField: string,
): Promise<IUserInfo> {
  try {
    return { ...userInfo, ...(await parseAction()) };
  } catch (error) {
    logMessage(
      `[Site] ${userInfo.site} optional user info step '${optionalField}' failed`,
      { site: userInfo.site, error: siteErrorLogData(error) },
      "debug",
    );
    return userInfo;
  }
}

export const avzNetDiscountMap: Record<number, string> = {
  1: "Free-Download",
  2: "Half-Download",
  3: "Double Upload",
};

export interface IAvzNetRawTorrent {
  id: number;
  file_name: string;
  file_size: number;
  file_count: number;
  info_hash: string;
  url: string;
  download: string;
  category?: {
    [key: string]: string;
  };
  type?: string;
  resolution: {
    [key: string]: string;
  };
  created_at: string;
  seed: number;
  leech: number;
  completed: number;
  downloaded: number;
  upload_multiply: number;
  download_multiply: number;
  audio?: Array<{
    language: string;
  }>;
  subtitle?: Array<{
    language: string;
  }>;
  movie_tv?: {
    imdb: string;
    tmdb: string;
    tvdb: string;
    [key: string]: any;
  };
  images: string[];
  description: string;
  [key: string]: any;
}

// 种子列表页
export const listTorrentPageMetadata: NonNullable<ISiteMetadata["list"]>[number] = {
  urlPattern: ["/torrents"],
  mergeSearchSelectors: false,
  selectors: {
    ...commonListSelectors,
    rows: { selector: "#content-area > div.block > div > table:nth-child(3) > tbody > tr" },

    id: {
      selector: "div.torrent-file a[href*='/torrent/']",
      attr: "href",
      filters: [
        (href: string) => {
          // B-3：必须是 \d+，早先的 \d 只取首位数字（/torrent/12345/name → "1"），
          // 会让列表页每一行拿到重复/错误的 ITorrent.id，而 id 是扩展级身份；
          // 返回风格与 listHistoryPageMetadata 中的同款过滤保持一致。
          const torrentIdMatch = href.match(/\/torrent\/(\d+)/);
          return torrentIdMatch?.[1] ?? undefined;
        },
      ],
    },
    title: { selector: "div.torrent-file a[href*='/torrent/']" },
    url: { selector: "div.torrent-file a[href*='/torrent/']", attr: "href" },
    link: { selector: "td:nth-child(3) a[href*='/download/torrent/']", attr: "href" },
    // time显示为1 minute/1 hour，放弃获取
    size: { selector: "td:nth-child(6)", filters: [{ name: "parseSize" }] },

    seeders: { selector: "td:nth-child(7)" },
    leechers: { selector: "td:nth-child(8)" },
    completed: { selector: "td:nth-child(9)" },
  },
};

// 下载历史页和HR页
export const listHistoryPageMetadata: NonNullable<ISiteMetadata["list"]>[number] = {
  urlPattern: ["/profile/(.+)/history"],
  mergeSearchSelectors: false,
  selectors: {
    ...commonListSelectors,
    rows: { selector: "div.block > div.table-responsive > table > tbody > tr" },

    id: {
      selector: "a.torrent-filename",
      attr: "href",
      filters: [
        (href: string) => {
          const match = href.match(/\/torrent\/(\d+)/);
          return match?.[1] ?? undefined;
        },
      ],
    },
    // Bootstrap tooltip 初始化后将 title 移至 data-original-title
    title: { selector: "a.torrent-filename", attr: "data-original-title" },
    category: { selector: "td:first-child i", attr: "data-original-title" },
    url: { selector: "a.torrent-filename", attr: "href" },
    link: { selector: "a.torrent-download-icon", attr: "href" },
    // 行内存在同色的 span.badge-extra（上传量/下载量/Credited Download），用 FA 图标类唯一区分
    size: { selector: "span.badge-extra.fa-database", filters: [{ name: "parseSize" }] },
    seeders: { selector: "span.badge-extra.fa-arrow-up" },
    leechers: { selector: "span.badge-extra.fa-arrow-down" },
    completed: { selector: "span.badge-extra.fa-check" },
  },
};

/**
 * 默认用户信息配置，仅在开启 `VITE_ENABLE_AVISTAZ_USER_INFO_FETCHING=true` 时挂载到 `SchemaMetadata.userInfo`。
 * 单独导出供子类（如 animez）复用 selectors，避免默认构建下访问 `SchemaMetadata.userInfo` 报错。
 */
export const avzNetUserInfo: TSchemaMetadata<"userInfo">["userInfo"] = {
  pickLast: ["name"],
  selectors: {
    name: {
      selector: ":self",
      elementProcess: (document: Document) =>
        getProfileTableValue(document, "Username") ||
        getText(
          selectElements(
            ".ratio-bar a[href*='/profile/'] .user-group, .ratio-bar a[href*='/profile/'] .badge-user",
            document,
          )[0],
        ),
    },
    levelName: {
      selector: ":self",
      elementProcess: (document: Document) =>
        getProfileTableValue(document, "Rank") ||
        getText(
          selectElements(
            ".ratio-bar .container > div:nth-child(2) .user-group, .ratio-bar li:nth-child(2) .badge-user",
            document,
          )[0],
        ),
    },
    uploaded: {
      selector: ":self",
      elementProcess: (document: Document) =>
        getProfileTableValue(document, "Uploaded") || getRatioBarValue(document, "Upload"),
      filters: [{ name: "parseSize" }],
    },
    downloaded: {
      selector: ":self",
      elementProcess: (document: Document) =>
        getProfileTableValue(document, "Downloaded") || getRatioBarValue(document, "Download"),
      filters: [{ name: "parseSize" }],
    },
    ratio: {
      selector: ":self",
      elementProcess: (document: Document) =>
        getProfileTableValue(document, "Ratio") || getRatioBarValue(document, "Ratio"),
      filters: [{ name: "parseNumber" }],
    },
    bonus: {
      selector: ":self",
      elementProcess: (document: Document) =>
        getProfileTableValue(document, "Bonus Points") || getRatioBarValue(document, "Bonus"),
      filters: [{ name: "parseNumber" }],
    },
    bonusPerHour: {
      selector: ":self",
      elementProcess: getBonusPerHour,
      filters: [{ name: "parseNumber" }],
    },
    joinTime: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileTableValue(document, "Joined"),
      filters: [(value: string) => value.split("(")[0].trim(), { name: "parseTime", args: ["dd MMM yyyy hh:mm a"] }],
    },
    lastAccessAt: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileTableValue(document, "Last Access"),
      filters: [(value: string) => value.split("(")[0].trim(), { name: "parseTime", args: ["dd MMM yyyy hh:mm a"] }],
    },
    uploads: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileCounterValue(document, ["Uploads", "Total Uploads"]),
      filters: [{ name: "parseNumber" }],
    },
    snatches: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileCounterValue(document, ["Downloads"]),
      filters: [{ name: "parseNumber" }],
    },
    seeding: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileCounterValue(document, ["Seeds", "Seeding"]),
      filters: [{ name: "parseNumber" }],
    },
    leeching: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileCounterValue(document, ["Leeching", "Peers"]),
      filters: [{ name: "parseNumber" }],
    },
    hnrUnsatisfied: {
      selector: ":self",
      elementProcess: (document: Document) => getProfileCounterValue(document, ["Hit & Run"]),
      filters: [{ name: "parseNumber" }],
    },
  },
};

/** 本引擎一定会提供的键；列出来之后消费方读它们不必再写非空断言 */
type TMetadataKeys =
  "version" | "schema" | "type" | "timezoneOffset" | "search" | "list" | "detail" | "userInputSettingMeta";

export const SchemaMetadata: TSchemaMetadata<TMetadataKeys> = {
  version: 0,
  schema: "AvistazNetwork",
  type: "private",
  // tzOffset@refs: https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Indexers/Definitions/Abstract/AvistazTracker.cs#L28C9-L28C122
  timezoneOffset: "-0400",

  search: {
    keywordPath: "params.search",
    requestConfig: {
      url: "/api/v1/jackett/torrents",
      responseType: "json",
      params: { in: 1, limit: 50 }, // 最大50个结果
    },
    advanceKeywordParams: {
      imdb: {
        requestConfigTransformer: ({ requestConfig: config }) => {
          if (config?.params?.search) {
            config.params.imdb = config.params.search;
            delete config.params.search;
          }
          return config!;
        },
      },
      tvdb: {
        requestConfigTransformer: ({ requestConfig: config }) => {
          if (config?.params?.search) {
            config.params.tvdb = config.params.search;
            delete config.params.search;
          }
          return config!;
        },
      },
      tmdb: {
        requestConfigTransformer: ({ requestConfig: config }) => {
          if (config?.params?.search) {
            config.params.tmdb = config.params.search;
            delete config.params.search;
          }
          return config!;
        },
      },
    },
    selectors: {
      rows: { selector: "data" },
      id: { selector: "id" },
      title: { selector: "file_name" },
      subTitle: { text: "" }, // AvzNet不提供subTitle
      cover: { selector: "images.0" },
      url: { selector: "url" },
      link: { selector: "download" },
      category: {
        selector: "category",
        filters: [
          (category: Record<string, string> | undefined) => {
            if (!category) return "";
            const values = Object.values(category);
            return values.length > 0 ? values[0] : "";
          },
        ],
      },
      time: { selector: "created_at", filters: [{ name: "parseTime" }] },
      size: { selector: "file_size" },
      author: { text: "" },
      seeders: { selector: "seed" },
      leechers: { selector: "leech" },
      completed: { selector: "completed" },
      comments: { text: "N/A" },
      // tags 交由 parseTorrentRowForTags 处理
      // AvzNet不提供progress, status
      progress: { text: 0 },
      status: { text: ETorrentStatus.unknown },

      ext_imdb: { selector: "movie_tv.imdb", filters: [{ name: "extImdbId" }] },
    },
  },

  list: [listTorrentPageMetadata, listHistoryPageMetadata],

  detail: {
    urlPattern: ["/torrent/"],
    selectors: {
      id: {
        selector: ":self",
        elementProcess: (t) => {
          const e = t.URL,
            r = e.match(/\/torrent\/(\d+)/);
          return r ? r[1] : e;
        },
      },
      title: { selector: "table.table tr:contains('Title') td:nth-child(2)" },
      link: { selector: "a.btn-primary[href$='.torrent']", attr: "href" },
    },
  },

  /*
    应站点要求，默认构建不提供任何形式的用户信息（userInfo 为 undefined，hasUserInfo 为 false，站点表现为纯搜索）；
    仅在非上游自编译显式开启 `VITE_ENABLE_AVISTAZ_USER_INFO_FETCHING=true` 时挂载 `userInfo`。
    > User information will never be available in any form or API, as we respect the privacy and confidentiality of user information.
    @refs: https://github.com/chenbin3625/PT-Plugin-Plus/issues/996#issuecomment-1057856310
  */
  userInfo: enableAvistazUserInfoFetching ? avzNetUserInfo : undefined,

  userInputSettingMeta: [
    {
      name: "username",
      label: "Username",
      hint: "Fill with your username." + "Please Make Sure your RANK >= Member",
      required: true,
    },
    {
      name: "password",
      label: "Password",
      hint: "Fill with your password" + "Please confirm enable ‘Enable RSS Feed’ in account settings",
      required: true,
    },
    {
      name: "pid",
      label: "PID",
      hint:
        "Find in Profile Site, reset in Account Setting Site if you want to reset." +
        "PID is like your password, you must keep it safe!",
      required: true,
    },
  ],
};

/** AvistaZ 系做种列表翻页的最小请求间隔（毫秒），站点未配置 requestDelay 时兜底 */
const AVISTAZ_MIN_PAGE_INTERVAL = 500;

export default class AvistazNetwork extends PrivateSite {
  /*
    应站点要求，默认不启用用户数据获取。仅供非上游构建显式开启。
    > User information will never be available in any form or API, as we respect the privacy and confidentiality of user information.
    @refs: https://github.com/chenbin3625/PT-Plugin-Plus/issues/996#issuecomment-1057856310
  */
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

    if (!enableAvistazUserInfoFetching) {
      return {
        ...flushUserInfo,
        status: EResultParseStatus.passParse,
        name: this.userConfig.inputSetting?.username,
        levelName: "应站点要求，不启用用户数据获取",
      };
    }

    // 对 AvistazNetwork，如果定义了 process，则按照 AbstractPrivateSite 的方式处理
    if (Array.isArray(this.metadata.userInfo?.process)) {
      return await super.getUserInfoResult(lastUserInfo);
    }

    // E18：lastUserInfo.name 可能是历史遗留的数字（旧 getFieldData 会强转纯数字用户名），必须转字符串
    const userName =
      (lastUserInfo.name !== undefined && lastUserInfo.name !== null ? String(lastUserInfo.name) : "") ||
      this.userConfig.inputSetting?.username;
    if (!userName) {
      flushUserInfo.status = EResultParseStatus.parseError;
      return flushUserInfo;
    }

    // E-6：基础信息（profile 页）是「必须成功」的一步：它的失败必须保留错误、
    // 经 classifySiteError 归类后返回，而不是被 mergeUserInfo 吞掉后
    // 统一误判成「站点没有该数据」的 parseError（且没有可展示的 statusMsg）。
    // M-11：按本次调用局部计数统计 profile 页上 selector 的真实命中，避免并发调用互相污染实例状态。
    const profileFieldHits = { count: 0 };
    try {
      flushUserInfo = { ...flushUserInfo, ...(await this.getBaseInfoFromSite(userName, profileFieldHits)) };
    } catch (error) {
      const { status, statusMsg, retryable } = classifySiteError(error);
      flushUserInfo.status = status;
      flushUserInfo.statusMsg = statusMsg;

      logMessage(
        `[Site] ${this.name} getUserInfoResult failed (status=${EResultParseStatus[status]}, retryable=${retryable})`,
        {
          site: this.metadata.id,
          status,
          retryable,
          error: siteErrorLogData(error),
        },
        retryable ? "warn" : "error",
      );

      return flushUserInfo;
    }
    flushUserInfo.name ||= userName;

    if (flushUserInfo.name) {
      flushUserInfo = await mergeUserInfo(
        flushUserInfo,
        () => this.getExtendInfoFromProfile(flushUserInfo.name as string, profileFieldHits),
        "extendInfo",
      );
    }

    // M-11：按 profile 页上 selector 的真实命中判断，而不是按过滤后的值（"" 解析成 0 也算「有值」）
    const hasProfileInfo = profileFieldHits.count > 0;

    if (hasProfileInfo) {
      flushUserInfo = await mergeUserInfo(
        flushUserInfo,
        () => this.getUserSeedingTorrents(flushUserInfo.name as string),
        "seedingTorrents",
      );
      flushUserInfo = await mergeUserInfo(
        flushUserInfo,
        () => this.getUserBonusPerHour(flushUserInfo.name as string),
        "bonusPerHour",
      );
    }

    if (this.metadata.levelRequirements && flushUserInfo.levelName && typeof flushUserInfo.levelId === "undefined") {
      flushUserInfo.levelId = this.guessUserLevelId(flushUserInfo as IUserInfo);
    }

    flushUserInfo.status =
      flushUserInfo.name && hasProfileInfo ? EResultParseStatus.success : EResultParseStatus.parseError;

    return flushUserInfo;
  }

  protected async getBaseInfoFromSite(
    userName: string = this.userConfig.inputSetting?.username ?? "",
    hitCounter?: { count: number },
  ): Promise<Partial<IUserInfo>> {
    await this.sleepAction(this.metadata.userInfo?.requestDelay);
    const { data: pageDocument } = await this.request<Document>({
      // E18：urlJoin 5.x 只接受字符串
      url: urlJoin("/profile", String(userName)),
      responseType: "document",
    });

    const fields = ["name", "levelName", "uploaded", "downloaded", "ratio", "bonus"] as const;
    if (hitCounter) {
      hitCounter.count += this.countFieldHits(pageDocument, fields);
    }
    return this.getFieldsData(pageDocument, this.metadata.userInfo?.selectors!, [...fields], {
      dropEmptyMisses: true,
    }) as Partial<IUserInfo>;
  }

  private countFieldHits(pageDocument: Document, fields: readonly string[]): number {
    const selectors = this.metadata.userInfo?.selectors ?? {};
    return fields.filter((field) => {
      const query = (selectors as Record<string, IElementQuery | undefined>)[field];
      return !!query && this.hasFieldMatch(pageDocument, query);
    }).length;
  }

  protected async getExtendInfoFromProfile(
    userName: string,
    hitCounter?: { count: number },
  ): Promise<Partial<IUserInfo>> {
    await this.sleepAction(this.metadata.userInfo?.requestDelay);
    const { data: pageDocument } = await this.request<Document>({
      url: urlJoin("/profile", String(userName)),
      responseType: "document",
    });

    const fields = [
      "joinTime",
      "lastAccessAt",
      "uploads",
      "snatches",
      "seeding",
      "leeching",
      "hnrUnsatisfied",
    ] as const;
    if (hitCounter) {
      hitCounter.count += this.countFieldHits(pageDocument, fields);
    }
    return this.getFieldsData(pageDocument, this.metadata.userInfo?.selectors!, [...fields], {
      dropEmptyMisses: true,
    }) as Partial<IUserInfo>;
  }

  protected async getUserSeedingTorrents(userName: string): Promise<Partial<IUserInfo>> {
    await this.sleepAction(this.metadata.userInfo?.requestDelay);

    try {
      const activePageUrl = urlJoin("/profile", String(userName), "active");
      const { data: firstPage } = await this.request<Document>({
        url: activePageUrl,
        responseType: "document",
      });

      let seedingSize = getSeedingSize(firstPage);
      const maxPages = 100; // 硬上限，与原实现一致
      // M-28：5 个 AvistaZ 系定义都没配 requestDelay，旧实现「4 并发 + 节流器拿到 undefined 即空转」
      // 等于零间隔连发最多 100 个请求，有被 WAF/CF 当成刷站的风险。给翻页一个下限间隔并降为 2 并发。
      const concurrency = 2;
      const pageInterval = Math.max(this.metadata.userInfo?.requestDelay ?? 0, AVISTAZ_MIN_PAGE_INTERVAL);
      const pageCount = Math.min(getActivePageCount(firstPage), maxPages);

      if (pageCount > 1) {
        // 保证并发请求之间仍然满足站点 requestDelay 的请求间隔
        const throttle = this.createRequestThrottle(pageInterval);
        const restPages = Array.from({ length: pageCount - 1 }, (_, index) => index + 2);

        const restPageSizes = await mapWithConcurrency(restPages, concurrency, async (page) => {
          await throttle();
          const { data: pageDocument } = await this.request<Document>({
            url: activePageUrl,
            params: { page },
            responseType: "document",
          });
          return getSeedingSize(pageDocument);
        });

        // 按页序累加，保证浮点累加顺序与串行实现一致
        for (const pageSize of restPageSizes) {
          seedingSize += pageSize;
        }
      }

      return seedingSize > 0 ? { seedingSize } : {};
    } catch (error) {
      // 可选页面：失败只丢掉 seedingSize，但保留日志，便于区分「站点没有该数据」与「请求失败」(E-6)
      logMessage(
        `[Site] ${this.name} getUserSeedingTorrents failed`,
        { site: this.metadata.id, error: siteErrorLogData(error) },
        "debug",
      );
      return {};
    }
  }

  protected async getUserBonusPerHour(userName: string): Promise<Partial<IUserInfo>> {
    await this.sleepAction(this.metadata.userInfo?.requestDelay);

    try {
      const { data: bonusPage } = await this.request<Document>({
        url: urlJoin("/profile", String(userName), "bonus"),
        responseType: "document",
      });
      const bonusPerHour = this.getFieldData(bonusPage, this.metadata.userInfo?.selectors?.bonusPerHour!);
      return typeof bonusPerHour === "number" && Number.isFinite(bonusPerHour) && bonusPerHour >= 0
        ? { bonusPerHour }
        : {};
    } catch (error) {
      // 可选页面：失败只丢掉 bonusPerHour，但保留日志，便于区分「站点没有该数据」与「请求失败」(E-6)
      logMessage(
        `[Site] ${this.name} getUserBonusPerHour failed`,
        { site: this.metadata.id, error: siteErrorLogData(error) },
        "debug",
      );
      return {};
    }
  }

  public override async request<T>(
    axiosConfig: AxiosRequestConfig,
    checkLogin: boolean = true,
  ): Promise<AxiosResponse<T>> {
    const isAuthApi = axiosConfig.url === "/api/v1/jackett/auth";
    const isTorrentSearchApi = axiosConfig.url?.startsWith("/api/v1/jackett/torrents");

    if (!isAuthApi && !isTorrentSearchApi) {
      return super.request<T>(axiosConfig, checkLogin);
    }

    // D1-1：这两个 JSON API 分支不能自己维护「无重试 + 原始 AxiosError」的旁路。
    // 复用基类的 prepareRequestConfig（拷贝 + 同源校验）与 performRequestWithRetry
    // （网络错误包装成 NetworkError、429/5xx 退避重试、CF 判定），保证错误分类与其它 schema 一致。
    const config = this.prepareRequestConfig(axiosConfig);

    if (isAuthApi) {
      config.method = "POST";
      config.data = {
        ...config.data,
        username: this.userConfig.inputSetting?.username ?? "",
        password: this.userConfig.inputSetting?.password ?? "",
        pid: this.userConfig.inputSetting?.pid ?? "",
      };
      config.headers = {
        ...(config.headers ?? {}),
        "Content-Type": "application/x-www-form-urlencoded",
      };
    } else {
      config.method = "GET";
    }

    await this.sleepAction(this.metadata.requestDelay ?? 0);

    const withAuthHeader = async (): Promise<AxiosResponse<T>> => {
      if (!isTorrentSearchApi) {
        return await this.performRequestWithRetry<T>(config);
      }
      config.headers = {
        ...(config.headers ?? {}),
        Authorization: `Bearer ${await this.getAuthToken()}`,
      };
      return await this.performRequestWithRetry<T>(config);
    };

    let req = await withAuthHeader();

    // Jackett API auth is token based; do not reuse webpage login assertions here.
    // 401/403 表示 token 失效：清缓存、重新授权后再试一次。
    if (isTorrentSearchApi && [401, 403].includes(req.status)) {
      await this.storeRuntimeSettings("authToken", "");
      await this.storeRuntimeSettings("authExpiry", 0);
      req = await withAuthHeader();
    }

    if (req.status >= 400) {
      if (isTorrentSearchApi && [400, 404, 422].includes(req.status)) {
        throw new NoTorrentsError();
      }

      if (req.status === 401 || req.status === 403) {
        const failMessage = isAuthFailResp(req.data) ? req.data.message.trim() : "";
        throw new NeedLoginError(failMessage || `AvistaZ authorization failed (${req.status})`);
      }

      // 用 ServerError（可重试）而不是裸 Error，避免被 classifySiteError 归成 parseError
      throw new ServerError(`Network Error: ${req.status} ${req.statusText || ""}`.trim());
    }

    return req;
  }

  // 使用 retrieveRuntimeSettings 作为中间存储，存储 `token` 以及 `expiry` 降低授权频率
  public async getAuthToken(_lastUserInfo: Partial<IUserInfo> = {}): Promise<string> {
    const currentTime = Math.floor(Date.now() / 1000); // 当前时间戳，单位为秒

    // 1. 判断 runtimeSettings 获取存储的 token 和 expiry
    const storedAuthToken = await this.retrieveRuntimeSettings<string>("authToken");
    const storedAuthExpiry = await this.retrieveRuntimeSettings<number>("authExpiry");

    if (
      typeof storedAuthToken === "string" &&
      storedAuthToken.trim().length > 0 &&
      typeof storedAuthExpiry === "number" &&
      Number.isFinite(storedAuthExpiry) &&
      storedAuthExpiry > currentTime
    ) {
      return storedAuthToken.trim();
    }

    // 2. 如果过期或不存在，发起新的授权请求
    const { username, password, pid } = this.userConfig.inputSetting ?? {};
    if (!username || !password || !pid) {
      // 缺少必填凭据要明确报 noUserInput（而不是发一个空账号请求后得到含糊的失败）
      throw new NoUserInputError("AvistaZ username/password/pid");
    }

    try {
      const { data: apiAuth } = await this.request<AvzNetAuthResp>({
        url: "/api/v1/jackett/auth",
        responseType: "json",
      });

      // 使用类型守卫判断响应类型
      if (isAuthSuccessResp(apiAuth)) {
        // 3. 计算新的过期时间并存储
        const newAuthExpiry = currentTime + apiAuth.expiry; // expiry 已经是 number 类型，直接相加
        const authToken = apiAuth.token.trim();
        await this.storeRuntimeSettings("authToken", authToken);
        await this.storeRuntimeSettings("authExpiry", newAuthExpiry);

        return authToken;
      } else if (isAuthFailResp(apiAuth)) {
        // 检查 message 属性是否存在且为字符串
        const message = apiAuth.message.trim() || "Authorization failed";
        throw new NeedLoginError(`AvistaZ authorization failed: ${message}`);
      } else {
        throw new Error("AvistaZ authorization failed: Unexpected response format or missing required properties.");
      }
    } catch (error) {
      // D1-1：授权请求本身遇到网络/5xx（已由基类包装为 NetworkError/ServerError）或认证失败（NeedLoginError）时
      // 必须保留原始分类，否则会被重新包装成普通 Error → 上层归成不可重试的 parseError。
      if (isNetworkLikeError(error) || error instanceof NoUserInputError || error instanceof NeedLoginError) {
        throw error;
      }
      throw new Error(`Error during authorization request: ${(error as Error).message}`);
    }
  }

  protected override parseTorrentRowForTags(
    torrent: Partial<ITorrent>,
    row: IAvzNetRawTorrent,
    _searchConfig: ISearchInput,
  ): Partial<ITorrent> {
    const tags: ITorrentTag[] = [];

    const { upload_multiply, download_multiply } = row as { upload_multiply?: number; download_multiply?: number };
    if (upload_multiply === 2) {
      tags.push({ name: `${upload_multiply}xUp`, color: "lime" });
    }
    switch (download_multiply) {
      case 0:
        tags.push({ name: "Free", color: "blue" });
        break;
      case 0.5:
        tags.push({ name: "50%", color: "deep-orange-darken-1" });
        break;
    }

    torrent.tags = tags;
    return torrent;
  }
}
