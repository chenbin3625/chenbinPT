/**
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/uhdbits.org/config.json
 */
import type { ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "uhdbits",
  name: "UHDBits",
  aka: ["UHD"],
  tags: ["影视"],
  timezoneOffset: "+0000",
  collaborator: ["bimzcy", "enigamz", "haowenwu"],

  type: "private",
  schema: "GazelleJSONAPI",

  urls: ["https://uhdbits.org/"],

  // refs: https://t.me/Ptfxq/950
  isDead: true,

  // L-43：死站按 types/site.ts 的约定不再保留等级/分类配置（原 7 级规则表已删除；
  // search/category 早已注释，保留供复活时参考）。
};
