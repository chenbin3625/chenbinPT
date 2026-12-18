/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Definitions/azusa.yml
 * @JackettIssue https://github.com/Jackett/Jackett/issues/14478
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/azusa.wiki/config.json
 * @PDSDefinitions https://github.com/mantou568/pre-dessert-sites/blob/main/site_config/sites/azusa.json
 */
import { type ISiteMetadata } from "../types";
import { CategoryInclbookmarked, CategoryIncldead, CategorySpstate, SchemaMetadata } from "../schemas/NexusPHP.ts";

export const siteMetadata: ISiteMetadata = {
  ...SchemaMetadata,

  version: 1,
  id: "azusa",
  name: "梓喵",
  aka: ["Azusa"],
  description: [
    "主打二次元（非视频类）相关内容，包括漫画、轻小说、GalGame、同人、CG以及二次元音乐",
    "2025.7.12应站点公告要求取消用户信息获取",
  ],
  tags: ["漫画", "轻小说", "Galgame", "画集"],

  collaborator: ["zhuweitung"],

  type: "private",
  schema: "NexusPHP",

  urls: ["uggcf://nmhfn.jvxv/"],

  category: [
    {
      name: "类型",
      key: "cat",
      options: [
        { name: "游戏", value: 404 },
        { name: "漫画", value: 402 },
        { name: "轻小说", value: 403 },
        { name: "CG", value: 407 },
        { name: "音乐", value: 409 },
      ],
      cross: { mode: "append" },
    },
    {
      name: "地区",
      key: "source",
      options: [
        { name: "欧美", value: 1 },
        { name: "韩国", value: 2 },
        { name: "大陆", value: 3 },
        { name: "香港", value: 4 },
        { name: "台湾", value: 5 },
        { name: "日本", value: 6 },
        { name: "其他", value: 7 },
      ],
      cross: { mode: "append" },
    },
    {
      name: "来源",
      key: "medium",
      options: [
        { name: "东立电子", value: 16 },
        { name: "BW", value: 17 },
        { name: "TX", value: 18 },
        { name: "bili境外", value: 19 },
        { name: "bili", value: 20 },
        { name: "扫图", value: 21 },
        { name: "汉化", value: 22 },
        { name: "kobo", value: 23 },
        { name: "pubu", value: 24 },
        { name: "steam", value: 26 },
      ],
      cross: { mode: "append" },
    },
    {
      name: "分类",
      key: "codec",
      options: [
        { name: "杂志", value: 1 },
        { name: "耽美", value: 2 },
        { name: "百合", value: 3 },
        { name: "少女", value: 4 },
        { name: "少年", value: 5 },
        { name: "青年", value: 6 },
      ],
      cross: { mode: "append" },
    },
    {
      name: "状态",
      key: "standard",
      options: [
        { name: "未完", value: 3 },
        { name: "完结", value: 4 },
      ],
      cross: { mode: "append" },
    },
    CategoryIncldead,
    CategorySpstate,
    CategoryInclbookmarked,
  ],

  search: {
    ...SchemaMetadata.search,
    selectors: {
      ...SchemaMetadata.search.selectors!,
      seeders: { selector: "a[href*='seeders']" },
      leechers: { selector: "a[href*='leechers']" },
      completed: { selector: "a[href*='viewsnatches']" },
      comments: { selector: "a[href*='comments']" },
      tags: [
        ...SchemaMetadata.search.selectors!.tags!,
        { name: "条漫", selector: "span:contains('条漫')", color: "#1892EC" },
        { name: "自购", selector: "span:contains('自购')", color: "#9400D3" },
        { name: "电子版", selector: "span:contains('电子版')", color: "#732E67" },
        { name: "官方中字", selector: "span:contains('官方中字')", color: "#22DDE3" },
        { name: "画集", selector: "span:contains('画集')", color: "#16EA19" },
        { name: "生肉", selector: "span:contains('生肉')", color: "#051535" },
        { name: "禁转", selector: "span:contains('禁转')", color: "#ff0000" },
        { name: "VOCALOID", selector: "span:contains('VOCALOID')", color: "#09E8F0" },
        { name: "全存档", selector: "span:contains('全存档')", color: "#0000ff" },
        { name: "日常", selector: "span:contains('日常')", color: "#46d5ff" },
        { name: "杂志", selector: "span:contains('杂志')", color: "#ECEC18" },
        { name: "应求", selector: "span:contains('应求')", color: "#E716EA" },
        { name: "校园", selector: "span:contains('校园')", color: "#38b03f" },
      ],
    },
  },

  /*
    应站点要求，取消用户数据获取
    @refs: https://t.me/c/1276598895/137893
  */
  userInfo: undefined,
};
