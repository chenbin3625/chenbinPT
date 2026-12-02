import type { ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "traxary",
  name: "Traxary",
  aka: ["TRX"],
  description: "Traxary 是基于 UNIT3D 的私有 PT 站（站点已关闭）",

  type: "private",
  schema: "Unit3D",

  urls: ["https://beta.traxary.com/"],
  favicon: "./_default_unit3d.ico",
  // 上游于 2026-11-28 确认站点域名已无法解析。
  isDead: true,
};
