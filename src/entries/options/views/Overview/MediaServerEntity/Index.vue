<script setup lang="ts">
import { SearchOutlined } from "@ant-design/icons-vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { useIntersectionObserver, useThrottleFn } from "@vueuse/core";
import { isEmpty } from "es-toolkit/compat";
import type { IMediaServerItem } from "@ptd/mediaServer";
import { EResultParseStatus } from "@ptd/site";

import { useRuntimeStore } from "@/options/stores/runtime.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";
import { useConfigStore } from "@/options/stores/config.ts";

import PageSkeleton from "@/options/components/PageSkeleton.vue";
import NoDataPlaceholder from "@/options/components/NoDataPlaceholder.vue";
import ItemInformationDialog from "./ItemInformationDialog.vue";
import MediaServerItemCard from "./MediaServerItemCard.vue";
import ServerFilterChips from "./ServerFilterChips.vue";

import { doSearch, resetSearchingStateIfIdle, searchMediaServerIds } from "./utils.ts";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const configStore = useConfigStore();
const runtimeStore = useRuntimeStore();
const metadataStore = useMetadataStore();

const search = ref<string>(
  typeof route.query.search === "string" ? route.query.search : runtimeStore.mediaServerSearch.searchKey,
);
const isComposing = ref(false);
const hoverItemUrl = ref<string | null>(null);

const enabledMediaServerIds = computed(() => metadataStore.getEnabledMediaServers.map((mediaServer) => mediaServer.id));

/** 工具条上的服务器筛选 chip：只列已启用的服务器（禁用项已由 utils.ts 的 watcher 从选择中剪掉） */
const filterMediaServers = computed(() =>
  metadataStore.getEnabledMediaServers.map(({ id, name, type }) => ({ id, name, type })),
);

/**
 * 上游 #1599：已加载的结果保留在 store 中不丢弃，仅按当前筛选出的服务器决定显示哪些卡片
 * （取消勾选一台服务器后它的卡片即时隐藏，重新勾选即时恢复，不必重新搜索）。
 */
const filteredSearchResult = computed(() =>
  runtimeStore.mediaServerSearch.searchResult.filter((item) => searchMediaServerIds.value.includes(item.server)),
);

const showItem = ref<IMediaServerItem | null>(null);
const showItemInformationDialog = ref<boolean>(false);

// P2-5：瀑布流原来把 searchResult 全量 v-for 渲染（DOM 无上限，反复「加载更多」会一直累加卡片）。
// 这里保留「只渲染前 N 条 + 触底自动追加」的窗口化策略：DOM 数量由用户滚动进度决定，
// 而不是由累计搜索结果总数决定；服务端的「加载更多」按钮行为保持不变。
const mediaServerVisiblePageSize = 40;
const visibleResultCount = ref(mediaServerVisiblePageSize);
const gridSentinel = ref<HTMLElement | null>(null);

const visibleSearchResults = computed(() => filteredSearchResult.value.slice(0, visibleResultCount.value));

const hasHiddenResults = computed(() => visibleResultCount.value < filteredSearchResult.value.length);

const failedServerNames = computed(() =>
  filterMediaServers.value
    .filter(({ id }) => {
      const status = runtimeStore.mediaServerSearch.searchStatus[id];
      return (
        searchMediaServerIds.value.includes(id) &&
        status?.status != null &&
        status.status !== EResultParseStatus.success
      );
    })
    .map(({ name }) => name),
);

useIntersectionObserver(gridSentinel, ([entry]) => {
  if (!entry?.isIntersecting || !hasHiddenResults.value) return;
  visibleResultCount.value += mediaServerVisiblePageSize;
});

// 新的搜索（searchKey 变化，doSearch 会重置结果）时回到第一页
watch(
  () => runtimeStore.mediaServerSearch.searchResult,
  () => {
    visibleResultCount.value = mediaServerVisiblePageSize;
  },
);

watch(
  () => route.query.search,
  (value) => {
    if (typeof value !== "string") return;
    search.value = value;
    submitSearch();
  },
);

