<script setup lang="ts">
import {
  CameraOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  FilterOutlined,
  PauseOutlined,
  PlayCircleOutlined,
  SearchOutlined,
  SettingOutlined,
  StopOutlined,
  SyncOutlined,
  WarningOutlined,
} from "@ant-design/icons-vue";
import { computed, onBeforeUnmount, onScopeDispose, ref, shallowRef, watch } from "vue";
import { isNavigationFailure, NavigationFailureType, useRoute, useRouter } from "vue-router";
import { useRouteQuery } from "@vueuse/router";
import { useI18n } from "vue-i18n";
import { useDisplay } from "@/options/composables/useDisplay.ts";
import type { DataTableHeader } from "@/options/types/dataTable.ts";
import {
  EResultParseStatus,
  ETorrentStatus,
  getTorrentVolumeFactors,
  normalizeTorrentPromotion,
  promotionToTags,
} from "@ptd/site";

import { sanitizeSearchFilter, useMetadataStore } from "@/options/stores/metadata.ts";
import { useConfigStore } from "@/options/stores/config.ts";
import { useRuntimeStore, consumeRuntimeRestoreInterruption } from "@/options/stores/runtime.ts";
import {
  formatDate,
  formatDateTimeForTable,
  formatSize,
  formatTimeAgo,
  stopEventPropagation,
} from "@/options/utils.ts";
import type { ISearchResultTorrent, TSearchSnapshotKey } from "@/shared/types.ts";

import SiteName from "@/options/components/SiteName.vue";
import SiteFavicon from "@/options/components/SiteFavicon/Index.vue";
import TorrentTitleTd from "@/options/components/TorrentTitleTd.vue";
import NoDataPlaceholder from "@/options/components/NoDataPlaceholder.vue";
import ToolbarActions from "@/options/components/ToolbarActions.vue";

import ColumnSelector from "../components/ColumnSelector.vue";
import {
  applyTableActionColumn,
  titleColumnMaxWidth as titleColumnMaxWidthFor,
  toAntdColumns,
  toPagination,
  toSortBy,
  useTableActionColumnLayout,
  useMainTableSticky,
} from "../utils/antdTable.ts";

import ActionTd from "./ActionTd.vue";
import TorrentProcessTd from "./TorrentProcessTd.vue";
import SearchFilterBar from "./SearchFilterBar.vue";
import SelectionBar from "./SelectionBar.vue";
import SearchStatusDialog from "./SearchStatusDialog.vue";
import SaveSnapshotDialog from "./SaveSnapshotDialog.vue";
import MediaCrossCheckBanner from "./MediaCrossCheckBanner.vue";
import KeepUploadDialog, { type IClientBaseTorrentRef } from "./KeepUploadDialog.vue";
import {
  clearMediaServerCrossCheck,
  downloaderCrossCheckVersion,
  matchTorrentWithDownloaders,
  matchTorrentWithMediaHits,
  mediaCrossCheckHits,
  runDownloaderCrossCheck,
  runMediaServerCrossCheck,
} from "./utils/crossCheck.ts";

// 主要助手方法
import {
  applyTableFilterNow,
  getActiveTagFilterNames,
  tableCustomFilter,
  toggleTagFilter,
  updateTableFilterNow,
} from "./utils/filter";
import {
  cancelSearchQueue,
  captureSearchTaskEpoch,
  defaultErrorSearchPlanStatus,
  doSearch,
  invalidateSearchTasks,
  isFlushQuery,
  isSearchExpansionCurrent,
  isSearchTaskCurrent,
  normalizeRouteQueryValue,
  pauseSearchQueue as pauseSearchQueueState,
  reconcileRestoredSearchState,
  resolveCrossSeedBaseFromQuery,
  resolveRouteSearchDecision,
  retrySearch,
  searchPlanStatus,
  searchQueue,
  searchQueuePaused,
  startSearchQueue as startSearchQueueState,
  stripFlushFromQuery,
  waitForSearchQueueIdle,
} from "./utils/search";
import { getSearchSolutionDisplayName } from "./utils/planName";

// 页面级表格表头吸顶（滚动容器是 #ptd-main，见 useMainTableSticky 的说明）
const mainTableSticky = useMainTableSticky();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const configStore = useConfigStore();
const metadataStore = useMetadataStore();
const runtimeStore = useRuntimeStore();
const display = useDisplay();

const showSearchStatusDialog = ref<boolean>(false);
const showSaveSnapshotDialog = ref<boolean>(false);
const showDisplayPreferences = ref<boolean>(false);

// Feature #7 反向辅种上下文（从 MyClient 跳转带来）
const crossSeedBase = ref<IClientBaseTorrentRef | null>(null);
const crossSeedSameSizeOnly = ref(false);
const showReverseKeepUploadDialog = ref(false);

function clearCrossSeedMode() {
  crossSeedBase.value = null;
  crossSeedSameSizeOnly.value = false;
  showReverseKeepUploadDialog.value = false;
}

function openReverseKeepUpload() {
  if (!crossSeedBase.value || tableSelectedRaw.value.length === 0) return;
  showReverseKeepUploadDialog.value = true;
}

// Feature #5 媒体库 & 下载器实时查重
function getRowMediaMatch(record: ISearchResultTorrent) {
  if (!configStore.searchEntity?.enableMediaServerCrossCheck) return null;
  return matchTorrentWithMediaHits(record, mediaCrossCheckHits.value);
}

function getRowDownloaderMatch(record: ISearchResultTorrent) {
  // 订阅版本 ref，加载完客户端种子列表后自动刷新行徽章
  void downloaderCrossCheckVersion.value;
  if (!configStore.searchEntity?.enableDownloaderCrossCheck) return null;
  return matchTorrentWithDownloaders(record);
}

/**
 * 标题单元格的宽度上限（`undefined` = 不限宽，让标题列吃满剩余宽度）。
 *
 * 规则、理由与实测数据见 `utils/antdTable.ts` 的 `titleColumnMaxWidth`。
 */
const titleColumnMaxWidth = computed(() => titleColumnMaxWidthFor(display.smAndDown.value));

/**
 * 优惠信息的展示形式（见 `SetBase` → 搜索 → 优惠信息展示）：`tags`（默认，仅标签）/ `factor`（仅数值）/
 * `both`（标签 + 数值）/ `none`（不显示）。非法值一律按 `tags` 处理，与 config store 的 afterRestore 兜底同口径。
 */
const promotionDisplay = computed<"tags" | "factor" | "both" | "none">(() => {
  const value = configStore.searchEntifyControl.promotionDisplay;
  return value === "factor" || value === "both" || value === "none" ? value : "tags";
});
/** 是否显示「优惠」列（仅数值 / 标签 + 数值两种模式） */
const showPromoColumn = computed(() => promotionDisplay.value === "factor" || promotionDisplay.value === "both");

/** 种子标题超长时的显示方式（设置页与搜索页显示偏好共用同一配置） */
const titleDisplayModeOptions = computed(() => [
  { label: t("SearchEntity.index.titleDisplayModeOptions.end"), value: "end" },
  { label: t("SearchEntity.index.titleDisplayModeOptions.middle"), value: "middle" },
  { label: t("SearchEntity.index.titleDisplayModeOptions.scroll"), value: "scroll" },
]);

/**
 * 缓存每个种子的量系数：`promoSortRaw` 在排序时会被调用 O(n log n) 次，
 * 若每次都从 tags 反推（每条标签要跑一遍预定义正则），上万条结果时会直接把界面卡死。
 */
const volumeFactorCache = new WeakMap<ISearchResultTorrent, ReturnType<typeof getTorrentVolumeFactors>>();

function getCachedVolumeFactors(item: ISearchResultTorrent) {
  let factors = volumeFactorCache.get(item);
  if (!factors) {
    factors = getTorrentVolumeFactors(item);
    volumeFactorCache.set(item, factors);
  }
  return factors;
}

/**
 * 优惠列的排序：下载系数升序（免费在前），同系数时上传倍数高的在前。
 * 只有上传倍率、没有下载折扣的种子按「正常下载」参与排序（不能当成未知排到最后）。
 */
function promoSortRaw(a: ISearchResultTorrent, b: ISearchResultTorrent): number {
  const factorsA = getCachedVolumeFactors(a);
  const factorsB = getCachedVolumeFactors(b);

  const downloadA =
    factorsA.downloadVolumeFactor ??
    (factorsA.uploadVolumeFactor !== undefined && factorsA.uploadVolumeFactor !== 1 ? 1 : Number.POSITIVE_INFINITY);
  const downloadB =
    factorsB.downloadVolumeFactor ??
    (factorsB.uploadVolumeFactor !== undefined && factorsB.uploadVolumeFactor !== 1 ? 1 : Number.POSITIVE_INFINITY);

  if (downloadA !== downloadB) return downloadA - downloadB;

  return (factorsB.uploadVolumeFactor ?? 1) - (factorsA.uploadVolumeFactor ?? 1);
}

/**
 * 优惠列展示：与标签使用同一套「系数 → 标签」规则（`promotionToTags`），
 * 这样只有上传倍率的种子（如 `2xUp`）也会显示出来，而不是被当成「无优惠」显示 `-`。
 */
