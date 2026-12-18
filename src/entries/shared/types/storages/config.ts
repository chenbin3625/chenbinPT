import type { TSiteID } from "@ptd/site";
import type { IFetchSocialSiteInformationConfig, TSupportSocialSite } from "@ptd/social";

import type { TLangCode } from "@/options/plugins/i18n.ts";
import type { ITimelineUserInfoField } from "@/options/views/Overview/MyData/UserDataTimeline/utils.ts";

import type { TLocalDownloadMethod } from "../common/download.ts";
import type { IUpdateCheckConfig } from "../../updateCheck.ts";

export const supportTheme = ["auto", "light", "dark"] as const;
export type supportThemeType = (typeof supportTheme)[number];

export type TAlertWebhookType = "none" | "generic" | "telegram" | "bark";
export interface IAlertWebhookConfig {
  type: TAlertWebhookType;
  url: string;
  secret?: string;
  chatId?: string;
}

export interface IAlertConfig {
  enabled: boolean;
  notifyUnreadMessage: boolean;
  notifyHnRWarning: boolean;
  notifyNeedLogin: boolean;
  notifyLowRatio: boolean;
  lowRatioThreshold: number;
  notifyLevelUp: boolean;
  notifyInactivity: boolean;
  inactivityWarningDays: number;
  defaultSiteMaxInactiveDays: number;
  webhook: IAlertWebhookConfig;
}

type UiTableBehaviorKey = "SetSite" | "SearchEntity" | "MyData" | "DownloadHistory" | "MyClient" | string;
interface UiTableBehaviorItem<T = string> {
  itemsPerPage?: number;
  columns?: T[];
  sortBy?: { key: T; order: "asc" | "desc" }[];
}

export interface IConfigPiniaStorageSchema {
  lang: TLangCode;
  theme: supportThemeType;
  isNavBarOpen: boolean;
  // 窗口大小变化（display 断点变化）时，是否自动展开/收起 Navigation 侧边栏
  autoToggleNavBarOnDisplayChange: boolean;

  ignoreWrongPixelRatio: boolean; // 是否忽略页面缩放（devicePixelRatio）异常提示
  enableToolbarPopup: boolean; // 点击浏览器扩展图标时是否打开迷你概览弹窗（默认关闭，保持直接打开选项页）

  saveTableBehavior: boolean;
  enableTableMultiSort: boolean; // 是否启用表格多列排序
  tableActionColumnPosition: "start" | "end"; // 表格中 key 为 action 的操作列的位置（行首 / 行尾）
  tableActionColumnFixed: boolean; // 表格横向滚动时是否固定 key 为 action 的操作列

  // 用于存储数据表格的展示
  tableBehavior: Record<UiTableBehaviorKey, UiTableBehaviorItem>;

  // 用 timeline 和 statistic 等展示的用户名，如果为 "" 则由使用最多的站点决定（使用 configStore.getUserNames.perfName 获取）
  userName: string;

  contextMenus: {
    enabled: boolean; // 是否启用右键菜单
    allowSelectionTextSearch: boolean; // 是否启用选择内容时搜索
    allowSocialLinkSearch: boolean; // 是否启用社交链接（ douban, imdb ）搜索
    allowLinkDownloadPush: boolean; // 是否允许链接推送
  };

  contentScript: {
    enabled: boolean; // 是否启用 contentScript
    enabledAtSocialSite: boolean; // 是否允许在社交站点  contentScript 中使用
    disabledSocialSites: TSupportSocialSite[];
    allowExceptionSites: boolean; // 是否允许在 contentScript 中排除站点（即站点不显示侧边栏）

    position: { x: number; y: number }; // 图标位置（运行时配置，用户不可以直接编辑）

    applyTheme: boolean; // 是否响应主题样式
    defaultOpenSpeedDial: boolean; // 是否默认打开按钮
    stackedButtons: boolean; // 是否使用堆叠按钮
    fadeEnterStyle: boolean; // 是否启用淡入效果（即默认半透明，当鼠标移入时不透明）

    doubleConfirmAction: boolean; // 进行批量操作时，是否需要二步确认（避免误操作）
    dragLinkOnSpeedDial: boolean; // 是否允许拖拽链接到 SpeedDial 上

    socialSiteSearchBy: "id" | "title" | "imdb" | "chosen"; // 社交站点搜索方式，id: 使用 id 进行搜索，title: 使用主标题进行搜索，IMDb: 使用 IMDb 编号进行搜索，chosen: 使用用户选择的方式进行搜索
    showSocialMediaServerBadge: boolean; // 社交站点页面（豆瓣/IMDb/Bangumi等）自动检测并展示媒体库命中徽章
    showSiteTorrentStatusBadge: boolean; // PT 站点页面展示「已收藏 / 已下载 / 做种中」轻量状态标签
  };

