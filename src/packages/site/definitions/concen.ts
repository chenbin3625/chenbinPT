/**
 * @JackettDefinitions https://github.com/Jackett/Jackett/blob/master/src/Jackett.Common/Definitions/concen.yml
 */
import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  version: 1,
  id: "concen",
  name: "ConCen",
  aka: ["Conspiracy Central"],
  description: "ConCen (Conspiracy Central) is a Private conspiracy related torrent index",

  type: "private",

  urls: ["https://concen.org/"],

  // refs: https://github.com/Jackett/Jackett/issues/5097#issuecomment-5884812699
  isDead: true,
};
