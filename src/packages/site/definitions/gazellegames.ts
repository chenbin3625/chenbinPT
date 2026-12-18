/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Indexers/Definitions/GazelleGamesAPI.cs
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/gazellegames.net/config.json
 */
import {
  NoUserInputError,
  type ISiteMetadata,
  type ISearchInput,
  type ITorrent,
  type IUserInfo,
  type ISearchEntryRequestConfig,
  type ISearchResult,
} from "../types.ts";
import { AxiosRequestConfig, AxiosResponse } from "axios";
import {
  parseValidTimeString,
  parseValidTimeStringInZone,
  extractContent,
  buildCategoryOptionsFromList,
  buildCategoryOptionsFromDict,
} from "../utils.ts";
import urlJoin from "url-join";
import GazelleJSONAPI from "../schemas/GazelleJSONAPI.ts";
import { SchemaMetadata, jsonResponse, infoJsonResponse, userJsonResponse } from "../schemas/GazelleJSONAPI.ts";

interface groupResult {
  Artists?:
    | {
        id: number;
        name: string;
      }[]
    | null;
  Year: string;
  Torrents?: Record<string, groupTorrent>;
}

interface groupTorrent {
  ID: string;
  GroupID: string;
  CategoryID: string;
  Language: string;
  Format: string;
  Encoding: string;
  Region: string;
  Remastered: string;
  RemasterYear: string;
  RemasterTitle: string;
  Scene: string;
  ReleaseTitle: string;
  GameDOXType: string;
  Size: string;
  Time: string;
  TorrentType: string;
  Miscellaneous: string;
  FreeTorrent: string;
  IsSnatched: boolean;
  Seeders: number;
  Leechers: number;
  Snatched: number;
}

interface torrentSearchResponse extends jsonResponse {
  response: Record<string, groupResult>;
}

interface ggnUserJsonResponse extends userJsonResponse {
  response: userJsonResponse["response"] & {
    stats: userJsonResponse["response"]["stats"] & {
      gold: number | null;
    };
    community: userJsonResponse["response"]["community"] & {
      hourlyGold: number | null;
      seedSize: number | null;
    };
    achievements: {
      totalPoints: number | null;
    };
  };
}

const categoryMap: Record<number, string> = {
  1: "Games",
  2: "Applications",
  3: "E-Books",
  4: "OST",
};

export const siteMetadata: ISiteMetadata = {
  ...SchemaMetadata,
  version: 1,
  id: "gazellegames",
  name: "GazelleGames",
  aka: ["GGn"],
  description: "GazelleGames is a Private gaming tracker",
  tags: ["游戏"],
  timezoneOffset: "+0000",

  type: "private",
  schema: "GazelleJSONAPI",

  urls: ["uggcf://tnmryyrtnzrf.arg/"],

  category: [
    {
      name: "使用组名搜索",
      key: "use_groupname",
      notes: "可以获得更精确的搜索结果",
      options: [
        { name: "不使用", value: 0 },
        { name: "使用", value: 1 },
      ],
    },
    {
      name: "类别",
      key: "filter_cat",
      options: buildCategoryOptionsFromDict(categoryMap),
      cross: { mode: "appendQuote" },
    },
    {
      name: "评级",
      key: "rating",
      options: buildCategoryOptionsFromList(["3+", "7+", "12+", "16+", "18+", "N/A"]),
    },
    {
      name: "促销方案",
      key: "freetorrent",
      options: [
        { name: "Free", value: 1 },
        { name: "Neutral", value: 2 },
        { name: "Either", value: 3 },
        { name: "Normal", value: 4 },
      ],
    },
  ],

  search: {
    keywordPath: "params.searchstr",
    requestConfig: {
      url: "/api.php",
      responseType: "json",
      params: {
        request: "search",
        search_type: "torrents",
        order_by: "time",
        order_way: "desc",
      },
    },
    advanceKeywordParams: {
      imdb: false,
    },
    requestConfigTransformer: ({ requestConfig }) => {
      if (requestConfig?.params.searchstr) {
        // remove . as not used in titles
        requestConfig.params.searchstr = requestConfig.params.searchstr.replace(/\./g, " ");
      }
      return requestConfig!;
    },
  },

  userInfo: {
    ...SchemaMetadata.userInfo,
    selectors: {
      ...SchemaMetadata.userInfo.selectors!,
      bonus: { selector: "response.stats.gold" },
      bonusPerHour: { selector: "response.community.hourlyGold" },
      seedingSize: { selector: "response.community.seedSize" },
      // 并不是做种积分，只是用于表示升级所需积分
      seedingBonus: { selector: "response.achievements.totalPoints" },
    },
  },

  levelRequirements: [
    {
      id: 1,
      name: "Amateur",
    },
    {
      id: 2,
      name: "Gamer",
      seedingBonus: 600,
      privilege: "Can send invites",
    },
    {
      id: 3,
      name: "Pro Gamer",
      seedingBonus: 1200,
      isKept: true,
      privilege: "Access to the Pro Gamers forum and Invites forum; Immunity from inactivity pruning",
    },
    {
      id: 4,
      name: "Elite Gamer",
      seedingBonus: 2100,
      isKept: true,
      privilege: "Edit any torrent; Immunity from Hit 'n' Runs",
    },
    {
      id: 5,
      name: "Legendary Gamer",
      seedingBonus: 3000,
      isKept: true,
      privilege: "Access to the Legendary Gamer Invites forum",
    },
    {
      id: 6,
      name: "Master Gamer",
      seedingBonus: 4200,
      isKept: true,
    },
    {
      id: 7,
      name: "Gaming God",
      seedingBonus: 6000,
      isKept: true,
      privilege: "Can send unlimited Invites",
    },
  ],

  userInputSettingMeta: [
    {
      name: "token",
      label: "Token",
      hint: "请在用户设置中生成 API key，指定权限 User 和 Torrents",
      required: true,
    },
  ],
};

