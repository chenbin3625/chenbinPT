import { type ISiteMetadata } from "../types";

// E2b-04：本文件是死站（isDead），原先这里还有一份生效的 levelRequirements
// （把「封禁用户」列为 id1，且不含真实用户等级）。死站不再保留生效配置，
// 历史等级表已删除（需要时可在 git 历史中查阅），避免静态工具把死站当成有判级能力的活跃站。

export const siteMetadata: ISiteMetadata = {
  // refs: https://t.me/Ptfxq/892 https://t.me/FsmNotify/292
  isDead: true,
  favicon: "./fsm.jpg",

  version: 1,
  id: "fsm",
  name: "FSM",
  aka: ["飞天拉面神教"],
  description: "FSM（飞天拉面神教）是一家专注于R18内容的PT站点，需要配置搜索入口才可搜索",
  tags: ["成人"],
  timezoneOffset: "+0800",

  // E2-27：不留空 collaborator 占位（站点详情页会渲染空协作者）

  type: "private",
  // E2b-03/E2b-04：`schemas/` 里没有 FSM 引擎，死站只保留 urls/描述。

  urls: ["uggcf://sfz.anzr/"],

  // E2b-04：死站不再挂载生效的等级表（历史等级表已删除，见文件头说明）
} as const;
