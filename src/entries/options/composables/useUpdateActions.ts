import { computed, ref, type ComputedRef } from "vue";
import { useI18n } from "vue-i18n";

import { sendMessage } from "@/messages.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import type { IUpdateReleaseAsset, IUpdateReleaseInfo } from "@/shared/updateCheck.ts";

/**
 * 更新引导弹窗（UpdateGuideModal）与设置页更新面板（UpdateWindow）共用的更新操作：
 * 下载安装包、复制校验和、打开浏览器扩展管理页。
 */
export function useUpdateActions(latest: ComputedRef<IUpdateReleaseInfo | undefined>) {
  const { t } = useI18n();
  const runtimeStore = useRuntimeStore();

  const downloadingUrl = ref<string>("");
  const openingExtensions = ref(false);
  const isFirefox = computed(() => typeof __BROWSER__ !== "undefined" && __BROWSER__ === "firefox");

  async function triggerDownload(asset?: IUpdateReleaseAsset) {
    if (!asset?.url || downloadingUrl.value) return;
    downloadingUrl.value = asset.url;
    try {
      const result = await sendMessage("downloadExtensionUpdate", {
        url: asset.url,
        filename: asset.name,
      });
      runtimeStore.showSnackbar(t("SetBase.update.downloadStarted", { filename: result.filename }), {
        color: "success",
      });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      runtimeStore.showSnackbar(t("SetBase.update.downloadFailed", { error }), { color: "error" });
    } finally {
      downloadingUrl.value = "";
    }
  }

  async function copyTextSafely(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async function copyChecksum() {
    const sha = latest.value?.asset?.sha256;
    if (!sha) return;
    const ok = await copyTextSafely(sha);
    runtimeStore.showSnackbar(ok ? t("SetBase.update.checksumCopied") : t("SetBase.update.copyFailed"), {
      color: ok ? "success" : "warning",
    });
  }

  async function handleOpenExtensionsPage() {
    if (openingExtensions.value) return;
    openingExtensions.value = true;
    try {
      const result = await sendMessage("openBrowserExtensionsPage", undefined);
      if (!result.opened) {
        const copied = await copyTextSafely(result.url);
        runtimeStore.showSnackbar(
          copied
            ? t("SetBase.update.openExtensionsPageFallback", { url: result.url })
            : t("SetBase.update.openExtensionsPageManual", { url: result.url }),
          { color: "info" },
        );
      }
    } catch {
      const fallbackUrl = isFirefox.value ? "about:debugging#/runtime/this-firefox" : "chrome://extensions";
      const copied = await copyTextSafely(fallbackUrl);
      runtimeStore.showSnackbar(
        copied
          ? t("SetBase.update.openExtensionsPageFallback", { url: fallbackUrl })
          : t("SetBase.update.openExtensionsPageManual", { url: fallbackUrl }),
        { color: "info" },
      );
    } finally {
      openingExtensions.value = false;
    }
  }

  return {
    downloadingUrl,
    openingExtensions,
    isFirefox,
    triggerDownload,
    copyChecksum,
    handleOpenExtensionsPage,
  };
}
