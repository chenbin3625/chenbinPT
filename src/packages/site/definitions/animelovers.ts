import { type ISiteMetadata } from "../types";

export const siteMetadata: ISiteMetadata = {
  id: "animelovers",
  version: 1,
  name: "ANIMELOVERS",
  aka: ["动漫爱好者"],
  tags: ["动漫"],
  collaborator: ["hyuan280"],

  type: "private",
  schema: "Unit3D",

  urls: ["uggcf://navzrybiref.pyho/"],
  favicon: "./_default_unit3d.ico",

  isDead: true,

  levelRequirements: [
    {
      id: 1,
      name: "User",
      privilege: "新用户默认等级；可以发布种子",
    },
    {
      id: 2,
      name: "PowerUser",
      uploaded: "1TiB",
      interval: "P1M",
      ratio: 1.55,
      privilege: "直接发布种子，可以寄出邀请",
    },
    {
      id: 3,
      name: "SuperUser",
      uploaded: "5TiB",
      interval: "P2M",
      ratio: 2.5,
      privilege: "直接发布种子，可以寄出邀请",
    },
    {
      id: 4,
      name: "ExtremeUser",
      uploaded: "20TiB",
      interval: "P3M",
      ratio: 3.0,
      privilege: "直接发布种子，可以寄出邀请",
    },
    {
      id: 5,
      name: "InsaneUser",
      uploaded: "50TiB",
      interval: "P6M",
      ratio: 4.15,
      privilege: "直接发布种子，可以寄出邀请",
    },
    {
      id: 6,
      name: "Veteran",
      uploaded: "100TiB",
      interval: "P12M",
      ratio: 5.2,
      privilege: "直接发布种子，可以寄出邀请，全局免费",
    },
    {
      id: 7,
      name: "Seeder",
      seedingSize: "5TiB",
      interval: "P1M",
      ratio: 0.4,
      averageSeedingTime: "P1M",
      privilege: "直接发布种子，可以寄出邀请，可以无视H&R",
    },
    {
      id: 8,
      name: "Archivist",
      seedingSize: "10TiB",
      interval: "P3M",
      ratio: 0.4,
      averageSeedingTime: "P2M",
      privilege: "直接发布种子，可以寄出邀请，可以无视H&R，全局免费，双倍上传",
    },
  ],
};