export default class GazelleGames extends GazelleJSONAPI {
  public override async getSearchResult(
    keywords?: string,
    searchEntry: ISearchEntryRequestConfig = {},
  ): Promise<ISearchResult> {
    const params = searchEntry?.requestConfig?.params;

    if (params && "use_groupname" in params) {
      if (params.use_groupname) {
        searchEntry.keywordPath = "params.groupname";
      }
      delete params.use_groupname;
    }

    return super.getSearchResult(keywords, searchEntry);
  }

  public override async request<T>(
    axiosConfig: AxiosRequestConfig,
    checkLogin: boolean = true,
  ): Promise<AxiosResponse<T>> {
    const targetUrl = this.resolveRequestTarget(axiosConfig);
    if (!targetUrl || !this.isTrustedSiteUrl(targetUrl)) {
      throw new Error(`Rejected request URL outside site host allowlist for ${this.metadata.id}`);
    }

    const config: AxiosRequestConfig = { ...axiosConfig };
    let isApiRequest = false;
    try {
      const pathname = new URL(targetUrl).pathname;
      isApiRequest = pathname === "/api.php" || pathname.endsWith("/api.php");
    } catch {
      isApiRequest = false;
    }

    // 仅对 /api.php 注入 X-API-Key 与 JSON responseType，保留父类对 HTML 页面的 document 请求
    if (isApiRequest) {
      const token = this.userConfig.inputSetting?.token?.trim();
      if (!token) {
        // M-7：未填写 API Key 时直接拦截（与 huno / beyondhd 一致），而不是带空 key 请求后被判成「0 结果」
        throw new NoUserInputError("Token");
      }

      config.responseType = "json";
      config.headers = {
        ...(config.headers ?? {}),
        "X-API-Key": token,
      };
    }

    return super.request<T>(config, checkLogin);
  }

  protected override async requestApi<T extends jsonResponse>(
    action: string,
    params: { [key: string]: any },
  ): Promise<AxiosResponse<T>> {
    return await this.request<T>({
      url: "/api.php",
      responseType: "json",
      params: { request: action, ...params },
    });
  }

  protected override async requestApiInfo(): Promise<infoJsonResponse> {
    const { data: apiInfo } = await this.requestApi<infoJsonResponse>("quick_user", {});
    return apiInfo;
  }