/**
 * N16：只统计「当前勾选且启用」的服务器状态。
 *
 * 原实现统计 `searchStatus` 里的全部条目：取消勾选某台服务器后，它的旧状态仍让
 * `hasMore` 为 true →「加载更多」可点，但只会搜当前勾选项，点完没有新增。
 */
const hasMore = computed<boolean>(() => {
  const searchableIds = searchMediaServerIds.value.filter((id) => enabledMediaServerIds.value.includes(id));
  if (searchableIds.length === 0) return false;
  const status = runtimeStore.mediaServerSearch.searchStatus;
  if (isEmpty(status)) return true;
  return searchableIds.some((id) => status[id]?.canLoadMore ?? true);
});

function showItemInformation(item: IMediaServerItem) {
  hoverItemUrl.value = null;
  showItem.value = item;
  showItemInformationDialog.value = true;
}

/** 空状态引导：没有任何启用的媒体服务器时，直接跳到媒体服务设置页添加 */
function goToMediaServerSettings() {
  void router.push({ name: "SetMediaServer" });
}

function submitSearch() {
  if (isComposing.value) return;
  void doSearch({ searchKey: search.value.trim(), userInitiated: true });
}

function loadMore() {
  if (hasHiddenResults.value) {
    visibleResultCount.value += mediaServerVisiblePageSize;
    return;
  }
  void doSearch({ searchKey: runtimeStore.mediaServerSearch.searchKey, loadMore: true, userInitiated: true });
}

const onScroll = useThrottleFn((event: Event) => {
  const target = event.currentTarget;
  const isElementScroll = target instanceof HTMLElement;
  const atBottom = isElementScroll
    ? target.scrollTop + target.clientHeight >= target.scrollHeight - 50
    : window.innerHeight + window.scrollY >= document.body.offsetHeight - 50;

  if (
    configStore.mediaServerEntity.autoSearchMoreWhenScroll &&
    atBottom &&
    !runtimeStore.mediaServerSearch.isSearching &&
    failedServerNames.value.length === 0 &&
    (hasHiddenResults.value || hasMore.value)
  ) {
    // N15：「加载更多」必须沿用当前结果对应的搜索词（store 里的 searchKey），
    // 否则用户改了输入框但没回车时，滚动会带着新词重新搜第一页（清空已看的结果、位置丢失）。
    loadMore();
  }
}, 200);

let mounted = false;
onMounted(async () => {
  mounted = true;
  await metadataStore.$onReady();
  if (!mounted) return;
  // N1：恢复出来的 isSearching 可能没有对应的在途队列（PQueue 是内存对象），先做一次收尾
  resetSearchingStateIfIdle();
  if (typeof route.query.search === "string") {
    search.value = route.query.search;
    // 从其它页面带 ?search=... 深链进入时，始终按该关键词执行搜索，
    // 不因已有旧结果或关闭了 autoSearchWhenMount 而停留在过期数据上。
    void doSearch({ searchKey: route.query.search.trim(), userInitiated: true });
    return;
  }
  if (configStore.mediaServerEntity.autoSearchWhenMount && runtimeStore.mediaServerSearch.searchResult.length === 0) {
    // noinspection ES6MissingAwait
    doSearch({ searchKey: search.value });
  }
});
onUnmounted(() => {
  mounted = false;
});
</script>

