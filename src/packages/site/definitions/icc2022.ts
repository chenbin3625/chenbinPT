/**
 * 由 resource/sites/www.icc2022.com/config.json 自动转换而来
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/icc2022.com/config.json
 * @PDSDefinitions https://github.com/mantou568/pre-dessert-sites/blob/main/site_config/sites/icc2022.json
 */
import { type ISiteMetadata } from "../types";
import { xiaomloveDefaultUserLevelRequirements } from "../schemas/NexusPHP.ts";

export const siteMetadata: ISiteMetadata = {
  version: 1,

  id: "icc2022",
  name: "ICC",
  aka: ["冰淇淋"],
  description: "冰淇淋",
  tags: ["影视", "综合"],
  timezoneOffset: "+0800",

  type: "private",
  schema: "NexusPHP",

  urls: ["https://www.icc2022.com/"],

  isDead: true,

  levelRequirements: [...xiaomloveDefaultUserLevelRequirements],
};
