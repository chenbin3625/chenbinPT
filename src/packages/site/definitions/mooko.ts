import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 2,
  id: "mooko",
  name: "MooKo",
  description: "MooKo is a CHINESE Private Torrent Tracker for MOVIES / TV / GENERAL",
  tags: ["影视"],
  timezoneOffset: "+0800",

  type: "private",
  schema: "Gazelle", // GazellePW

  urls: ["uggcf://zbbxb.bet/"],

  // refs: https://web.archive.org/web/20260428145624/https://mooko.org/
  isDead: true,
};