  // 对 MyData 页面数据表格展示的额外控制项
  myDataTableControl: {
    // 是否展示站点名称
    showSiteName: boolean;
    // 是否展示未读信息情况
    showUnreadMessage: boolean;
    // 是否展示用户名，如果不展示，则显示为 ******
    showUserName: boolean;
    // 是否使用站点定义中的 levelRequirements 中的名称来统一显示等级名称，如果不使用，则直接显示为 getUserInfo 获取到的信息
    normalizeLevelName: boolean;
    // 是否限制等级列的最大宽度，防止等级要求过长导致表格布局混乱
    limitLevelNameTdWidth: boolean;
    // 是否展示升级情况及站点等级情况
    showLevelRequirement: boolean;

    /**
     * 是否只展示站点等级定义中 UserGroup = ‘user’ 字段的等级要求
     * 如果为 false，则展示所有等级要求
     * 注意，如果该用户判断出来的 UserGroup = ‘vip’ or 'manager'， 这个选项会被静默忽略掉（即显示全部）
     *
     * 默认值： true
     */
    onlyShowUserLevelRequirement: boolean;

    // 在表格中展示升级情况的方式
    showNextLevelInTable: boolean;
    // 在站点登记信息中展示升级情况的方式（需要先设置 showLevelRequirement 为 true）
    showNextLevelInDialog: boolean;

    // 是否展示HnR
    showHnR: boolean;
    // 是否展示保种积分
    showSeedingBonus: boolean;

    // Deprecated 加入时间显示为周数，使用 joinTimeFormat
    // joinTimeWeekOnly: boolean;

    /**
     * 如何展示加入时间
     *
     * alive: 使用 time_alive(过去时间) 来展示
     * added: 使用 time_added(发生时间) 来展示（ yyyy-MM-dd ）
     * aliveWeek: 使用 time_alive(过去时间) 来展示，按计算出来的周数来展示
     */
    joinTimeFormat: "alive" | "added" | "aliveWeek";

    // 是否使用 time_alive(过去时间) 来展示，如果不使用，则使用 time_added(发生时间) 来展示，默认不使用
    updateAtFormatAsAlive: boolean;
    // 是否将 interval 显示为日期格式而不是持续时间格式
    showIntervalAsDate: boolean;
    // 是否简化数字显示（将大数字转换为带单位的简化形式）
    simplifyBonusNumbers: boolean;

    // 是否展示距离下一等级积分的时间（小时）
    showBonusNeededInterval: boolean;
    // 是否在主表与汇总卡片中展示相较前一日的增量（Δ）
    showDailyDelta: boolean;
    // 是否在主表中展示站点保号/不活跃倒计时提示
    showInactivityWarning: boolean;
  };

  userDataTimelineControl: {
    title: string; // 时间线标题
    showTop: boolean;
    showTimeline: boolean;
    showField: Record<ITimelineUserInfoField["name"] | "ratio", boolean>; // 需要展示的数据，注意 ratio, siteCount, totalYear 不作为设置项
    showPerSiteField: Record<"siteName" | "name" | "level" | "uid", boolean>; // 需要展示的站点数据
    backgroundColor: string; // 背景颜色
    userNameColor: string; // 用户名颜色
    textColor: string; // 其他文本颜色
    dateFormat: "time_added" /*     yyyy-MM-dd */ | "time_alive" /* 过去时间 xxx ago */;
    faviconBlue: number;
    selectedSites: TSiteID[]; // 需要展示的站点
  };

  userStatisticControl: {
    showChart: Record<
      | "totalSiteBase"
      | "totalSiteSeeding"
      | `perSiteK${"uploaded" | "downloaded" | "seeding" | "seedingSize" | "bonus" | "seedingBonus"}${"" | "Incr"}`,
      boolean
    >;
    dateRange: number | "custom" | "all";
    hidePerSitePrecentThreshold: number; // 0-100，百分比，隐藏掉低于该百分比的站点（不会隐藏当前指向的站点）
    selectedSites: TSiteID[]; // 需要展示的站点
  };

  /**
   * 注意：
   * showTorrentTag, showTorrentSubtitle, showSocialInformation, socialInformationSearchTargetBlank
   * 这四个选项同时影响下载历史中的展示
   */
  searchEntifyControl: {
    // 是否展示站点名称
    showSiteName: boolean;
    // 是否展示种子的Tags信息
    showTorrentTag: boolean;
    // 优惠信息的展示形式：tags 仅标签（默认，与原行为一致）、factor 仅数值（隐藏优惠标签，改用「优惠」列与高级筛选）、
    // both 标签 + 数值、none 完全不显示优惠信息（含「计费体积」）。语义见 packages/site/utils/promotion.ts
    promotionDisplay: "tags" | "factor" | "both" | "none";
    // 是否展示种子的副标题信息
    showTorrentSubtitle: boolean;
    // 是否展示种子自带的封面图片（需要该种子提供 cover 信息）
    showTorrentCover: boolean;
    // 种子标题超长时的显示方式：end 末端省略（默认）、middle 中间省略、scroll 滚动
    titleDisplayMode: "end" | "middle" | "scroll";
    // 是否展示种子额外的媒体评分信息（需要该种子提供 ext_{imdb, douban} 信息）
    showSocialInformation: boolean;
    // 对种子额外的媒体评分信息中 “搜索” 是另开窗口还是当前窗口 （需要 showSocialInformation 为 true 才有实际效果）
    socialInformationSearchOnNewTab: boolean;
    // 是否使用 time_alive(过去时间) 来展示，如果不使用，则使用 time_added(发生时间) 来展示，默认不使用
    uploadAtFormatAsAlive: boolean;
    // 是否限制种子标题列的最大宽度，防止过长导致表格布局混乱
    limitTorrentTitleTdWidth: boolean;
    // 按种子大小排序时，是否用色条标记出相同大小的种子（ #1411 ）
    highlightSameSizeTorrent: boolean;
    // 种子标签数量超过多少个时使用分组显示（0表示不限制）
    maxTagCountBeforeGroup: number;
    // 默认隐藏的标签名称列表
    hiddenTagNames: string[];
    // 是否允许点击搜索结果里的种子标签，一键按该标签筛选（仅搜索结果页生效，关闭后标签恢复纯展示）
    tagClickToFilter: boolean;
  };