function promoCellText(item: ISearchResultTorrent): string {
  const { downloadVolumeFactor, uploadVolumeFactor } = getCachedVolumeFactors(item);
  if (downloadVolumeFactor === undefined && uploadVolumeFactor === undefined) return "-";

  const text = promotionToTags(downloadVolumeFactor, uploadVolumeFactor)
    .map((tag) => tag.name)
    .join(" · ");
  return text || "-";
}

const fullTableHeader = computed(
  () =>
    [
      { title: t("common.site"), key: "site", align: "center", props: { disabled: true } },
      {
        title: t("SearchEntity.index.table.title"),
        key: "title",
        align: "start",
        minWidth: "14rem",
        ...(titleColumnMaxWidth.value ? { maxWidth: titleColumnMaxWidth.value } : {}),
        props: { disabled: true },
      },
      { title: t("SearchEntity.index.table.category"), key: "category", align: "center" },
      // 「优惠」列默认隐藏（`tags` 模式），勾选后可按优惠排序；由下方 watch 与 promotionDisplay 联动
      ...(showPromoColumn.value
        ? [{ title: t("SearchEntity.index.table.downloadVolumeFactor"), key: "downloadVolumeFactor", align: "center" }]
        : []),
      { title: t("SearchEntity.index.table.size"), key: "size", align: "end", width: 96 },
      { title: t("SearchEntity.index.table.seeders"), key: "seeders", align: "end", width: 74 },
      { title: t("SearchEntity.index.table.leechers"), key: "leechers", align: "end", width: 74 },
      { title: t("SearchEntity.index.table.completed"), key: "completed", align: "end", width: 76 },
      { title: t("SearchEntity.index.table.comments"), key: "comments", align: "end", width: 74 },
      { title: t("SearchEntity.index.table.time"), key: "time", align: "center" },
      {
        title: t("common.action"),
        key: "action",
        align: "center",
        sortable: false,
        width: "130",
        props: { disabled: true },
      },
    ] as (DataTableHeader & { props?: any })[],
);

const { tableFilterRef, tableWaitFilterRef, buildFilterDictFn, filterTableItems, buildAdvanceItemPropsFn } =
  tableCustomFilter;

// 标题列标签点击筛选后，已激活的标签名（读的是与筛选条共用的 advanceFilterDictRef，故两边同步）
const activeTagFilterNames = computed(() => getActiveTagFilterNames());

// 使用 shallowRef 优化：种子对象数组不需要深度响应式，提升性能
const tableColumns = computed(() => {
  const columns = toAntdColumns(fullTableHeader.value, {
    sortBy: configStore.tableBehavior.SearchEntity.sortBy,
    multiSort: configStore.enableTableMultiSort,
    visibleKeys: configStore.tableBehavior.SearchEntity.columns,
  });

  // 优惠列要按「下载系数升序 + 上传倍数降序」排序，`toAntdColumns` 的通用单值比较做不到，
  // 这里只给这一列覆写 sorter.compare（其余列仍走通用实现）。
  const promoColumn = columns.find((column) => column.key === "downloadVolumeFactor");
  if (promoColumn) {
    promoColumn.sorter = { compare: promoSortRaw, multiple: configStore.enableTableMultiSort ? 4 : undefined };
  }

  // 操作列位置 / 固定（#1598）：先按可见列过滤 → toAntdColumns → 优惠列排序，最后再调整操作列位置
  return applyTableActionColumn(columns);
});
// 操作列固定在行首时，行首的选择列要一起固定
const { rowSelectionFixed } = useTableActionColumnLayout();

/**
 * 优惠展示形式与列配置同步：切到 factor / both 时自动勾选「优惠」列，切回 tags / none 时取消
 * （顺带清理旧版本残留在列配置里的 key）。
 * 仅在 configStore 水合完成后注册监听，且初始化阶段只清理不允许显示的列、不强行补回用户手动隐藏的列；
 * 这样用户在 factor / both 模式下于列选择器里取消勾选「优惠」后，重新挂载/刷新不会再被覆盖。
 */
function syncPromoColumn(enabled: boolean, options: { allowAdd: boolean }) {
  // 列配置为空 = 「全部可见」，此时无需增删（也不能用只有 promo 一项的数组把其它列全隐藏掉）
  const columns = configStore.tableBehavior.SearchEntity.columns;
  if (!Array.isArray(columns) || columns.length === 0) return;

  const hasPromoColumn = columns.includes("downloadVolumeFactor");
  if (enabled && options.allowAdd && !hasPromoColumn) {
    configStore.updateTableBehavior("SearchEntity", "columns", [...columns, "downloadVolumeFactor"]);
  } else if (!enabled && hasPromoColumn) {
    configStore.updateTableBehavior(
      "SearchEntity",
      "columns",
      columns.filter((key) => key !== "downloadVolumeFactor"),
    );
  }
}

let isUnmounted = false;
let stopShowPromoColumnWatch: (() => void) | null = null;

onBeforeUnmount(() => {
  isUnmounted = true;
  stopShowPromoColumnWatch?.();
  stopShowPromoColumnWatch = null;
});

void Promise.resolve(configStore.$onReady?.()).then(() => {
  if (isUnmounted) return;
  // 水合完成后仅清理非法残留列，保留用户在 factor/both 模式下手动隐藏该列的偏好
  syncPromoColumn(showPromoColumn.value, { allowAdd: false });
  stopShowPromoColumnWatch = watch(showPromoColumn, (enabled, oldEnabled) => {
    if (enabled === oldEnabled) return;
    syncPromoColumn(enabled, { allowAdd: true });
  });
});

/**
 * 只对「搜索快照」在加载时做一次归一（数据是 sendMessage 回来的普通对象，尚未进入 Pinia store）。
 *
 * 不要在 setup 里对 `runtimeStore.search.searchResult` 做实时归一 —— runtime store 用 sessionStorage 持久化，
 * 且每次 mutation 都会触发整份 state 的序列化；逐条改种子会引发 N 次全量写入。
 * 实时搜索结果在 offscreen（`getSiteSearchResult`）阶段已经归一过了，无需重复计算。
 */
function normalizeSnapshotPromotions(items: ISearchResultTorrent[] = []) {
  items.forEach((item) => normalizeTorrentPromotion(item));
}
const filteredTableData = computed(() => {
  const base = filterTableItems(runtimeStore.search.searchResult);
  if (crossSeedBase.value && crossSeedSameSizeOnly.value && crossSeedBase.value.size > 0) {
    const targetSize = crossSeedBase.value.size;
    // 允许 ±1% 或 ±5MB 容差（兼容部分站点的近似体积展示）
    const tolerance = Math.max(5 * 1024 * 1024, targetSize * 0.01);
    return base.filter((item) => typeof item.size === "number" && Math.abs(item.size - targetSize) <= tolerance);
  }
  return base;
});
const hasSearchFilteredNoResults = computed(
  () =>
    runtimeStore.search.searchResult.length > 0 &&
    filteredTableData.value.length === 0 &&
    !runtimeStore.search.isSearching,
);
const searchFilterBarRef = ref<InstanceType<typeof SearchFilterBar> | null>(null);

/**
 * 受控页码。
 *
 * antd Table 的 `innerPagination.current` 只在**渲染时**被钳制到有效范围：换一批数据（新一轮搜索、
 * 筛选条件变化）后它仍指向上一次的页码。旧实现没有传 `current`，于是「在第 3 页重新搜索」会随着
 * 结果流式写入一路跳回第 3 页，用户看到的是新搜索的第 3 页而不是第 1 页。这里显式接管页码：
 * 新一轮搜索 / 筛选变化时回到第 1 页，结果变少时钳制到最后一页。
 */
const tableCurrentPage = ref(1);
const tablePagination = computed(() => {
  const pagination = toPagination(
    configStore.tableBehavior.SearchEntity.itemsPerPage,
    (v) => configStore.updateTableBehavior("SearchEntity", "itemsPerPage", v),
    { allowUnpaginated: false },
  );
  if (!pagination) return pagination;

  return {
    ...pagination,
    current: tableCurrentPage.value,
    onChange: (page: number, pageSize: number) => {
      const pageChanged = page !== tableCurrentPage.value;
      tableCurrentPage.value = page;
      pagination.onChange?.(page, pageSize);
      if (pageChanged) scrollSearchTableToTop();
    },
  };
});

/** 翻页后把表格顶部滚回可视区域（#ptd-main 才是滚动容器，见 useMainTableSticky） */
function scrollSearchTableToTop() {
  const main = document.getElementById("ptd-main");
  const table = document.getElementById("ptd-search-entity-table");
  if (!main || !table) return;
  const mainTop = main.getBoundingClientRect().top;
  const tableTop = table.getBoundingClientRect().top;
  // 表格顶部本来就可见时不滚动，避免无谓跳动
  if (tableTop >= mainTop) return;
  main.scrollTop += tableTop - mainTop;
}

// 新一轮搜索 / 切换快照：回到第一页（页码是「当前结果集」的浏览位置，不跨搜索记忆）
watch(
  [() => runtimeStore.search.startAt, () => runtimeStore.search.searchPlanKey, () => runtimeStore.search.snapshot],
  () => {
    tableCurrentPage.value = 1;
  },
);

