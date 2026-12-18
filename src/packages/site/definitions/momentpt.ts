/**
 * 新站点模板 - NP架构
 * 基于NexusPHP架构的通用站点配置
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Definitions/momentpt.yml
 * @PDSDefinitions https://github.com/mantou568/pre-dessert-sites/blob/main/site_config/sites/momentpt.json
 * @PTMDefinitions https://github.com/JustLookAtNow/pt_mate/blob/master/assets/sites/momentpt.json
 */
import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,

  id: "momentpt",
  name: "MomentPT",
  aka: ["瞬间"],
  description: "Moment 是摄影爱好者的净土。只有影像与心灵的对话，故本站禁止发布影视资源，望谅解",
  tags: ["摄影", "图片", "艺术"],

  type: "private",
  schema: "NexusPHP",

  // L9：原为 collaborator: ["用户"]（模板残留占位，会让「贡献者」列表出现无意义项）。
  // 未确认真实贡献者前不声明该字段（类型允许缺省）。

  urls: ["uggcf://jjj.zbzragcg.gbc/"],

  // dead at 2026.10.29 from savept.icu
  isDead: true,

  levelRequirements: [
    {
      id: 0,
      name: "User",
      nameAka: ["取景者"],
      privilege: "新用户的默认级别。注册7天内无数据零保将封禁账号。不零保的情况下，永久保留账号（违规除外）。",
    },
    {
      id: 1,
      name: "Power User",
      nameAka: ["快门手"],
      interval: "P2W",
      downloaded: "8GB",
      ratio: 1.2,
      privilege: "Power User及以上用户可以发送邀请，可以发布摄影作品到候选区。",
    },
    {
      id: 2,
      name: "Elite User",
      nameAka: ["暗房师"],
      interval: "P6W",
      downloaded: "20GB",
      ratio: 1.6,
      privilege: "Elite User及以上用户可以查看工具区。",
    },
    {
      id: 3,
      name: "Crazy User",
      nameAka: ["追光者"],
      interval: "P12W",
      downloaded: "50GB",
      ratio: 2.05,
      privilege: "Crazy User以上用户可以直接发布摄影作品，无需候选。",
    },
    {
      id: 4,
      name: "Insane User",
      nameAka: ["显示师"],
      interval: "P20W",
      downloaded: "100GB",
      ratio: 2.55,
      privilege: "可以查看普通日志。",
    },
    {
      id: 5,
      name: "Veteran User",
      nameAka: ["镜界者"],
      interval: "P40W",
      downloaded: "300GB",
      ratio: 3.05,
      isKept: true,
      privilege: "得到1个邀请名额；可以查看其它用户的评论、帖子历史。",
    },
    {
      id: 6,
      name: "Extreme User",
      nameAka: ["光影师"],
      interval: "P60W",
      downloaded: "500GB",
      ratio: 3.55,
      isKept: true,
      privilege: "得到1个邀请名额；可以更新过期的外部信息；可以查看Extreme User论坛。",
    },
    {
      id: 7,
      name: "Ultimate User",
      nameAka: ["造影者"],
      interval: "P80W",
      downloaded: "800GB",
      ratio: 4.05,
      isKept: true,
      privilege: "得到1个邀请名额。",
    },
    {
      id: 8,
      name: "Nexus Master",
      nameAka: ["永恒之眼"],
      interval: "P100W",
      downloaded: "1TB",
      ratio: 4.55,
      isKept: true,
      privilege: "得到2个邀请名额。",
    },
  ],
};
