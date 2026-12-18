/**
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/gainbound.net/config.json
 */
import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "gainbound",
  name: "丐帮",
  description: "降龙掌青竹杖 美酒佳肴来作伴",
  tags: ["高清", "电影", "纪录片"],

  type: "private",
  schema: "NexusPHP",

  urls: ["https://gainbound.net/"],

  // refs: https://github.com/chenbin3625/PT-Plugin-Plus/commit/43a47b75a1a24523e9788a7ffca83a5407dfa5d6
  isDead: true,

  // E2b-04：死站不再保留生效的等级表（避免静态工具把死站当成有判级能力的活跃站），
  // 历史等级表仅留档在注释中（与 cnscg/concen 的做法一致）。
};
