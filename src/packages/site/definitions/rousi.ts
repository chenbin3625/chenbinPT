/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Definitions/rousi-pro.yml
 * @PDSDefinitions https://github.com/mantou568/pre-dessert-sites/blob/main/site_config/sites/rousi.json
 * @PTMDefinitions https://github.com/JustLookAtNow/pt_mate/blob/master/assets/sites/rousi.json
 */
import type { ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "rousi",
  name: "Rousi",
  aka: ["肉丝"],
  description: "你也喜欢 Rousi 对吧？",
  tags: ["影视", "综合", "成人"],

  collaborator: ["CarlJia"],

  type: "private",
  schema: "NexusPHP",

  // update to Rousi Pro
  isDead: true,

  urls: ["uggcf://ebhfv.mvc/"],
  favicon: "./rousi.ico",

  levelRequirements: [
    {
      id: 1,
      name: "User",
      privilege: "新用户的默认级别",
    },
    {
      id: 2,
      groupType: "user",
      name: "Power User",
      privilege: "首次升级至此等级的用户没有任何邀请名额",
      seedingBonus: 40000,
      ratio: 1.05,
      interval: "P4W",
      downloaded: "50GB",
    },
    {
      id: 3,
      groupType: "user",
      name: "Elite User",
      privilege: "首次升级至此等级的用户将获得1个邀请名额",
      seedingBonus: 80000,
      ratio: 1.55,
      interval: "P8W",
      downloaded: "120GB",
    },
    {
      id: 4,
      groupType: "user",
      name: "Crazy User",
      privilege: "首次升级至此等级的用户将获得2个邀请名额",
      seedingBonus: 1000000,
      ratio: 2.05,
      interval: "P15W",
      downloaded: "1024GB",
    },
    {
      id: 5,
      groupType: "user",
      name: "Insane User",
      privilege: "首次升级至此等级的用户将获得5个邀请名额",
      seedingBonus: 2000000,
      ratio: 2.55,
      interval: "P25W",
      downloaded: "2048GB",
    },
    {
      id: 6,
      groupType: "user",
      name: "Veteran User",
      privilege: "首次升级至此等级的用户将获得10个邀请名额",
      seedingBonus: 3000000,
      ratio: 3.05,
      interval: "P40W",
      downloaded: "5120GB",
    },
    {
      id: 7,
      groupType: "user",
      name: "Extreme User",
      privilege: "首次升级至此等级的用户将获得10个邀请名额",
      seedingBonus: 5000000,
      ratio: 3.55,
      interval: "P60W",
      downloaded: "10240GB",
    },
    {
      id: 8,
      groupType: "user",
      name: "Ultimate User",
      privilege: "首次升级至此等级的用户将获得10个邀请名额",
      seedingBonus: 8000000,
      ratio: 4.05,
      interval: "P80W",
      downloaded: "20480GB",
    },
    {
      id: 9,
      groupType: "user",
      name: "Nexus Master",
      privilege: "首次升级至此等级的用户将获得10个邀请名额",
      seedingBonus: 10000000,
      ratio: 4.55,
      interval: "P100W",
      downloaded: "30720GB",
    },
  ],
};
