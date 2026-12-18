interface ITorrentDownloadResultLike {
  downloadStatus?: string;
  errorMessage?: string;
  warningMessage?: string;
}

interface ITorrentDownloadResultSummary {
  failedCount: number;
  pendingCount: number;
  warningCount: number;
  firstError: string;
  firstWarning: string;
}

/**
 * 汇总一批 `downloadTorrent` 的 settled 结果。
 *
 * - rejected 与 `downloadStatus === "failed"` 都计失败，保留首个错误原因；
 * - `downloadStatus === "pending"` 单独计数（等待下载间隔，既非成功也非失败）；
 * - 非失败结果携带 `warningMessage`（DOWNLOADER-8 下载器降级）时计告警，保留首个告警。
 */
export function summarizeTorrentDownloadResults(
  results: readonly PromiseSettledResult<ITorrentDownloadResultLike | undefined | null>[],
): ITorrentDownloadResultSummary {
  let failedCount = 0;
  let pendingCount = 0;
  let warningCount = 0;
  let firstError = "";
  let firstWarning = "";

  for (const result of results) {
    if (result.status === "rejected") {
      failedCount++;
      firstError ||= String(result.reason);
    } else if (result.value?.downloadStatus === "failed") {
      failedCount++;
      firstError ||= result.value.errorMessage ?? "";
    } else if (result.value?.downloadStatus === "pending") {
      pendingCount++;
      if (result.value.warningMessage) {
        warningCount++;
        firstWarning ||= result.value.warningMessage;
      }
    } else if (result.value?.warningMessage) {
      warningCount++;
      firstWarning ||= result.value.warningMessage;
    }
  }

  return { failedCount, pendingCount, warningCount, firstError, firstWarning };
}
