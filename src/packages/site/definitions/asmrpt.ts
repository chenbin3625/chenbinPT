import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "asmrpt",
  name: "ASMR PT",
  description: "致力于成为最全ASMR PT社区",
  tags: ["视频", "ASMR"],
  timezoneOffset: "+0800",

  type: "private",
  schema: "NexusPHP",

  urls: ["https://www.asmrpt.org/"],
  favicon: "./asmrpt.png",

  // refs: - https://t.me/ptasmr/329
  //       - https://web.archive.org/web/20260118143525/https://storage.xmyun.org/saygoodbye/
  isDead: true,
};