  private transformGGnTorrents(authkey: string, passkey: string, rows: groupResult[]): ITorrent[] {
    const results: ITorrent[] = [];
    for (const group of rows) {
      if (!group.Torrents) continue;
      for (const torrent of Object.values(group.Torrents)) {
        const tags: { name: string; color: string }[] = [];

        switch (torrent.FreeTorrent) {
          case "1": {
            tags.push({ name: "Free", color: "blue" });
            break;
          }
          case "2": {
            tags.push({ name: "Neutral", color: "cyan" });
            break;
          }
        }

        const torrentProps: string[] = [];
        const relYear =
          torrent.Miscellaneous === "GameDOX"
            ? ""
            : (torrent.RemasterYear !== "0" && torrent.RemasterYear) ||
              (group.Year !== "0" && group.Year) ||
              (torrent.Remastered === "1" && "Unknown Release(s)") ||
              "";

        const torEdition = torrent.Miscellaneous === "GameDOX" ? torrent.GameDOXType : torrent.RemasterTitle;

        [
          relYear,
          torEdition,
          torrent.Language,
          torrent.Region,
          torrent.Format,
          torrent.Encoding,
          torrent.Miscellaneous,
        ].forEach((prop) => {
          if (prop) torrentProps.push(prop);
        });

        if (parseInt(torrent.Scene)) {
          torrentProps.push("Scene");
        }

        // GGn 每一个平台对应一个 Artist，每一个种子一般只有一个平台
        const platform = Array.isArray(group.Artists) && group.Artists.length > 0 ? (group.Artists[0]?.name ?? "") : "";

        results.push({
          site: this.metadata.id, // 补全种子的 site 属性
          id: parseInt(torrent.ID),
          title: extractContent(torrent.ReleaseTitle),
          subTitle: torrentProps.join(" / "),
          seeders: torrent.Seeders,
          leechers: torrent.Leechers,
          completed: torrent.Snatched,
          category: platform ? platform : categoryMap[parseInt(torrent.CategoryID)],
          size: parseInt(torrent.Size),
          // SITECORE-1：JSON API 的 Time 是站点墙上时间，按 metadata.timezoneOffset 解析；
          // 未声明时区时退回宿主时区解析，避免把时间戳变成 0
          time: (this.metadata.timezoneOffset
            ? parseValidTimeStringInZone(torrent.Time, [], this.metadata.timezoneOffset)
            : parseValidTimeString(torrent.Time)) as number,
          url: urlJoin(this.url, `torrents.php?id=${torrent.GroupID}&torrentid=${torrent.ID}`),
          link: urlJoin(
            this.url,
            `torrents.php?action=download&id=${torrent.ID}&authkey=${authkey}&torrent_pass=${passkey}`,
          ),
          tags,
        });
      }
    }
    return results;
  }

  public override async transformSearchPage(
    doc: torrentSearchResponse,
    _searchConfig: ISearchInput,
  ): Promise<ITorrent[]> {
    // M-7：与父类 GazelleJSONAPI 的 E-3 守卫一致 —— API Key 失效 / 限流 / 账号停用时 GGn 返回
    // HTTP 200 + status: "failure"，静默当成「成功 + 0 结果」会把站点给出的原因丢掉。
    const okDoc = this.assertApiSuccess(doc, "search");
    const { authkey, passkey } = await this.getAuthKey();
    return this.transformGGnTorrents(authkey, passkey, Object.values(okDoc.response ?? {}));
  }

  protected override async getUserExtendInfo(userId: number): Promise<Partial<IUserInfo>> {
    await this.sleepAction(this.metadata.userInfo?.requestDelay);

    const { data } = await this.requestApi<ggnUserJsonResponse>("user", {
      id: userId,
    });
    const apiUser = this.assertApiSuccess(data, "user");

    const fields = [
      "joinTime",
      "seeding",
      "uploads",
      "invited",
      "bonus",
      "bonusPerHour",
      "seedingSize",
      "seedingBonus",
      "lastAccessAt",
    ] as (keyof IUserInfo)[];

    // H-6 家族：本方法整段覆写且不调 super，会绕过父类在两个调用点补上的零命中守卫。
    // 这里照抄父类的判据（参数顺序 apiUser, fields）——API 返回 `{status:"success"}` 但没有 response
    // （服务端软错误 / 改版）时，全空字段会被当成成功写回并覆盖当日历史与 metadata.lastUserInfo。
    this.assertUserInfoFieldsMatched(apiUser, fields);

    return this.getFieldsData(apiUser, this.metadata.userInfo!.selectors!, fields) as Partial<IUserInfo>;
  }
}