<template>
  <section v-scroll="onScroll" class="media-library" :aria-busy="runtimeStore.mediaServerSearch.isSearching">
    <div class="page-toolbar media-library-toolbar">
      <ServerFilterChips v-model="searchMediaServerIds" :items="filterMediaServers" />
      <form class="media-library-search" role="search" @submit.prevent="submitSearch">
        <a-input
          v-model:value="search"
          :placeholder="t('MediaServerEntity.searchPlaceholder')"
          :aria-label="t('MediaServerEntity.searchPlaceholder')"
          allow-clear
          @compositionstart="isComposing = true"
          @compositionend="isComposing = false"
          @keydown.enter="(isComposing || $event.isComposing) && $event.preventDefault()"
        >
          <template #prefix><SearchOutlined /></template>
        </a-input>
        <a-button
          html-type="submit"
          type="primary"
          :disabled="searchMediaServerIds.length === 0"
          :loading="
            runtimeStore.mediaServerSearch.isSearching && search.trim() === runtimeStore.mediaServerSearch.searchKey
          "
        >
          <template #icon><SearchOutlined /></template>
          {{ t("common.search") }}
        </a-button>
      </form>
    </div>

    <div class="media-library-status" role="status" aria-live="polite">
      <span>{{ t("MediaServerEntity.loadedItems", { count: filteredSearchResult.length }) }}</span>
      <a-typography-text v-if="runtimeStore.mediaServerSearch.isSearching" type="secondary">
        <a-spin size="small" /> {{ t("common.loading") }}
      </a-typography-text>
    </div>
    <a-alert
      v-if="failedServerNames.length"
      class="media-library-error"
      type="error"
      show-icon
      :message="t('MediaServerEntity.failedServers', { servers: failedServerNames.join(', ') })"
    />

    <div v-if="filteredSearchResult.length > 0" class="media-library-grid">
      <MediaServerItemCard
        v-for="item in visibleSearchResults"
        :key="`${item.server}:${item.id ?? item.url}`"
        v-model:preview="hoverItemUrl"
        :dialog-open="showItemInformationDialog"
        :item="item"
        @detail="showItemInformation"
      />
    </div>
    <PageSkeleton v-else-if="runtimeStore.mediaServerSearch.isSearching" :count="8" :rows="3" variant="masonry" />
    <NoDataPlaceholder
      v-else
      :description="
        enabledMediaServerIds.length === 0
          ? t('MediaServerEntity.noServers')
          : runtimeStore.mediaServerSearch.searchResult.length > 0
            ? t('MediaServerEntity.serverFilter.allHidden')
            : searchMediaServerIds.length === 0
              ? t('MediaServerEntity.noServerSelected')
              : failedServerNames.length > 0
                ? t('MediaServerEntity.loadFailed')
                : t('MediaServerEntity.noItems')
      "
    >
      <!-- 空状态的下一步：没有启用服务器时与「我的数据」一致，给出直达设置页的引导 -->
      <a-button v-if="enabledMediaServerIds.length === 0" type="primary" @click="goToMediaServerSettings">
        {{ t("common.goToMediaServerSettings") }}
      </a-button>
    </NoDataPlaceholder>
    <div v-if="hasHiddenResults" ref="gridSentinel" class="media-library-sentinel"></div>
    <div
      v-if="
        hasHiddenResults || (!isEmpty(runtimeStore.mediaServerSearch.searchStatus) && searchMediaServerIds.length > 0)
      "
      class="media-library-pagination"
    >
      <a-button
        v-if="hasHiddenResults || hasMore"
        :loading="runtimeStore.mediaServerSearch.isSearching"
        @click="loadMore"
      >
        {{
          failedServerNames.length && !hasHiddenResults ? t("MediaServerEntity.retry") : t("MediaServerEntity.loadMore")
        }}
      </a-button>
      <a-typography-text v-else type="secondary">{{ t("MediaServerEntity.allLoaded") }}</a-typography-text>
    </div>
  </section>

  <ItemInformationDialog v-if="showItem" v-model="showItemInformationDialog" :item="showItem" />
</template>

<style scoped>
.media-library {
  min-width: 0;
}

.media-library-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.media-library-search {
  display: flex;
  gap: 8px;
  flex: 0 1 400px;
  min-width: 0;
  margin-left: auto;
}

.media-library-search > .ant-input-affix-wrapper {
  min-width: 0;
}

.media-library-search > .ant-btn {
  flex: 0 0 auto;
}

.media-library-status {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 36px;
  color: var(--ptd-text-secondary);
  font-size: 12px;
}

.media-library-error {
  margin-bottom: 12px;
}

.media-library-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr));
  gap: 16px;
}

.media-library-sentinel {
  width: 100%;
  height: 1px;
}

.media-library-pagination {
  display: flex;
  justify-content: center;
  padding: 20px 0;
}

@media (max-width: 640px) {
  .media-library-search {
    flex: 1 1 100%;
  }

  .media-library-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
}
</style>
