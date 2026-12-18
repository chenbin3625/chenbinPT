import type { ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "dhtclub",
  name: "DHTCLUB PT",
  description: "The Ultimate File Sharing Experience",
  tags: ["综合"],

  type: "private",
  schema: "NexusPHP",

  collaborator: ["AllenPu"],

  urls: ["https://pt.dhtclub.com/"],

  isDead: true,

  // E2b-04：死站不再保留生效的等级表（避免静态工具把死站当成有判级能力的活跃站），
  // 历史等级表仅留档在注释中（与 cnscg/concen 的做法一致）。
};
