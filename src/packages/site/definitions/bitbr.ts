/**
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/bitbr/config.json
 * @Issue https://github.com/chenbin3625/chenbinPT/issues/143
 */
import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "bitbr",
  name: "bitbr",
  description: "bitbr 是一个葡萄牙语综合类私有种子站点",
  tags: ["综合", "成人"],

  type: "private",
  schema: "NexusPHP",
  timezoneOffset: "-0300",

  urls: ["uggcf://ovgoe.pp/"],

  // refs: https://github.com/Jackett/Jackett/issues/12905#issuecomment-1207137554
  isDead: true,
};