// 筛选条件变化：结果集换成另一批行，继续停在第 N 页没有意义
watch(
  () => tableCustomFilter.tableFilterRef?.value,
  () => {
    tableCurrentPage.value = 1;
  },
);

// 结果变少 / 每页条数变化时把页码钳制到最后一页，避免停在空白页
watch(
  () => [filteredTableData.value.length, configStore.tableBehavior.SearchEntity.itemsPerPage] as const,
  ([total, pageSize]) => {
    const normalizedPageSize = Number(pageSize);
    const maxPage = normalizedPageSize > 0 ? Math.max(1, Math.ceil(total / normalizedPageSize)) : 1;
    if (tableCurrentPage.value > maxPage) tableCurrentPage.value = maxPage;
  },
);

function onSelectionChange(_keys: (string | number)[], rows: ISearchResultTorrent[]) {
  tableSelectedRaw.value = rows;
}
function onTableChange(_pagination: unknown, _filters: unknown, sorter: unknown) {
  configStore.updateTableBehavior("SearchEntity", "sortBy", toSortBy(sorter as never));
}

const tableSelectedRaw = shallowRef<ISearchResultTorrent[]>([]);

/**
 * 筛选词 × 地址栏 filters × 快照保存的筛选词 × metadataStore.lastSearchFilter（ #1480 ）
 *
 * 读取时的优先级，自高到低：
 *  1. 地址栏 filters：写在链接里（收藏 / 分享 / 前进后退 / 手动修改），进入页面或变化时以它为准；
 *     没带 filters 的跳转不改变当前筛选词；
 *  2. 快照保存的筛选词：切换到某个快照时以它为准（仅在该快照带了筛选词时），见 applySnapshotFilter；
 *  3. 上一次的筛选词：仅在地址栏没有 filters、快照也没有筛选词且开启 saveLastFilter 时作为初始值，
 *     见 utils/filter.ts；
 *  4. 都没有时为空。
 *
 * 筛选词变化后写回两处，这样收藏页面即可同时保存搜索词与筛选词：
 *  - store：仅「用户主动设置」的筛选词（手动输入、筛选条 / 标签快捷筛选）在 saveLastFilter 开启时写回
 *    lastSearchFilter，见 recordUserSearchFilter；从地址栏 / 快照恢复的值不会被存成「上一次使用」；
 *  - 地址栏：routeFilters（useRouteQuery），见下方 syncFiltersToRoute。
 *
 * 快照的筛选词只在「创建快照」时从当前筛选词采集（写入快照元信息），之后可在快照列表的编辑对话框中修改；
 * 在快照页改动筛选词不会反写快照，只影响当前视图（与地址栏 / lastSearchFilter 的既有数据流一致）。
 */

/** 地址栏里的筛选词：与 route.query.filters 双向绑定，写回用 replace、不新增历史记录 */
const routeFilters = useRouteQuery("filters");

