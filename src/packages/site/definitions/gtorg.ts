/**
 * @PTPPDefinitions https://github.com/chenbin3625/PT-Plugin-Plus/blob/dev/resource/sites/gay-torrents.org/config.json
 */
import { ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  id: "gtorg",
  version: 2,
  name: "Gay-Torrents.Org",
  tags: ["成人"],
  type: "private",
  urls: ["uggcf://tnl-gbeeragf.bet/"],

  // refs: https://github.com/Jackett/Jackett/issues/15022#issuecomment-4578554039
  isDead: true,

  levelRequirements: [
    {
      id: 1,
      name: "Member",
      ratio: 0.4,
    },
    {
      id: 2,
      name: "Poweruser",
      ratio: 1.05,
      uploaded: "50GB",
      privilege: "Access to: Online Users, Tracker info",
    },
    {
      id: 3,
      name: "Extrauser",
      ratio: 2,
      uploaded: "250GB",
      privilege: "Access to: Online Users, Tracker info, Requests, Top 10 and Users",
    },
  ],
};