  userInfo: {
    // 更新用户信息时的最大并发数
    queueConcurrency: number;
    // 自动刷新用户信息
    autoReflush: {
      enabled: boolean; // 是否开启自动刷新
      afterTime: string; // '00:00'，每天的指定时间点之后才允许刷新（使用本地时区）
      interval: number; // 自动刷新间隔（ 1-12 小时 ）
      retry: {
        max: number; // 最大重试次数
        interval: number; // 每次重试的间隔（ 1-5 分钟 ）
      };
    };
    alwaysPickLastUserInfo: boolean; // 在获取用户信息时，带入最新一次的 userInfo 作为初始值
    // 是否在概览中展示已被标记为死亡 （isDead） 的站点
    showDeadSiteInOverview: boolean;
    // 是否在概览中展示已被标记为离线 （isOffline） 或不允许查询用户信息 （ allowQueryUserInfo === false ） 的站点
    showPassedSiteInOverview: boolean;
  };

  download: {
    // 是否保存下载记录
    saveDownloadHistory: boolean;

    allowDownloaderFilterForSite: boolean; // 是否启用站点过滤器，启用后可在下载器设置中配置每个下载器可使用的站点

    // 当使用本地方法下载时，如何下载种子
    localDownloadMethod: TLocalDownloadMethod;
    // 当使用本地方法下载时，是否忽略站点的下载间隔设置；
    ignoreSiteDownloadIntervalWhenLocalDownload: boolean;

    // 在我的下载器页面，进入时即刷新下载器
    initDownloaderTorrentOnEnter: boolean;

    // 是否保存上一次使用的下载器
    saveLastDownloader: boolean;
    // 是否允许直接将链接（而不是种子文件）发送到客户端
    allowDirectSendToClient: boolean;
    // 是否使用快速发送到客户端功能（展平 下载器和下载目录 ）
    useQuickSendToClient: boolean;
    // 推送到默认下载器时是否自动应用智能推送路由规则
    enableRoutingRulesOnDefaultSend: boolean;
  };

  searchEntity: {
    // 搜索时的最大并发数
    queueConcurrency: number;

    // 是否允许单站点搜索
    allowSingleSiteSearch: boolean;
    // 是否将 tt\d{7,8} 的搜索词视为 IMDb 搜索
    treatTTQueryAsImdbSearch: boolean;

    // 是否保存上一次使用的筛选词
    saveLastFilter: boolean;
    // 当搜索词为 imdb 时，且站点搜索结果返回 imdbId 时，滤去 imdb 不匹配的结果
    forceImdbIdMatchFilter: boolean;

    autoDetectOfficialGroupFromTitle: boolean;

    // 是否在搜索框中展示热门推荐按钮
    showHotRecommendations: boolean;
    // 搜索结果页自动联动已启用的媒体服务器查重（Emby/Jellyfin/Plex/fnOS）
    enableMediaServerCrossCheck: boolean;
    // 搜索结果页自动联动已启用的下载器查重（检测做种中/下载中）
    enableDownloaderCrossCheck: boolean;

    // 外部（网页侧边栏、右键菜单、omnibox）触发搜索时，是否复用已打开的搜索结果标签页，而不是每次新开一个
    reuseSearchTab: boolean;
  };

  // 配置同样在 searchEntity 页面（偷懒下）
  mediaServerEntity: {
    // 搜索时的最大并发数
    queueConcurrency: number;
    // 单次搜索的最大数量
    searchLimit: number;
    // 是否在 onMount 时自动搜索
    autoSearchWhenMount: boolean;
    // 是否在搜索结果中自动加载更多
    autoSearchMoreWhenScroll: boolean;
  };

  backup: {
    // 用于备份文件加密、解密的密钥
    encryptionKey: string;
  };

  socialSiteInformation: IFetchSocialSiteInformationConfig;

  autoExtendCookies: {
    enabled: boolean; // 功能开关，默认 false
    triggerThreshold: number; // 触发阈值（周），默认 2
    extensionDuration: number; // 延长时长（月），默认 3
  };

  alerts: IAlertConfig;

  updateCheck: IUpdateCheckConfig;
}