/** 地址栏 filters 的值（`?filters` / `?filters=` 视为空串），没带时返回 undefined */
function getRouteFilters(value: typeof routeFilters.value): string | undefined {
  if (value === undefined) return undefined;
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** 把筛选词应用到输入框与高级筛选字典；需在 doSearch 之后调用，否则会被其中的站点筛选重置覆盖 */
function applyFilters(filters: string) {
  buildFilterDictFn(filters);
  tableWaitFilterRef.value = filters;
}

/**
 * 把当前筛选词写回地址栏：只更新 filters（为空时移除）。
 * 地址栏里还有 flush 时先不写 —— useRouteQuery 写回会把地址栏里的其它参数原样带上，而 flush 是一次性的
 * 强制搜索信号，不能随 query 同步残留；清掉之后上面的 watch 会再执行到这里。
 */
function syncFiltersToRoute() {
  if (route.query.flush !== undefined) return;
  routeFilters.value = sanitizeSearchFilter(tableFilterRef.value) || undefined;
}

/**
 * 切换到快照时应用快照里保存的筛选词（ #1480 ）。
 * metadataStore 的恢复是异步的，所以先等 store 就绪再取，否则拿到的还是默认的空快照列表。
 *
 * 只在「切换到该快照」时调用：之后在快照页里增删筛选词是用户自己的操作，不再被快照反覆盖。
 */
async function applySnapshotFilter(snapshotId: TSearchSnapshotKey) {
  await metadataStore.$onReady();

  // 等待期间可能已经离开这个快照，或地址栏已经给出了优先级更高的 filters
  if (normalizeRouteQueryValue(route.query.snapshot) !== snapshotId) return;
  if (getRouteFilters(routeFilters.value) !== undefined) return;

  const savedFilter = metadataStore.snapshots[snapshotId]?.filter;
  if (typeof savedFilter !== "string") {
    // 旧快照没有保存过筛选词：清掉上一轮实时搜索的站点筛选，保持当前筛选词（由 lastSearchFilter 兜底）
    // 并立即同步表格与地址栏
    tableCustomFilter.advanceFilterDictRef.value.site = { required: [], exclude: [] };
    updateTableFilterNow();
    syncFiltersToRoute();
    return;
  }

  // 快照保存了筛选词：重建字典（同时清掉上一轮的站点筛选）并立即应用到表格；
  // 与当前筛选词一致时同样重建，确保字典 / 输入框 / 站点筛选都被重置到快照保存值。
  applyTableFilterNow(sanitizeSearchFilter(savedFilter));
  syncFiltersToRoute();
}

/**
 * 按「地址栏 filters > 保持当前筛选词」同步当前筛选词：
 * 地址栏没带 filters 时保持当前筛选词并写回地址栏。
 */
function syncRouteFilters() {
  const filters = getRouteFilters(routeFilters.value);
  if (filters !== undefined) {
    // 地址栏 filters 优先：分享 / 收藏的链接里可能同时带着快照与筛选词
    if (filters !== sanitizeSearchFilter(tableFilterRef.value)) {
      // 与当前筛选词一致时不动输入框：多半是写回地址栏引起的，此时输入框里可能有更新的输入
      applyFilters(filters);
    }
  } else {
    // 没带 filters：保持当前筛选词并写回地址栏
    syncFiltersToRoute();
  }
}

/**
 * V-15：快照加载的过期响应守卫。
 * 快速连续切换快照（或先开 A 再开 B）时，先发的请求可能后到；只有最后一次请求的结果才允许写入 store，
 * 否则旧响应会把新快照的数据覆盖掉。
 */
let snapshotLoadToken = 0;

/** 是否处于搜索快照视图：快照数据不允许与实时搜索结果混用 */
const inSnapshotView = computed(() => Boolean(runtimeStore.search.snapshot));

watch(
  [() => runtimeStore.search.searchKey, () => runtimeStore.search.startAt, () => inSnapshotView.value],
  ([searchKey, startAt, isSnapshot]) => {
    if (isSnapshot || startAt === 0 || !searchKey?.trim()) {
      clearMediaServerCrossCheck();
      return;
    }
    if (configStore.searchEntity?.enableMediaServerCrossCheck) {
      void runMediaServerCrossCheck(searchKey, metadataStore.getEnabledMediaServers ?? []);
    } else {
      clearMediaServerCrossCheck();
    }
    if (configStore.searchEntity?.enableDownloaderCrossCheck) {
      void runDownloaderCrossCheck(metadataStore.getEnabledDownloaders ?? []);
    }
  },
  { immediate: true },
);

/**
 * 已添加站点：把「还没搜索」和「还没有可搜索的站点」区分成两种空状态。
 *
 * metadata 从 chrome.storage 水合是异步的：水合完成前 sites 一定是空的，直接判定会先闪一下
 * 「没有站点」再把用户已经添加的站点显示出来。就绪前维持原「还没搜索」的引导。
 */
const metadataReady = ref(false);
void metadataStore.$onReady(() => {
  metadataReady.value = true;
});
const hasAddedSites = computed(() => metadataStore.getAddedSites.length > 0);

/** 失败的展示原因：`i18n.*` 的 statusMsg 走翻译，其余（如站点返回的 HTTP 错误）原样展示 */
function failureReason(status: EResultParseStatus, statusMsg?: string): string {
  if (statusMsg?.startsWith("i18n.")) {
    const key = `SearchEntity.SearchStatusDialog.statusMsg.${statusMsg.slice("i18n.".length)}`;
    const translated = t(key);
    if (translated !== key) return translated;
  } else if (statusMsg) {
    return statusMsg;
  }
  // enum 成员是数字（needLogin = 7），反向映射才能拿到 i18n key
  return t(`resultParseStatus.${EResultParseStatus[status]}`).replace(/[!！]\s*$/, "");
}

/**
 * 搜索失败的站点（按站点去重）。
 *
 * 状态行里的「2 ⚠」只能说明有失败，看不出是哪个站点、为什么失败；这些信息不应该只藏在
 * 「搜索情况」弹窗里。同一站点可能有多个搜索入口失败，提示条里只需要出现一次。
 */
const failedSearchPlans = computed(() => {
  const seen = new Set<string>();
  const failed: Array<{ siteId: string; reason: string }> = [];
  Object.values(runtimeStore.search.searchPlan ?? {}).forEach((plan) => {
    if (!defaultErrorSearchPlanStatus.includes(plan.status) || seen.has(plan.siteId)) return;
    seen.add(plan.siteId);
    failed.push({ siteId: plan.siteId, reason: failureReason(plan.status, plan.statusMsg) });
  });
  return failed;
});

/**
 * 失败提示条。
 *
 * 0 条结果时失败信息由空状态承担（那里直接给出重试入口），这里只负责「有结果、但有站点失败」
 * —— 旧实现下用户只能从状态行一个很小的「⚠ 2」察觉结果并不完整。用户可以关闭提示条；
 * 新一轮搜索会重新显示。
 */
const dismissedFailureAlert = ref(false);
watch(
  // 新一轮搜索（startAt）或本轮收尾（endAt）时重新展示：重试失败后若仍有失败，提示条应再次出现
  [() => runtimeStore.search.startAt, () => runtimeStore.search.endAt],
  () => {
    dismissedFailureAlert.value = false;
  },
);
const showFailureAlert = computed(
  () =>
    !inSnapshotView.value &&
    !runtimeStore.search.isSearching &&
    runtimeStore.search.startAt > 0 &&
    runtimeStore.search.searchResult.length > 0 &&
    failedSearchPlans.value.length > 0 &&
    !dismissedFailureAlert.value,
);
const failureAlertSummary = computed(() => {
  const limit = 3;
  const parts = failedSearchPlans.value.slice(0, limit).map(({ siteId, reason }) => {
    const siteName = metadataStore.siteNameMap?.[siteId] || siteId;
    return `${siteName}（${reason}）`;
  });
  const rest = failedSearchPlans.value.length - parts.length;
  if (rest > 0) parts.push(t("SearchEntity.index.failedSites.more", [rest]));
  return parts.join("、");
});

/** 搜索进度：已完成 = 计划总数 - 排队中（passParse 的跳过项也计入「已完成」） */
const searchPlanTotal = computed(() => Object.keys(runtimeStore.search.searchPlan ?? {}).length);
const searchPlanDone = computed(() => Math.max(0, searchPlanTotal.value - searchPlanStatus.value.queued));

type TSearchEmptyState = "never" | "noSites" | "searching" | "filtered" | "noResults" | "noResultsWithFailures";

/**
 * 空状态的唯一判定入口。
 *
 * 旧实现只有「有没有筛选」和「startAt === 0」两个分支：搜索进行中（0 条结果）与搜索完成后
 * 0 条结果都落到「请在上方输入关键词……开始搜索」，等于在用户已经搜索过之后继续让他「开始搜索」。
 */
const searchEmptyState = computed<TSearchEmptyState>(() => {
  if (runtimeStore.search.isSearching) return "searching";
  if (hasSearchFilteredNoResults.value) return "filtered";
  if (runtimeStore.search.startAt === 0) {
    return !metadataReady.value || hasAddedSites.value ? "never" : "noSites";
  }
  return failedSearchPlans.value.length > 0 ? "noResultsWithFailures" : "noResults";
});

const emptyStateDescription = computed(() => {
  switch (searchEmptyState.value) {
    case "searching":
      return t("SearchEntity.index.alert.searchingHint");
    case "filtered":
      return t("SearchEntity.index.filteredNoData");
    case "noSites":
      return t("SearchEntity.index.noSites");
    case "noResultsWithFailures":
      return t("SearchEntity.index.noResultsWithFailures", [failedSearchPlans.value.length]);
    case "noResults":
      return runtimeStore.search.searchKey
        ? t("SearchEntity.index.noResults", [runtimeStore.search.searchKey])
        : t("SearchEntity.index.noResultsNoKeyword");
    default:
      return t("SearchEntity.index.noData");
  }
});

/**
 * D2-03：处理完 flush 后把它从 URL 上摘掉。
 *
 * 修复前 flush 一直留在地址里（全仓没有 replace），于是刷新/后退到同一个 URL 都会再次走
 * 「清空结果 + 无条件重搜」的分支；用户只是刷新页面，搜索结果就被清空重来。
 */
function removeFlushFromRoute() {
  if (!isFlushQuery(route.query.flush)) return;

  void router
    .replace({
      path: route.path,
      query: stripFlushFromQuery(route.query as Record<string, unknown>) as Record<string, any>,
      hash: route.hash,
    })
    .catch(() => {
      // 导航被取消（用户已离开 / 又触发了新导航）：本次搜索不受影响，忽略即可
    });
}

function showSearchError(error: unknown) {
  // F13：doSearch 的失败（方案展开抛错等）原先无人观察，只剩一条 unhandled rejection。
  runtimeStore.showSnackbar(error instanceof Error ? error.message : String(error), { color: "error" });
}

/**
 * OUI-2：`doSearch()` resolve 只代表「任务已全部入队」，不代表搜索完成。
 * 旧实现 `finally(removeFlushFromRoute)` 在入队完成的毫秒级内就把 flush 摘掉；此时刷新页面，
 * 恢复出来的部分结果会被 `resolveRouteSearchDecision` 判定为「与 URL 匹配」而不再重搜，
 * 用户以为看到的是完整结果。这里等队列真正 idle（所有任务结束、`idle` 收尾已执行）再摘 flush。
 */
async function runSearch(search: string, plan: string) {
  let expansionToken: number | undefined;
  // doSearch 抛错时拿不到本轮 expansion token；用「调用前捕获的 task epoch」判断这期间
  // 是否已经开始了新一轮搜索。旧实现在 token 为 undefined 时无条件摘 flush，
  // 会把新一轮搜索的 flush 从地址上删掉。
  const taskEpochBeforeSearch = captureSearchTaskEpoch();
  try {
    expansionToken = await doSearch(search, plan, true);
  } catch (error) {
    showSearchError(error);
  } finally {
    await waitForSearchQueueIdle();
    // 等队列期间可能已经开始了新一轮搜索：过期的这一轮不能再把新一轮的 flush 从地址上摘掉。
    const stillCurrent =
      expansionToken === undefined
        ? isSearchTaskCurrent(taskEpochBeforeSearch)
        : isSearchExpansionCurrent(expansionToken);
    if (stillCurrent) {
      removeFlushFromRoute();
    }
  }
}

/**
 * D2-01 / OUI-2：先对账从 sessionStorage 恢复的「在途」搜索状态，并把「上次搜索被中断」提示给用户。
 *
 * 仅在搜索域内对账（`reconcileRestoredSearchState()`），绝不调用跨页面的 `reconcileRuntimeInFlightState()`，
 * 避免从媒体库搜索或我的数据切回搜索页时，把其它页面正在运行的任务误判为僵尸状态并清零。
 * 同一会话内只提示一次（consume 之后标记清除），避免每次进出搜索页重复弹窗。
 */
{
  const reconciledSearchInterrupted = reconcileRestoredSearchState();
  const restoredInterrupted = consumeRuntimeRestoreInterruption("search");
  if (restoredInterrupted || reconciledSearchInterrupted) {
    runtimeStore.showSnackbar(t("SearchEntity.index.alert.searchInterrupted"), { color: "warning" });
  }
}

watch(
  () => route.query,
  async (newParams, oldParams) => {
    const snapshotId = normalizeRouteQueryValue(newParams.snapshot);
    const snapshotChanged =
      snapshotId !== undefined && snapshotId !== normalizeRouteQueryValue(oldParams?.snapshot);

    if (snapshotId) {
      if (!snapshotChanged) {
        // 筛选词写回地址栏时 snapshot 不变，此时不必重复加载快照，也不重置快照视图
        syncRouteFilters();
        return;
      }

      // 本次路由变化的过期令牌：await 水合期间可能又发生了新的导航（含快照切换）
      const loadToken = ++snapshotLoadToken;
      clearCrossSeedMode();
      const flush = isFlushQuery(newParams.flush);

      // V-15：切到快照视图前先让在途/排队的实时搜索任务失效并清空队列，
      // 否则它们会继续往被替换掉的 runtimeStore.search.* 里写入，把实时结果污染到快照视图上。
      invalidateSearchTasks();
      cancelSearchQueue();
      const taskEpoch = captureSearchTaskEpoch();

      // 冷启动时 metadata store 可能尚未从 chrome.storage 水合完成，
      // getSearchSnapshotData 会同步查 state.snapshots 并误判「快照不存在」。
      await metadataStore.$onReady();

      // await 之后重新校验：加载令牌 / 路由仍指向同一快照 / 搜索轮次未被新一轮搜索取代
      if (loadToken !== snapshotLoadToken) return;
      if (normalizeRouteQueryValue(route.query.snapshot) !== snapshotId) return;
      if (!isSearchTaskCurrent(taskEpoch)) return;

      void metadataStore
        .getSearchSnapshotData(snapshotId)
        .then((data) => {
          // 过期响应 / 用户已切到别的快照 / 已离开快照视图：直接丢弃
          if (loadToken !== snapshotLoadToken) return;
          if (normalizeRouteQueryValue(route.query.snapshot) !== snapshotId) return;
          if (!isSearchTaskCurrent(taskEpoch)) return;

          if (!data) {
            // F3：快照已被删除（从 sessionStorage 还原的 search.snapshot 或回退到 ?snapshot=）。
            // 只清残留标记会把上一份数据留在 store 里，界面改走「实时结果」分支继续展示旧数据
            // （还能被「保存快照」另存为新快照）。这里整份清空并离开这个已失效的快照地址。
            runtimeStore.resetSearchData();
            clearSnapshotRoute();
            return;
          }

          // 在进入 Pinia store 之前对普通对象做一次归一，避免逐条 mutation 触发 sessionStorage 全量写入
          normalizeSnapshotPromotions(data.searchResult);
          runtimeStore.search = { ...data, snapshot: snapshotId };
          buildAdvanceItemPropsFn();
          // 快照数据就位后再按「地址栏 filters > 快照保存的筛选词 > 保持当前筛选词」同步筛选词；
          // 必须避免先把上一轮实时搜索的筛选词写回地址栏，否则会被当作地址栏 filters 覆盖快照保存值
          const routeFiltersValue = getRouteFilters(routeFilters.value);
          if (routeFiltersValue !== undefined) {
            // 地址栏 filters 优先：分享 / 收藏的链接里可能同时带着快照与筛选词
            applyTableFilterNow(routeFiltersValue);
            syncFiltersToRoute();
          } else {
            // 刚切到某个快照：交给快照里保存的筛选词（等 store 就绪后再判定）
            void applySnapshotFilter(snapshotId).catch(() => {});
          }
        })
        .catch(() => {
          // F13：快照读取失败（offscreen 不可用 / IndexedDB 数据缺失）原先没有任何 catch，
          // 页面停在旧数据上一声不响。这里清空并明确提示。
          if (loadToken !== snapshotLoadToken) return;
          if (!isSearchTaskCurrent(taskEpoch)) return;
          runtimeStore.resetSearchData();
          runtimeStore.showSnackbar(t("SearchResultSnapshot.notFound"), { color: "error" });
          clearSnapshotRoute();
        })
        .finally(() => {
          if (flush && loadToken === snapshotLoadToken) removeFlushFromRoute();
        });
      return;
    }

    // 离开快照视图 & 普通搜索：同样先等 metadata 水合（随后 runSearch 里会读取搜索方案）
    // 本次路由变化的过期令牌：await 水合期间可能又发生了新的导航（含快照切换）
    const loadToken = ++snapshotLoadToken;
    await metadataStore.$onReady();
    if (loadToken !== snapshotLoadToken) return;
    if (normalizeRouteQueryValue(route.query.snapshot) !== undefined) return;

    const decision = resolveRouteSearchDecision({
      query: newParams as Record<string, unknown>,
      previousQuery: oldParams as Record<string, unknown> | undefined,
      defaultSolutionId: metadataStore.defaultSolutionId,
      state: {
        snapshot: runtimeStore.search.snapshot,
        searchKey: runtimeStore.search.searchKey,
        searchPlanKey: runtimeStore.search.searchPlanKey,
        startAt: runtimeStore.search.startAt,
        endAt: runtimeStore.search.endAt,
        resultCount: runtimeStore.search.searchResult.length,
      },
    });

    // 快照数据不能当作实时结果展示（F3 的逆操作：URL 已无 snapshot 时 store 里仍是快照数据）
    if (decision.resetData) runtimeStore.resetSearchData();

    // 识别从 MyClient 携带的反向辅种上下文；普通搜索路由未携带时必须退出反向辅种模式，避免沿用旧基准
    const { nextBase, resetOptions } = resolveCrossSeedBaseFromQuery(
      newParams as Record<string, unknown>,
      crossSeedBase.value,
    );
    if (nextBase) {
      if (resetOptions) {
        crossSeedSameSizeOnly.value = false;
        showReverseKeepUploadDialog.value = false;
      }
      crossSeedBase.value = nextBase;
    } else {
      clearCrossSeedMode();
    }

    if (decision.search !== undefined) {
      // 清理已选择项 （ #622 ）
      tableSelectedRaw.value = [];
      // V-15：新一轮 flush 搜索同样会整体替换 search.*，先让上一轮的在途/排队任务失效
      invalidateSearchTasks();
      void runSearch(decision.search, decision.plan ?? "default");
    }

    // 地址栏 filters 优先级最高；需在 runSearch/doSearch 之后调用，否则会被其中的站点筛选重置覆盖
    syncRouteFilters();
  },
  { immediate: true },
);

// 筛选词变化后写回地址栏；用防抖后的 tableFilterRef，避免输入过程中频繁 replace
watch(tableFilterRef, syncFiltersToRoute);

/**
 * 清 flush 的 replace 在途时可能被取消：vue-router 的 push 先登记目标、再判断是否重复导航，
 * 所以搜索刚触发就再按一次回车（同关键词 → 重复导航）会把正在进行的清理取消掉，flush 留在地址栏，
 * 之后同关键词的强制搜索全成了重复导航。重复导航不触发上面的 watch，在这里补清一次。
 */
onScopeDispose(
  router.afterEach((_to, _from, failure) => {
    if (isFlushQuery(route.query.flush) && isNavigationFailure(failure, NavigationFailureType.duplicated)) {
      removeFlushFromRoute();
    }
  }),
);

/** 已失效的快照不能继续留在地址里，否则每次刷新都会重复一次「加载失败」 */
function clearSnapshotRoute() {
  const { snapshot: _snapshot, ...rest } = route.query as Record<string, unknown>;
  void router
    .replace({ path: route.path, query: stripFlushFromQuery(rest) as Record<string, any>, hash: route.hash })
    .catch(() => undefined);
}

// 队列暂停状态是「响应式唯一事实来源」（PQueue.isPaused 本身不是响应式的）
const isSearchingParsed = searchQueuePaused;

// 保留原有的暂停/开始调试日志（排查队列问题时能直接看到队列实例与状态）
function pauseSearchQueue() {
  console.log("pauseSearchQueue", searchQueue);
  pauseSearchQueueState();
}

function startSearchQueue() {
  console.log("startSearchQueue", searchQueue);
  startSearchQueueState();
}

/** 清空表格已选种子（底部多选操作条的「取消选择」） */
function clearTableSelection() {
  tableSelectedRaw.value = [];
}

/**
 * D2-05：搜索结果被整体替换（新一轮搜索 / 单方案重搜）后，已选种子可能已不在结果里，
 * 底部操作条会继续对已消失的行生效。这里按 uniqueId 裁剪选择集。
 * 只裁剪「结果集里已经没有的项」，表格筛选隐藏的行仍然保留（配合 preserveSelectedRowKeys）。
 */
watch(
  () => runtimeStore.search.searchResult,
  (searchResult) => {
    if (tableSelectedRaw.value.length === 0) return;
    const existing = new Set(searchResult.map((item) => item.uniqueId));
    const nextSelected = tableSelectedRaw.value.filter((item) => existing.has(item.uniqueId));
    if (nextSelected.length !== tableSelectedRaw.value.length) tableSelectedRaw.value = nextSelected;
  },
);

/**
 * F6：隐藏标签文本域只改内存，config store 没有自动保存（插件未配 autoSaveType）——
 * 失焦时显式落盘，与同弹层里的开关一致。
 */
function saveSearchControl() {
  void configStore.$save();
}

/** F12：`getSearchSolutionName("all")` 在 store 里硬编码中文「全站」，英文界面会中英混排 */
function getSearchSolutionName(planKey: string) {
  return getSearchSolutionDisplayName(
    planKey,
    (key) => metadataStore.getSearchSolutionName(key),
    (siteId) => metadataStore.siteNameMap?.[siteId],
  );
}

// 状态行与工具条都依赖这两个名字；抽成 computed 避免模板里重复调用 store 查询
const searchPlanName = computed(() => getSearchSolutionName(runtimeStore.search.searchPlanKey));
const snapshotName = computed(() => {
  const snapshotId = runtimeStore.search.snapshot;
  return snapshotId ? (metadataStore.snapshots[snapshotId]?.name ?? snapshotId) : "";
});

/**
 * 工具条次操作。图标 / 禁用态与菜单项同源：ToolbarActions 在 md 以下会把这些按钮收进「更多」，
 * 若在这里拆成两套（宽屏按钮、窄屏菜单）两边的可用状态迟早会分叉。
 */
const toolbarActions = computed(() => [
  {
    key: "retryFailed",
    label: t("SearchEntity.index.actionLabel.retryFailed"),
    title: t("SearchEntity.index.action.retryFailed"),
    icon: ExclamationCircleOutlined,
    disabled: searchPlanStatus.value.error === 0 || inSnapshotView.value,
  },
  {
    key: "saveSnapshot",
    label: t("SearchEntity.index.actionLabel.saveSnapshot"),
    title: t("SearchEntity.index.action.saveSnapshot"),
    icon: CameraOutlined,
    disabled: runtimeStore.search.isSearching || runtimeStore.search.searchResult.length === 0 || inSnapshotView.value,
  },
]);

function onToolbarAction(key: string) {
  switch (key) {
    case "retryFailed":
      void retrySearch();
      break;
    case "saveSnapshot":
      showSaveSnapshotDialog.value = true;
      break;
  }
}

/** 空状态引导：顶栏搜索框是发起搜索的唯一入口，聚焦它比再复制一份输入框更省事 */
function focusTopbarSearch() {
  document.querySelector<HTMLInputElement>("#ptd-topbar .ptd-search-key input")?.focus();
}

function openSearchSolutionSettings() {
  void router.push({ name: "SetSearchSolution" });
}

function openSiteSettings() {
  void router.push({ name: "SetSite" });
}

function clearSearchFilters() {
  searchFilterBarRef.value?.clearAllFilters();
}

const tableNonBooleanControlKey = ["maxTagCountBeforeGroup", "hiddenTagNames", "promotionDisplay", "titleDisplayMode"];

// 过滤出表格控制中非布尔类型的键
const filteredTableBooleanControlKeys = computed(() => {
  return Object.keys(configStore.searchEntifyControl).filter(
    (key) => tableNonBooleanControlKey.indexOf(key) === -1,
  ) as (keyof typeof configStore.searchEntifyControl)[];
});

// 隐藏标签文本域的本地草稿：受控写入 store 时不能在每次输入就 trim/split（会吞掉换行与空格，
// 用户无法正常换行输入）；打开弹层时用 store 值初始化，失焦时再统一 split/trim 写回并落盘。
const hiddenTagNamesDraft = ref<string>("");
watch(showDisplayPreferences, (open) => {
  if (open) hiddenTagNamesDraft.value = configStore.searchEntifyControl.hiddenTagNames.join("\n");
});
function saveHiddenTagNames() {
  configStore.searchEntifyControl.hiddenTagNames = hiddenTagNamesDraft.value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  saveSearchControl();
}

// 相同大小种子分组色条（ #1411 ），len 为 8，按 size 升序循环，保证相邻分组不同色。
// 前四个是语义色（跟随主题变化），后四个没有 antd 语义 token 可对应，固定为四种易区分的色相：
// 这组颜色的职责是「区分分组」而非表达状态，因此不引入 --ptd-* 以外的额外抽象。
const sizeGroupPalette = [
  "var(--ptd-danger)",
  "var(--ptd-primary)",
  "var(--ptd-success)",
  "var(--ptd-warning)",
  "#9C27B0",
  "#00BCD4",
  "#8BC34A",
  "#795548",
];

// sizeKey 以表格中实际展示的大小文本为准：web 解析出的 1.02 GiB 与 API 给出的 bytes 只要展示一致就会同组
const getSizeKey = (size?: number) => (size ? String(formatSize(size)) : "");

const sizeGroupColors = computed(() => {
  const colors = new Map<string, string>();
  const sortBy = configStore.tableBehavior.SearchEntity.sortBy;

  // 仅在开启开关且当前按大小排序时生效
  if (!configStore.searchEntifyControl.highlightSameSizeTorrent || !sortBy?.some((item) => item.key === "size")) {
    return colors;
  }

  const groups = new Map<string, { size: number; count: number }>();
  // 只按表格当前实际展示（经过筛选）的结果分组：被筛掉的行不应影响色条分组与编号
  for (const item of filteredTableData.value) {
    if (!item.size) continue;
    const key = getSizeKey(item.size);
    const group = groups.get(key);
    if (group) {
      group.count++;
    } else {
      groups.set(key, { size: item.size, count: 1 });
    }
  }

  // 按 size 升序编号，且只有 count > 1 的分组才画出色条；色条下标只在这些「画得出来」的分组之间递增，
  // 这样筛选后相邻的两个分组一定不同色（ #1790 ）。
  // 旧实现用全部分组的 index 取模：筛掉 count=1 的分组后，原本相隔 >=8 个分组的两组可能相邻并撞色，
  // 看起来像「同大小」，反而失去区分作用。
  let colorIndex = 0;
  [...groups.entries()]
    .sort(([, a], [, b]) => a.size - b.size)
    .forEach(([key, { count }]) => {
      if (count > 1) colors.set(key, sizeGroupPalette[colorIndex++ % sizeGroupPalette.length]!);
    });

  return colors;
});

function sizeGroupRowProps({ item }: { item: ISearchResultTorrent }) {
  const color = sizeGroupColors.value.get(getSizeKey(item.size));
  return color ? { style: { "--ptd-size-group-color": color } } : {};
}

// P1-17：行内 ActionTd 需要数组入参，这里按 item 缓存 [item]，避免模板里每次渲染都新建数组
// 导致子组件 props 引用变化而重复 patch。
const singleItemArrayCache = new WeakMap<ISearchResultTorrent, ISearchResultTorrent[]>();
function singleItemArray(item: ISearchResultTorrent): ISearchResultTorrent[] {
  let cached = singleItemArrayCache.get(item);
  if (!cached) {
    cached = [item];
    singleItemArrayCache.set(item, cached);
  }
  return cached;
}
</script>

<template>
  <a-card class="search-entity-card">
    <div class="ptd-inline-toolbar search-status">
      <div class="search-status__main">
        <!-- 未开始搜索时只留一句引导，避免显示一排空的状态标签 -->
        <span v-if="runtimeStore.search.startAt === 0" class="ptd-meta-text">
          {{ t("SearchEntity.index.alert.enterKeyword") }}
        </span>
        <template v-else>
          <!-- 状态标签：搜索中 / 暂停 / 快照是最需要一眼区分的状态 -->
          <a-tag v-if="runtimeStore.search.isSearching" :color="isSearchingParsed ? 'warning' : 'processing'">
            {{ isSearchingParsed ? t("SearchEntity.index.alert.paused") : t("SearchEntity.index.alert.searching") }}
          </a-tag>
          <a-tag v-else-if="runtimeStore.search.snapshot" color="processing">
            {{ t("SearchEntity.index.alert.snapshot") }}
          </a-tag>

          <!-- 快照视图没有「搜索方案」，用快照名占位，保持与方案/关键词一致的「标签 + 值」读法 -->
          <span v-if="runtimeStore.search.snapshot" class="search-status__item">
            <span class="search-status__value" :title="snapshotName">{{ snapshotName }}</span>
          </span>
          <span v-else class="search-status__item">
            <span class="ptd-meta-text">{{ t("SearchEntity.index.alert.plan") }}</span>
            <a-tag class="search-status__tag" :title="searchPlanName">{{ searchPlanName }}</a-tag>
          </span>

          <span v-if="runtimeStore.search.searchKey" class="search-status__item">
            <span class="ptd-meta-text">{{ t("SearchEntity.index.alert.keyword") }}</span>
            <a-tag class="search-status__tag" :title="runtimeStore.search.searchKey">
              {{ runtimeStore.search.searchKey }}
            </a-tag>
          </span>

          <!-- 搜索中显示站点进度与已接收条数；结束后显示结果总数与耗时 -->
          <span v-if="runtimeStore.search.isSearching" class="search-status__metric">
            {{
              t("SearchEntity.index.alert.searchProgress", [
                searchPlanDone,
                searchPlanTotal,
                runtimeStore.search.searchResult.length,
              ])
            }}
          </span>
          <template v-else>
            <span class="search-status__metric">
              {{ t("SearchEntity.index.alert.results", [runtimeStore.search.searchResult.length]) }}
            </span>
            <span class="ptd-meta-text">
              {{ t("SearchEntity.index.alert.duration", [(runtimeStore.searchCostTime / 1000).toFixed(1)]) }}
            </span>
          </template>
        </template>
      </div>
      <a-button
        :title="t('SearchEntity.index.alert.searchStatus')"
        :aria-label="t('SearchEntity.index.alert.searchStatus')"
        class="status-btn search-status__overview"
        @click="showSearchStatusDialog = true"
        size="small"
      >
        <span v-if="searchPlanStatus.success > 0" class="status-btn__item">
          {{ searchPlanStatus.success }}<CheckOutlined class="ptd-icon-sm" />
        </span>
        <span v-if="searchPlanStatus.error > 0" class="status-btn__item">
          {{ searchPlanStatus.error }}<WarningOutlined class="ptd-icon-sm" style="color: var(--ptd-warning)" />
        </span>
        <span v-if="searchPlanStatus.queued > 0" class="status-btn__item">
          {{ searchPlanStatus.queued
          }}<ClockCircleOutlined class="ptd-icon-sm" style="color: var(--ptd-text-tertiary)" />
        </span>
        <!-- 三个计数都为 0（还没搜过 / 被清空）时按钮里什么都没有，会缩成一条窄块；
             给一个与计数同款的占位，保证点击区域与「打开搜索情况」的含义都在。 -->
        <span
          v-if="searchPlanStatus.success + searchPlanStatus.error + searchPlanStatus.queued === 0"
          class="status-btn__item"
        >
          0<CheckOutlined class="ptd-icon-sm" />
        </span>
        <span class="search-status__overview-label">{{ t("SearchEntity.index.alert.searchStatus") }}</span>
      </a-button>
    </div>
    <a-flex class="page-toolbar" align="center" :gap="8">
      <!--
        主操作（开始/暂停、取消/重试）常驻；重试失败 / 搜索快照交给 ToolbarActions，
        窄屏自动收进「更多」，避免 420~800px 下工具条折成两三行。
      -->
      <ToolbarActions :items="toolbarActions" @select="onToolbarAction">
        <template #primary>
          <!--
            队列控制只在搜索进行中出现：暂停/继续 + 取消。
            「重新搜索」只在已经搜索过（startAt > 0）且不在快照视图时出现 —— 旧实现里它常驻且可用，
            从未搜索时点它会发起一次空关键词搜索；暂停队列后它又被禁用，形成没有出路的死角。
            doSearch / retrySearch 内部会先恢复暂停的队列，因此这里无需再按暂停态禁用。
          -->
          <a-flex v-if="runtimeStore.search.isSearching" align="center" :gap="4">
            <a-button
              v-if="isSearchingParsed"
              :title="t('SearchEntity.index.action.start')"
              @click="startSearchQueue"
              type="primary"
              ><template #icon><PlayCircleOutlined /></template>
              {{ t("SearchEntity.index.actionLabel.start") }}
            </a-button>
            <a-button v-else :title="t('SearchEntity.index.action.pause')" @click="pauseSearchQueue" type="primary"
              ><template #icon><PauseOutlined /></template>
              {{ t("SearchEntity.index.actionLabel.pause") }}
            </a-button>
            <a-button :title="t('SearchEntity.index.action.cancel')" @click="cancelSearchQueue" danger
              ><template #icon><StopOutlined /></template>
              {{ t("SearchEntity.index.actionLabel.cancel") }}
            </a-button>
          </a-flex>
          <a-flex v-else-if="!inSnapshotView && runtimeStore.search.startAt > 0" align="center" :gap="4">
            <a-button :title="t('SearchEntity.index.action.retry')" @click="() => doSearch()"
              ><template #icon><SyncOutlined /></template>
              {{ t("SearchEntity.index.actionLabel.retry") }}
            </a-button>
          </a-flex>
        </template>
      </ToolbarActions>

      <!--
        展示偏好带弹层内容，而 ToolbarActions 只渲染按钮，塞进 items 就只能挂在一个看不见的锚点上
        （弹层会浮在离按钮很远的地方）。这里保留真实按钮作为 popover 触发器：窄屏只显示图标 + 悬停提示，
        不再占用一整格文字宽度。
      -->
      <a-popover v-model:open="showDisplayPreferences" placement="bottomRight" trigger="click">
        <a-button :title="t('SearchEntity.index.action.displayPreferences')">
          <template #icon><SettingOutlined /></template>
          <span v-if="display.mdAndUp.value">{{ t("SearchEntity.index.actionLabel.displayPreferences") }}</span>
        </a-button>
        <template #content>
          <a-list>
            <a-list-item>
              <div style="min-width: 220px">
                <div style="margin-bottom: 4px">{{ t("SearchEntity.index.titleDisplayMode") }}</div>
                <a-select
                  v-model:value="configStore.searchEntifyControl.titleDisplayMode"
                  :options="titleDisplayModeOptions"
                  size="small"
                  style="width: 100%"
                  @change="() => configStore.$save()"
                />
              </div>
            </a-list-item>
            <a-list-item v-for="item in filteredTableBooleanControlKeys" :key="item">
              <div class="display-preferences-item">
                <!-- antd 的 a-switch 不渲染默认插槽，文案必须放在同级节点 -->
                <span>{{ t("SearchEntity.index." + item) }}</span>
                <!-- a-switch 的 click 载荷是 (newChecked, event)，不能用 `.stop` 修饰符（见 stopEventPropagation） -->
                <a-switch
                  v-model:checked="configStore.searchEntifyControl[item]"
                  @click="stopEventPropagation"
                  @update:checked="() => configStore.$save()"
                />
              </div>
            </a-list-item>
            <a-list-item v-if="configStore.searchEntifyControl.showTorrentTag" style="margin-top: 8px">
              <a-form-item :label="t('SetBase.searchEntity.hiddenTagNames')"
                ><a-textarea
                  v-model:value="hiddenTagNamesDraft"
                  :rows="5"
                  allow-clear
                  @blur="saveHiddenTagNames"
                ></a-textarea
              ></a-form-item>
            </a-list-item>
          </a-list>
        </template>
      </a-popover>
    </a-flex>

    <!--
      有结果但有站点失败：旧实现只在状态行留下一个很小的「⚠ N」，用户很容易带着不完整的结果离开。
      这里列出失败站点与原因，并给出「重试失败 / 查看搜索情况」两个动作；0 条结果时由空状态负责。
    -->
    <a-alert
      v-if="showFailureAlert"
      class="search-failure-alert"
      type="warning"
      show-icon
      closable
      @close="dismissedFailureAlert = true"
    >
      <template #message>
        {{ t("SearchEntity.index.failedSites.title", [failedSearchPlans.length]) }}
      </template>
      <template #description>
        <span class="search-failure-alert__list">{{ failureAlertSummary }}</span>
      </template>
      <template #action>
        <a-space :size="4">
          <a-button size="small" @click="() => retrySearch()">
            {{ t("SearchEntity.index.actionLabel.retryFailed") }}
          </a-button>
          <a-button size="small" type="text" @click="showSearchStatusDialog = true">
            {{ t("SearchEntity.index.viewSearchStatus") }}
          </a-button>
        </a-space>
      </template>
    </a-alert>

    <!-- Feature #7 反向辅种上下文横幅 -->
    <a-alert
      v-if="crossSeedBase"
      type="info"
      show-icon
      closable
      class="search-cross-seed-alert"
      :message="
        t('SearchEntity.crossSeed.bannerTitle', {
          name: crossSeedBase.name,
          size: formatSize(crossSeedBase.size),
        })
      "
      @close="clearCrossSeedMode"
    >
      <template #action>
        <a-space :size="6" wrap>
          <a-checkbox v-model:checked="crossSeedSameSizeOnly">
            {{ t("SearchEntity.crossSeed.sameSizeOnly") }}
          </a-checkbox>
          <a-button
            size="small"
            type="primary"
            :disabled="tableSelectedRaw.length === 0"
            @click="openReverseKeepUpload"
          >
            {{ t("SearchEntity.crossSeed.verifySelected", { count: tableSelectedRaw.length }) }}
          </a-button>
        </a-space>
      </template>
    </a-alert>

    <!-- Feature #5 媒体库联动查重横幅 -->
    <MediaCrossCheckBanner v-if="configStore.searchEntity.enableMediaServerCrossCheck && !inSnapshotView" />

    <div class="search-entity-table-wrap">
      <SearchFilterBar ref="searchFilterBarRef" />

      <a-table
        :sticky="mainTableSticky"
        id="ptd-search-entity-table"
        :columns="tableColumns"
        :data-source="filteredTableData"
        :loading="runtimeStore.search.isSearching && runtimeStore.search.searchResult.length === 0"
        :pagination="tablePagination"
        :row-key="'uniqueId'"
        :row-selection="{
          selectedRowKeys: tableSelectedRaw.map((item) => item.uniqueId),
          onChange: onSelectionChange,
          // D2-05：表格筛选/分页改变 dataSource 时，antd 默认会把「不在当前 dataSource 里」的
          // 已选 key 丢弃（甚至在下一次勾选时静默取消之前的选中项）。这里保留选择集，
          // 由上面的 watch 在「结果集真正被替换」时裁剪。
          preserveSelectedRowKeys: true,
          // 操作列固定在行首时选择列也必须固定，保持固定列连续
          fixed: rowSelectionFixed,
        }"
        :custom-row="(record: any) => sizeGroupRowProps({ item: record })"
        :scroll="{ x: 'max-content' }"
        class="table-stripe table-header-no-wrap"
        @change="onTableChange"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'site'">
            <div class="search-entity-site-cell">
              <SiteFavicon :site-id="record.site" :size="configStore.searchEntifyControl.showSiteName ? 18 : 24" />
              <SiteName
                v-if="configStore.searchEntifyControl.showSiteName"
                class="ptd-cell-ellipsis"
                style="max-width: 10rem"
                :site-id="record.site"
              />
            </div>
          </template>

          <template v-else-if="column.key === 'category'">
            <span class="ptd-cell-ellipsis" style="max-width: 12rem" :title="record.category">
              {{ record.category ?? "-" }}
            </span>
          </template>

          <!-- 主标题，副标题，优惠及标签 -->
          <template v-else-if="column.key === 'title'">
            <TorrentTitleTd
              :active-tag-names="activeTagFilterNames"
              :item="record"
              :max-width="titleColumnMaxWidth"
              :tag-filterable="configStore.searchEntifyControl.tagClickToFilter"
              @filter-tag="toggleTagFilter"
            />
            <div
              v-if="getRowMediaMatch(record) || getRowDownloaderMatch(record)"
              class="search-entity-crosscheck-badges"
            >
              <a-tag
                v-if="getRowMediaMatch(record)"
                color="purple"
                class="search-entity-crosscheck-tag"
                :title="`${getRowMediaMatch(record)!.serverName}: ${getRowMediaMatch(record)!.item.name}`"
              >
                {{
                  getRowMediaMatch(record)!.videoQuality
                    ? t("SearchEntity.crossCheck.inMediaLibraryQuality", {
                        quality: getRowMediaMatch(record)!.videoQuality,
                      })
                    : t("SearchEntity.crossCheck.inMediaLibrary")
                }}
              </a-tag>
              <a-tag
                v-if="getRowDownloaderMatch(record)"
                :color="
                  getRowDownloaderMatch(record)!.state === 'seeding'
                    ? 'green'
                    : getRowDownloaderMatch(record)!.state === 'downloading'
                      ? 'blue'
                      : 'orange'
                "
                class="search-entity-crosscheck-tag"
                :title="getRowDownloaderMatch(record)!.clientName"
              >
                {{ t(`SearchEntity.crossCheck.clientState.${getRowDownloaderMatch(record)!.state}`) }}
              </a-tag>
            </div>
          </template>

          <!-- 优惠（下载量系数），默认隐藏；勾选该列后可按优惠排序 -->
          <template v-else-if="column.key === 'downloadVolumeFactor'">
            <span
              class="search-entity-nowrap"
              :style="promoCellText(record) === '-' ? { color: 'var(--ptd-text-secondary)' } : undefined"
            >
              {{ promoCellText(record) }}
            </span>
          </template>

          <!-- 种子大小，下载情况 -->
          <template v-else-if="column.key === 'size'">
            <!-- 使用零间距布局，让大小与进度条保持紧凑对齐 -->
            <div class="search-entity-size-cell">
              <a-row :gutter="0">
                <a-col flex="1 1 0" class="search-entity-size-cell">
                  <span class="search-entity-nowrap">{{ formatSize(record.size ?? 0) }}</span>
                </a-col>
              </a-row>
              <a-row v-if="record.status && (record.status as ETorrentStatus) !== ETorrentStatus.unknown" :gutter="0">
                <a-col flex="1 1 0" class="search-entity-size-cell">
                  <TorrentProcessTd :torrent="record"></TorrentProcessTd>
                </a-col>
              </a-row>
            </div>
          </template>

          <!-- 上传人数 -->
          <template v-else-if="column.key === 'seeders'">
            <span class="search-entity-nowrap">{{ record.seeders }}</span>
          </template>

          <!-- 下载人数 -->
          <template v-else-if="column.key === 'leechers'">
            <span class="search-entity-nowrap">{{ record.leechers }}</span>
          </template>

          <!-- 完成人数 -->
          <template v-else-if="column.key === 'completed'">
            <span class="search-entity-nowrap">{{ record.completed }}</span>
          </template>

          <!-- 评论人数 -->
          <template v-else-if="column.key === 'comments'">
            <span class="search-entity-nowrap">{{ record.comments }}</span>
          </template>

          <!-- 发布日期 -->
          <template v-else-if="column.key === 'time'">
            <span class="ptd-date-time" :title="record.time ? (formatDate(record.time) as string) : '-'">
              {{
                record.time
                  ? configStore.searchEntifyControl.uploadAtFormatAsAlive
                    ? formatTimeAgo(record.time)
                    : formatDateTimeForTable(record.time)
                  : "-"
              }}
            </span>
          </template>

          <!-- 其他操作 -->
          <template v-else-if="column.key === 'action'">
            <ActionTd :torrent-items="singleItemArray(record)" compact :show-keep-upload-btn="false" />
          </template>
        </template>

        <template #emptyText>
          <!--
            空状态按搜索阶段分派（见 searchEmptyState）：
            搜索中不再提示「去开始搜索」；搜索完成后没有结果说明是「没找到」而不是「还没开始」；
            失败时直接给出重试入口，不用让用户自己去状态弹窗里找。
          -->
          <NoDataPlaceholder compact :description="emptyStateDescription">
            <a-button v-if="searchEmptyState === 'filtered'" @click="clearSearchFilters">
              <template #icon><FilterOutlined /></template>
              {{ t("SearchEntity.index.clearFilters") }}
            </a-button>
            <a-space v-else-if="searchEmptyState === 'never'" :size="8" wrap>
              <a-button type="primary" @click="focusTopbarSearch">
                <template #icon><SearchOutlined /></template>
                {{ t("common.search") }}
              </a-button>
              <a-button @click="openSearchSolutionSettings">
                <template #icon><SettingOutlined /></template>
                {{ t("route.Settings.SetSearchSolution") }}
              </a-button>
            </a-space>
            <a-space v-else-if="searchEmptyState === 'noSites'" :size="8" wrap>
              <a-button type="primary" @click="openSiteSettings">
                <template #icon><SettingOutlined /></template>
                {{ t("SearchEntity.index.goToSites") }}
              </a-button>
              <a-button @click="openSearchSolutionSettings">
                <template #icon><SettingOutlined /></template>
                {{ t("route.Settings.SetSearchSolution") }}
              </a-button>
            </a-space>
            <a-space v-else-if="searchEmptyState === 'noResultsWithFailures'" :size="8" wrap>
              <a-button type="primary" @click="() => retrySearch()">
                <template #icon><ExclamationCircleOutlined /></template>
                {{ t("SearchEntity.index.actionLabel.retryFailed") }}
              </a-button>
              <a-button @click="showSearchStatusDialog = true">
                {{ t("SearchEntity.index.viewSearchStatus") }}
              </a-button>
            </a-space>
          </NoDataPlaceholder>
        </template>
        <template #title>
          <div class="search-entity-table-title">
            <span class="ptd-meta-text">
              {{
                t("SearchEntity.index.resultList", [filteredTableData.length, runtimeStore.search.searchResult.length])
              }}
            </span>
            <ColumnSelector
              :headers="fullTableHeader"
              :visible-keys="configStore.tableBehavior.SearchEntity.columns"
              :title="t('common.columnSelector')"
              @update:visible-keys="
                (keys: string[]) => configStore.updateTableBehavior('SearchEntity', 'columns', keys)
              "
            />
          </div>
        </template>
      </a-table>
    </div>
  </a-card>

  <SearchStatusDialog v-model="showSearchStatusDialog" />
  <SaveSnapshotDialog v-model="showSaveSnapshotDialog" :filter="tableWaitFilterRef" />
  <KeepUploadDialog
    v-if="showReverseKeepUploadDialog && crossSeedBase"
    v-model="showReverseKeepUploadDialog"
    :torrent-items="tableSelectedRaw"
    :client-base-torrent="crossSeedBase"
  />

  <!-- 多选操作条：仅在选中种子后出现在页面底部 -->
  <SelectionBar :selected-torrents="tableSelectedRaw" @clear="clearTableSelection" />
