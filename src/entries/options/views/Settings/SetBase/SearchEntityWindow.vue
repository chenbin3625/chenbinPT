<script setup lang="ts">
import { QuestionCircleOutlined } from "@ant-design/icons-vue";
import { isEmpty } from "es-toolkit/compat";
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { resolveColor } from "@/shared/colors.ts";
import { useConfigStore } from "@/options/stores/config.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";

import { useSetBaseConfigDraft } from "./configDraft.ts";

const { t } = useI18n();
const config = useSetBaseConfigDraft();
const configStore = useConfigStore();
const metadataStore = useMetadataStore();

const infoIconColor = resolveColor("info");

function normalizeIntInRange(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * F2-N1：清空「上一次搜索筛选词」是保存时才生效的副作用（与 SetBase 的显式保存语义一致）。
 */
async function beforeSave() {
  // 清空 a-input-number 会产出 null：在落盘前统一规范为合法范围内的整数，避免 p-queue 并发 setter 抛 TypeError。
  config.value.searchEntity.queueConcurrency = normalizeIntInRange(
    config.value.searchEntity.queueConcurrency,
    1,
    25,
    8,
  );
  config.value.searchEntifyControl.maxTagCountBeforeGroup = normalizeIntInRange(
    config.value.searchEntifyControl.maxTagCountBeforeGroup,
    0,
    50,
    0,
  );
  config.value.mediaServerEntity.queueConcurrency = normalizeIntInRange(
    config.value.mediaServerEntity.queueConcurrency,
    1,
    25,
    5,
  );
  config.value.mediaServerEntity.searchLimit = normalizeIntInRange(
    config.value.mediaServerEntity.searchLimit,
    1,
    500,
    50,
  );

  // 文本域输入期间只按行拆分、不做 trim/过滤（否则用户按回车新增的空行会被立即吞掉，
  // 无法逐行录入标签）；真正写入配置前再统一规范化。
  config.value.searchEntifyControl.hiddenTagNames = config.value.searchEntifyControl.hiddenTagNames
    .map((s) => s.trim())
    .filter(Boolean);

  // 优惠展示形式在设置页切换时同步「优惠」列显隐（与 SearchEntity/Index.vue 的非 immediate 监听互补）
  const prevPromoMode = configStore.searchEntifyControl.promotionDisplay;
  const nextPromoMode = config.value.searchEntifyControl.promotionDisplay;
  const prevShowPromo = prevPromoMode === "factor" || prevPromoMode === "both";
  const nextShowPromo = nextPromoMode === "factor" || nextPromoMode === "both";
  const searchCols = configStore.tableBehavior?.SearchEntity?.columns;
  if (Array.isArray(searchCols) && searchCols.length > 0 && prevShowPromo !== nextShowPromo) {
    if (nextShowPromo && !searchCols.includes("downloadVolumeFactor")) {
      configStore.updateTableBehavior("SearchEntity", "columns", [...searchCols, "downloadVolumeFactor"]);
    } else if (!nextShowPromo && searchCols.includes("downloadVolumeFactor")) {
      configStore.updateTableBehavior(
        "SearchEntity",
        "columns",
        searchCols.filter((key) => key !== "downloadVolumeFactor"),
      );
    }
  }

  if (!config.value.searchEntity.saveLastFilter) {
    await metadataStore.setLastSearchFilter("");
  }
}

defineExpose({
  beforeSave,
});

/** 优惠信息的展示形式（与搜索结果页的「优惠」列、标签显隐联动） */
const promotionDisplayOptions = computed(() => [
  { label: t("SetBase.searchEntity.promotionDisplayOptions.tags"), value: "tags" },
  { label: t("SetBase.searchEntity.promotionDisplayOptions.factor"), value: "factor" },
  { label: t("SetBase.searchEntity.promotionDisplayOptions.both"), value: "both" },
  { label: t("SetBase.searchEntity.promotionDisplayOptions.none"), value: "none" },
]);

const titleDisplayModeOptions = computed(() => [
  { label: t("SetBase.searchEntity.titleDisplayModeOptions.end"), value: "end" },
  { label: t("SetBase.searchEntity.titleDisplayModeOptions.middle"), value: "middle" },
  { label: t("SetBase.searchEntity.titleDisplayModeOptions.scroll"), value: "scroll" },
]);

const hiddenTagNamesText = computed({
  get: () => config.value.searchEntifyControl.hiddenTagNames.join("\n"),
  // 不在每次输入时 trim/过滤空行：那样用户一按回车，新行就被吞掉，无法录入第二条标签。
  // 这里只按行拆分，规范化统一放到 beforeSave（见上）。
  set: (val: string) => {
    config.value.searchEntifyControl.hiddenTagNames = val.split("\n");
  },
});
</script>

<template>
  <div class="ptd-settings-grid">
    <section class="ptd-settings-section">
      <a-typography-text strong style="display: block; margin-bottom: 4px">
        {{ t("SetBase.searchEntity.siteSearchConfig") }}
      </a-typography-text>
      <div class="ptd-settings-row">
        <a-typography-text>{{ t("SetBase.searchEntity.siteQueueConcurrency") }}</a-typography-text>
        <a-input-number
          v-model:value="config.searchEntity.queueConcurrency"
          :max="25"
          :min="1"
          style="width: min(100%, 420px)"
        />
      </div>

      <div class="ptd-setting-group">
        <div class="ptd-setting-group__title">{{ t("SetBase.searchEntity.searchPlanLabel") }}</div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.allowSingleSiteSearch") }}</a-typography-text>
          <a-switch
            v-model:checked="config.searchEntity.allowSingleSiteSearch"
            :disabled="isEmpty(metadataStore.sites)"
          />
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.treatTTQueryAsImdbSearch") }}</a-typography-text>
          <a-flex align="center" :gap="8">
            <a-tooltip placement="bottom" :overlay-style="{ maxWidth: '400px' }">
              <template #title>{{ t("SetBase.searchEntity.imdbTip") }}</template>
              <QuestionCircleOutlined :style="{ color: infoIconColor }" />
            </a-tooltip>
            <a-switch v-model:checked="config.searchEntity.treatTTQueryAsImdbSearch" />
          </a-flex>
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.showHotRecommendations") }}</a-typography-text>
          <a-switch v-model:checked="config.searchEntity.showHotRecommendations" />
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.enableMediaServerCrossCheck") }}</a-typography-text>
          <a-switch v-model:checked="config.searchEntity.enableMediaServerCrossCheck" />
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.enableDownloaderCrossCheck") }}</a-typography-text>
          <a-switch v-model:checked="config.searchEntity.enableDownloaderCrossCheck" />
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.reuseSearchTab") }}</a-typography-text>
          <a-flex align="center" :gap="8">
            <a-tooltip placement="bottom" :overlay-style="{ maxWidth: '400px' }">
              <template #title>{{ t("SetBase.searchEntity.reuseSearchTabMessage") }}</template>
              <QuestionCircleOutlined :style="{ color: infoIconColor }" />
            </a-tooltip>
            <a-switch v-model:checked="config.searchEntity.reuseSearchTab" />
          </a-flex>
        </div>
      </div>

      <div class="ptd-setting-group">
        <div class="ptd-setting-group__title">{{ t("SetBase.searchEntity.filterLabel") }}</div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.saveLastSearchFilter") }}</a-typography-text>
          <a-flex align="center" :gap="8">
            <a-tooltip placement="bottom" :overlay-style="{ maxWidth: '400px' }">
              <template #title>{{ t("SetBase.searchEntity.saveLastSearchFilterMessage") }}</template>
              <QuestionCircleOutlined :style="{ color: infoIconColor }" />
            </a-tooltip>
            <a-switch v-model:checked="config.searchEntity.saveLastFilter" />
          </a-flex>
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.forceImdbIdMatchFilter") }}</a-typography-text>
          <a-switch v-model:checked="config.searchEntity.forceImdbIdMatchFilter" />
        </div>
      </div>

      <div class="ptd-setting-group">
        <div class="ptd-setting-group__title">{{ t("SetBase.searchEntity.displayLabel") }}</div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.titleDisplayMode") }}</a-typography-text>
          <a-select
            v-model:value="config.searchEntifyControl.titleDisplayMode"
            :options="titleDisplayModeOptions"
            style="width: min(100%, 420px)"
          />
        </div>
        <div style="text-align: end">
          <a-typography-text type="secondary">{{
            t("SetBase.searchEntity.titleDisplayModeMessage")
          }}</a-typography-text>
        </div>
      </div>

      <div class="ptd-setting-group">
        <div class="ptd-setting-group__title">{{ t("SetBase.searchEntity.tagLabel") }}</div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.autoDetectOfficialGroupFromTitle") }}</a-typography-text>
          <a-switch v-model:checked="config.searchEntity.autoDetectOfficialGroupFromTitle" />
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.maxTagCountBeforeGroup") }}</a-typography-text>
          <a-input-number
            v-model:value="config.searchEntifyControl.maxTagCountBeforeGroup"
            :max="50"
            :min="0"
            style="width: min(100%, 420px)"
          />
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.promotionDisplay") }}</a-typography-text>
          <a-select
            v-model:value="config.searchEntifyControl.promotionDisplay"
            :options="promotionDisplayOptions"
            style="width: min(100%, 420px)"
          />
        </div>
        <div style="text-align: end">
          <a-typography-text type="secondary">{{
            t("SetBase.searchEntity.promotionDisplayMessage")
          }}</a-typography-text>
        </div>

        <div class="ptd-settings-row">
          <a-typography-text>{{ t("SetBase.searchEntity.tagClickToFilter") }}</a-typography-text>
          <a-switch v-model:checked="config.searchEntifyControl.tagClickToFilter" />
        </div>

        <div class="ptd-settings-row" style="margin-top: 8px">
          <a-typography-text>{{ t("SetBase.searchEntity.hiddenTagNames") }}</a-typography-text>
          <a-textarea
            v-model:value="hiddenTagNamesText"
            :auto-size="{ minRows: 5 }"
            allow-clear
            style="width: min(100%, 420px)"
          />
        </div>
        <div style="text-align: end">
          <a-typography-text type="secondary">{{ t("SetBase.searchEntity.hiddenTagNamesMessage") }}</a-typography-text>
        </div>
      </div>
    </section>

    <section class="ptd-settings-section">
      <a-typography-text strong style="display: block; margin-bottom: 4px">
        {{ t("SetBase.searchEntity.mediaServerSearchConfig") }}
      </a-typography-text>
      <div class="ptd-settings-row">
        <a-typography-text>{{ t("SetBase.searchEntity.mediaQueueConcurrency") }}</a-typography-text>
        <a-input-number
          v-model:value="config.mediaServerEntity.queueConcurrency"
          :max="25"
          :min="1"
          style="width: min(100%, 420px)"
        />
      </div>
      <div class="ptd-settings-row">
        <a-typography-text>{{ t("SetBase.searchEntity.mediaSearchLimit") }}</a-typography-text>
        <a-input-number
          v-model:value="config.mediaServerEntity.searchLimit"
          :max="500"
          :min="1"
          :step="(config.mediaServerEntity.searchLimit ?? 0) >= 100 ? 10 : 1"
          style="width: min(100%, 420px)"
        />
      </div>
      <div style="text-align: end">
        <a-typography-text type="secondary">{{ t("SetBase.searchEntity.mediaSearchLimitMessage") }}</a-typography-text>
      </div>
      <div class="ptd-settings-row">
        <a-typography-text>{{ t("SetBase.searchEntity.autoLoadInitialMediaWall") }}</a-typography-text>
        <a-switch v-model:checked="config.mediaServerEntity.autoSearchWhenMount" />
      </div>
      <div class="ptd-settings-row">
        <a-typography-text>{{ t("SetBase.searchEntity.autoLoadMoreMediaOnScroll") }}</a-typography-text>
        <a-switch v-model:checked="config.mediaServerEntity.autoSearchMoreWhenScroll" />
      </div>
    </section>
  </div>
</template>
