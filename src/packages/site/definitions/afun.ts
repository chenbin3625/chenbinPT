/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Definitions/afun.yml
 * @JackettIssue https://github.com/Jackett/Jackett/issues/15940
 * @PTMDefinitions https://github.com/JustLookAtNow/pt_mate/blob/master/assets/sites/afun.json
 */
import { type ISiteMetadata } from "../types";
import { xiaomloveDefaultUserLevelRequirements } from "../schemas/NexusPHP.ts";

export const siteMetadata: ISiteMetadata = {
  version: 2,

  id: "afun",
  name: "Afun",
  description: "希望都能找到各自的兴趣、爱好、欢喜",
  tags: ["综合", "电影", "电视剧", "纪录片", "成人"],
  timezoneOffset: "+0800",

  type: "private",
  schema: "NexusPHP",

  collaborator: ["geni", "hyuan280"],

  urls: ["uggcf://jjj.cgybire.pp/"],

  // 2025-01-07 to 2026-03-31 ( from https://savept.icu/
  isDead: true,

  levelRequirements: [...xiaomloveDefaultUserLevelRequirements],
};