</template>

<style scoped>
.search-status {
  row-gap: 6px;
  margin: 0 -12px 8px;
  padding: 0 12px 12px;
  border-bottom: 1px solid var(--ptd-border, rgba(5, 5, 5, 0.08));
}

/* 状态行：说明文字与状态标签作为一组，窄屏按「标签 + 值」整组换行，不会把一个语义拆到两行。 */
.search-status__main {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  min-width: 0;
}

.search-status__item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

/* a-tag 自带 margin-inline-end，间距统一交给父级 gap；长方案名/关键词单行省略，悬停 title 看全文。 */
.search-status__tag {
  max-width: min(16rem, 60vw);
  margin-inline-end: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.search-status__value {
  max-width: min(16rem, 60vw);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.search-status__metric {
  color: var(--ptd-text-secondary, rgba(0, 0, 0, 0.65));
  font-variant-numeric: tabular-nums;
}

.search-status__overview {
  min-height: 28px;
}

.search-status__overview-label {
  margin-inline-start: 2px;
  color: var(--ptd-text-secondary, rgba(0, 0, 0, 0.65));
  font-size: var(--ptd-font-size-sm, 12px);
}

/* 站点图标与站名纵向居中（从重复内联样式抽出，视觉不变） */
.search-entity-site-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* 大小列使用零间距布局，让大小与进度条紧凑对齐 */
.search-entity-size-cell {
  padding: 0;
}

.search-entity-nowrap {
  white-space: nowrap;
}

/* 列选择器固定在表格标题栏右侧 */
.search-entity-table-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 0 8px;
  font-weight: 400;
}

.search-entity-card :deep(.page-toolbar) {
  margin-bottom: 12px;
}

/* 失败提示条：与工具条 / 表格保持统一的 12px 垂直节奏 */
.search-failure-alert {
  margin-bottom: 12px;
}

/* 站点名 + 失败原因是用户内容，长错误信息允许在任意位置折行，避免撑破提示条 */
.search-failure-alert__list {
  overflow-wrap: anywhere;
}

.search-entity-table-wrap :deep(.ant-table-title) {
  padding-inline: 0;
  background: transparent;
}

.search-entity-table-wrap :deep(.ant-table-title + .ant-table-container) {
  border-top: 1px solid var(--ptd-border, rgba(5, 5, 5, 0.08));
}

@media (max-width: 599px) {
  .search-status {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
  }

  .search-status__main {
    gap: 6px 8px;
  }

  .search-status__overview-label {
    display: none;
  }
}

.search-entity-table-title > :last-child {
  justify-content: flex-end;
}

.search-entity-table-wrap {
  padding-top: 8px;
}

.display-preferences-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-width: 180px;
}

.search-cross-seed-alert {
  margin-bottom: 8px;
}

.search-entity-crosscheck-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}

.search-entity-crosscheck-tag {
  margin-inline-end: 0;
  font-size: 11px;
  line-height: 18px;
}
</style>
