/**
 * 站点下载时间戳表的持久化格式（`ptd_siteDownloadAt`，存于 chrome.storage.session）。
 *
 * background 与 offscreen 共用同一张表：offscreen 在 session storage 不可用时通过消息回落到
 * background 的权威副本，因此键名与读写逻辑必须保持一致。
 */
const SITE_DOWNLOAD_INTERVAL_KEY = "ptd_siteDownloadAt";

type TSiteDownloadAtEntry = [site: string, at: number];

/** 安全访问 chrome.storage.session：环境未提供时返回 undefined */
export function getSessionStorageArea(): chrome.storage.StorageArea | undefined {
  return (globalThis as { chrome?: typeof chrome }).chrome?.storage?.session;
}

/** 读取并校验 session storage 中的站点下载时间戳表（忽略非法条目） */
export async function readStoredSiteDownloadAt(
  area: chrome.storage.StorageArea | undefined = getSessionStorageArea(),
): Promise<TSiteDownloadAtEntry[]> {
  const stored = await area?.get(SITE_DOWNLOAD_INTERVAL_KEY);
  const table = stored?.[SITE_DOWNLOAD_INTERVAL_KEY] as Record<string, unknown> | undefined;
  const entries: TSiteDownloadAtEntry[] = [];
  for (const [site, at] of Object.entries(table ?? {})) {
    if (typeof at === "number" && Number.isFinite(at)) {
      entries.push([site, at]);
    }
  }
  return entries;
}

export async function writeStoredSiteDownloadAt(
  area: chrome.storage.StorageArea | undefined,
  entries: Iterable<TSiteDownloadAtEntry>,
): Promise<void> {
  await area?.set({ [SITE_DOWNLOAD_INTERVAL_KEY]: Object.fromEntries(entries) });
}
