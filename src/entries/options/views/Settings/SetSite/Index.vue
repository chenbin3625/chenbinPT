<script setup lang="ts">
import {
  AimOutlined,
  ApiOutlined,
  CloseCircleFilled,
  DeleteOutlined,
  EditOutlined,
  ExportOutlined,
  FilterOutlined,
  MinusOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  ScanOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  ToolOutlined,
} from "@ant-design/icons-vue";
import { get } from "es-toolkit/compat";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { NO_IMAGE, type TSiteID } from "@ptd/site";
import { siteMetadataIndex } from "@ptd/site/metadataIndex";
import type { DataTableHeader } from "@/options/types/dataTable.ts";

import { sendMessage } from "@/messages.ts";
import { useConfigStore } from "@/options/stores/config.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import { useTableCustomFilter } from "@/options/directives/useAdvanceFilter.ts";
import { cycleKeywordFilterState } from "@/options/views/Overview/DownloadHistory/advanceFilter.ts";
import { resolveColor } from "@/shared/colors.ts";
import { useStoreHydrating } from "@/options/composables/useStoreHydrating.ts";
import {
  applyTableActionColumn,
  useTableActionColumnLayout,
  useMainTableSticky,
} from "@/options/views/Overview/utils/antdTable.ts";

import AddDialog from "./AddDialog.vue";
import EditDialog from "./EditDialog.vue";
import EditSearchEntryList from "./EditSearchEntryList.vue";
import OneClickImportDialog from "./OneClickImportDialog.vue";
import RebuildMapDialog from "./RebuildMapDialog.vue";
import SortIndexMoveButton from "./SortIndexMoveButton.vue";
import CustomSiteDialog from "./CustomSiteDialog.vue";
import BatchEditDialog from "./BatchEditDialog.vue";
import DomainSpeedTestDialog from "./DomainSpeedTestDialog.vue";
import SiteFavicon from "@/options/components/SiteFavicon/Index.vue";
import DeleteDialog from "@/options/components/DeleteDialog.vue";
import NavButton from "@/options/components/NavButton.vue";
import NoDataPlaceholder from "@/options/components/NoDataPlaceholder.vue";

// 数据来源
import { allAddedSiteInfo, type ISiteTableItem } from "./utils.ts";

// 页面级表格表头吸顶（滚动容器是 #ptd-main，见 useMainTableSticky 的说明）
const mainTableSticky = useMainTableSticky();

const { t } = useI18n();

const configStore = useConfigStore();
const runtimeStore = useRuntimeStore();
const metadataStore = useMetadataStore();

const infoIconColor = resolveColor("info");

/**
 * 「获取个人信息」开关旁常驻问号图标的提示文案。
 */
function userInfoSwitchHint(item: ISiteTableItem): string {
  if (item.metadata.isDead) return t("SetSite.common.siteDead");
  if (item.userConfig.isOffline) return t("SetSite.common.siteOffline");
  if (!item.metadata.hasUserInfo) return t("SetSite.common.noUserInfo");
  return t("SetSite.common.allowQueryUserInfoHint");
}

// metadata store 从 chrome.storage 的异步水合期间不能把「空」当最终结果渲染
const isStoreHydrating = useStoreHydrating(metadataStore);

const showAddDialog = ref<boolean>(false);
const showEditDialog = ref<boolean>(false);
const showDeleteDialog = ref<boolean>(false);
const showOneClickImportDialog = ref<boolean>(false);
const showRebuildMapDialog = ref<boolean>(false);
const showCustomSiteDialog = ref<boolean>(false);
const customSiteEditId = ref<string | null>(null);
const showBatchEditDialog = ref<boolean>(false);
const showDomainSpeedTestDialog = ref<boolean>(false);
const speedTestSiteIds = ref<TSiteID[]>([]);

function openCreateCustomSite() {
  customSiteEditId.value = null;
  showCustomSiteDialog.value = true;
}

function openDomainSpeedTest(siteIds?: TSiteID[]) {
  speedTestSiteIds.value = siteIds ? [...siteIds] : [...tableSelected.value];
  showDomainSpeedTestDialog.value = true;
}

/** 站点展示名：用户自定义名称优先于站点定义名称（名称列被截断时 tooltip 也用它） */
function siteDisplayName(record: ISiteTableItem) {
  return record.userConfig?.merge?.name ?? record.metadata?.name ?? record.id;
}

const tableHeader = computed(() => {
  const baseHeaders: DataTableHeader[] = [
    // site favicon
    { title: "№", key: "userConfig.sortIndex", align: "center" },
    { title: t("SetSite.common.name"), key: "name", align: "left", sortable: false },
    {
      title: t("SetSite.common.groups"),
      key: "groups",
      align: "left",
      sortable: false,
      minWidth: "6rem",
    },
    { title: t("SetSite.common.url"), key: "url", align: "start", sortable: false },
    { title: t("SetSite.common.isOffline"), key: "userConfig.isOffline", align: "center" },
    { title: t("SetSite.common.allowSearch"), key: "userConfig.allowSearch", align: "center" },
    {
      title: t("SetSite.common.allowQueryUserInfo"),
      key: "userConfig.allowQueryUserInfo",
      align: "center",
    },
  ];
  if (configStore.contentScript.enabled && configStore.contentScript.allowExceptionSites) {
    baseHeaders.push({
      title: t("SetSite.common.allowContentScript"),
      key: "userConfig.allowContentScript",
      align: "center",
    });
  }

  return [
    ...baseHeaders,
    { title: t("common.action"), key: "action", align: "center", sortable: false },
  ] as DataTableHeader[];
});
/** 本表原先没有 `:scroll`：只在「固定操作列」打开时补 `scroll.x`，否则 antd 的 fixed 不生效 */
const { rowSelectionFixed, scroll } = useTableActionColumnLayout();

const booleanUserConfigKeywords = ["isOffline", "allowSearch", "allowQueryUserInfo"];

const {
  tableWaitFilterRef,
  tableFilterRef,
  tableFilterFn,
  advanceFilterDictRef,
  buildFilterDictFn,
  updateTableFilterValueFn,
} = useTableCustomFilter<ISiteTableItem>({
  parseOptions: {
    keywords: ["id", ...booleanUserConfigKeywords.map((x) => `userConfig.${x}`), "userConfig.groups"],
  },
  titleFields: ["metadata.name", "metadata.urls", "userConfig.merge.name", "userConfig.url"],
  format: {
    ...Object.fromEntries(booleanUserConfigKeywords.map((x) => [`userConfig.${x}`, "boolean"])),
  },
});

const tableSelected = ref<TSiteID[]>([]);

const columns = computed(() => {
  const multiSort = configStore.enableTableMultiSort;
  const sortBy = configStore.tableBehavior.SetSite.sortBy ?? [];
  const mappedColumns = tableHeader.value.map((header) => {
    const key = String(header.key);
    const sortItem = sortBy.find((item) => item.key === key);
    const compare = (a: Record<string, any>, b: Record<string, any>) => {
      const left = get(a, key);
      const right = get(b, key);
      if (typeof left === "number" && typeof right === "number") return left - right;
      return String(left ?? "").localeCompare(String(right ?? ""));
    };
    const order = String(sortItem?.order ?? "");
    return {
      align:
        header.align === "end" || header.align === "right"
          ? ("right" as const)
          : header.align === "start" || header.align === "left"
            ? ("left" as const)
            : ("center" as const),
      dataIndex: key,
      key,
      ...(header.minWidth !== undefined ? { minWidth: header.minWidth } : {}),
      sorter: header.sortable === false ? false : multiSort ? { compare, multiple: 1 } : compare,
      sortOrder: sortItem ? (order === "desc" || order === "descend" ? "descend" : "ascend") : undefined,
      title: header.title,
    };
  });

  // 操作列位置 / 固定（#1598）：在最终 antd column 列表上调用，避免 map 丢弃 fixed
  return applyTableActionColumn(mappedColumns);
});

const dataSource = computed(() =>
  (allAddedSiteInfo.value ?? []).filter((item) => tableFilterFn(undefined, tableFilterRef.value ?? "", { raw: item })),
);

const rowSelection = computed(() => ({
  selectedRowKeys: tableSelected.value,
  onChange: (keys: (string | number)[]) => {
    tableSelected.value = keys as TSiteID[];
  },
  // 操作列固定在行首时选择列也必须固定，保持固定列连续
  fixed: rowSelectionFixed.value,
}));

/**
 * P2-16：`configStore.tableBehavior.SetSite.itemsPerPage` 默认是 -1（即「全部」），
 * 会让首屏一次性渲染全部已添加站点（当前 300+ 行 × 每行若干开关/菜单）。
 * stores 不在本线修改范围内，这里在视图侧做本地兜底：非正数（-1/-2/非法值）时按 25 行分页。
 * 用户在前端选择具体页大小（5/10/25/50/100）时仍然写回 store 并生效。
 */
const DEFAULT_SET_SITE_ITEMS_PER_PAGE = 25;
const siteTableItemsPerPage = computed(() => {
  const configured = Number(configStore.tableBehavior.SetSite.itemsPerPage);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_SET_SITE_ITEMS_PER_PAGE;
});

const pagination = computed(() => ({
  pageSize: siteTableItemsPerPage.value,
  pageSizeOptions: ["5", "10", "25", "50", "100"],
  showSizeChanger: true,
}));

function onTableChange(tablePagination: { pageSize?: number }, _filters: unknown, sorter: any) {
  const sorters = (Array.isArray(sorter) ? sorter : [sorter])
    .filter((item) => item?.order)
    .map((item) => ({ key: item.columnKey || item.field, order: item.order === "ascend" ? "asc" : "desc" }));
  configStore.updateTableBehavior("SetSite", "sortBy", sorters);

  const nextSize = Number(tablePagination?.pageSize);
  if (Number.isFinite(nextSize) && nextSize !== Number(configStore.tableBehavior.SetSite.itemsPerPage)) {
    configStore.updateTableBehavior("SetSite", "itemsPerPage", nextSize);
  }
}

// 工具栏筛选菜单：点击菜单内容（非复选框）时关闭，与迁移前 PtdMenu 的 close-on-content-click 一致
const filterMenuOpen = ref(false);

function closeFilterMenu() {
  filterMenuOpen.value = false;
}

function cycleFilterValue(filterKey: string, value: string) {
  const state = advanceFilterDictRef.value[filterKey];
  if (!state) return;
  cycleKeywordFilterState(state as { required: string[]; exclude: string[] }, value);
  updateTableFilterValueFn();
}

function onBoolFilterCheck(keyword: string) {
  // 必须写入字符串 "1"：format 里的 boolean.build 是 (v) => (v ? "1" : "0")，
  // 写入 undefined 会被格式化成 "0"，查询变成「该字段为 false」，筛选结果与勾选状态相反。
  cycleFilterValue(`userConfig.${keyword}`, "1");
}

function onGroupFilterCheck(groupName: string) {
  cycleFilterValue("userConfig.groups", groupName);
}

const toEditId = ref<TSiteID | null>("");
function editSite(siteId: TSiteID) {
  if (metadataStore.customSites?.[siteId]) {
    customSiteEditId.value = siteId;
    showCustomSiteDialog.value = true;
    return;
  }
  toEditId.value = siteId;
  showEditDialog.value = true;
}

const toDeleteIds = ref<TSiteID[]>([]);
function deleteSite(siteId: TSiteID[]) {
  toDeleteIds.value = siteId;
  showDeleteDialog.value = true;
}

async function confirmDeleteSite(siteId: TSiteID) {
  if (metadataStore.customSites?.[siteId]) {
    return await metadataStore.removeCustomSite(siteId);
  }
  return await metadataStore.removeSite(siteId);
}

/**
 * F2-N6：删除后清理选中项。ant-design-vue 的受控 rowSelection 不会因 dataSource 变化自动剔除
 * 已不存在的 key，否则「移除」按钮保持可用、删除弹窗继续显示已删的站点、批量刷新图标还会逐个失败。
 * 按「store 里是否还存在」过滤，而不是按本次删除的 id（删除可能部分失败）。
 */
function pruneTableSelected() {
  tableSelected.value = tableSelected.value.filter((siteId) => !!metadataStore.sites[siteId]);
}

const isFaviconFlushing = ref(false);
async function flushSiteFavicon(siteId: TSiteID | TSiteID[]) {
  const siteIds = Array.isArray(siteId) ? siteId : [siteId];
  if (siteIds.length === 0 || isFaviconFlushing.value) return;

  isFaviconFlushing.value = true;
  let successCount = 0;
  let failedCount = 0;
  try {
    // 逐个串行刷新，避免一次选中数百个站点时对站点服务器造成瞬时压力
    for (const id of siteIds) {
      try {
        // offscreen 侧取不到图标时会返回默认占位图（NO_IMAGE），据此判定单个站点是否刷新成功
        const favicon = await sendMessage("getSiteFavicon", { site: id, flush: true });
        if (favicon && favicon !== NO_IMAGE) {
          successCount++;
        } else {
          failedCount++;
        }
      } catch {
        failedCount++;
      }
    }
  } finally {
    isFaviconFlushing.value = false;
  }

  // V-20：按实际成功数提示（原实现无论是否失败都报成功，且按钮因 loading 从未置位而可反复点击）
  if (failedCount === 0) {
    runtimeStore.showSnackbar(t("SetSite.index.flushFaviconFinish"), { color: "success" });
  } else {
    runtimeStore.showSnackbar(t("SetSite.index.flushFaviconPartial", { success: successCount, failed: failedCount }), {
      color: successCount > 0 ? "warning" : "error",
    });
  }
}

// 站点 id 列表（按优先级降序排列，与表格中按 userConfig.sortIndex 排序时的顺序一致）
const orderedSiteIds = computed(() => metadataStore.getSortedAddedSites.map((x) => x.id));

// 表格排序中的优先级列：快捷排序只在排序包含优先级时才有意义，否则改优先级不会让行移动
// （多列排序时只要排序里带了优先级即可，不要求它排在第一列）
const sortIndexSortBy = computed(() =>
  (configStore.tableBehavior.SetSite.sortBy ?? []).find((sortBy) => sortBy.key === "userConfig.sortIndex"),
);
const isSortBySortIndex = computed(() => sortIndexSortBy.value !== undefined);

// 优先级按升序排列时，视觉上的「上移/移至最前」对应优先级的下降，需要反转位置
const isSortIndexAsc = computed(() => sortIndexSortBy.value?.order === "asc");

type TSortIndexPosition = "up" | "down" | "top" | "bottom";
const reversedSortIndexPosition: Record<TSortIndexPosition, TSortIndexPosition> = {
  up: "down",
  down: "up",
  top: "bottom",
  bottom: "top",
};

function resolveSortIndexPosition(position: TSortIndexPosition): TSortIndexPosition {
  return isSortIndexAsc.value ? reversedSortIndexPosition[position] : position;
}

function canMoveSiteSortIndex(siteId: TSiteID, direction: "up" | "down") {
  if (!isSortBySortIndex.value) return false; // 未按优先级排序时禁用快捷排序
  const index = orderedSiteIds.value.indexOf(siteId);
  const position = resolveSortIndexPosition(direction);
  return position === "up" ? index > 0 : index !== -1 && index < orderedSiteIds.value.length - 1;
}

function sortIndexMoveTitle(direction: "up" | "down") {
  if (!isSortBySortIndex.value) return t("SetSite.index.table.moveNeedSortIndex");
  return direction === "up" ? t("SetSite.index.table.moveUp") : t("SetSite.index.table.moveDown");
}

async function moveSiteSortIndex(siteId: TSiteID, position: TSortIndexPosition) {
  const isRedistributed = await metadataStore.moveSiteSortIndex(siteId, resolveSortIndexPosition(position));
  if (isRedistributed) {
    runtimeStore.showSnackbar(t("SetSite.index.sortIndexRedistributed"), { color: "info" });
  }
}

/** V-21：该关键字当前是否以「排除」形式参与筛选（勾选之外还需要展示的第三种状态） */
function isKeywordExcluded(filterKey: string, value: unknown): boolean {
  const exclude: unknown[] = advanceFilterDictRef.value[filterKey]?.exclude ?? [];
  return exclude.includes(value);
}
</script>

<template>
  <a-card class="ptd-settings-card">
    <template #title>
      <a-flex class="page-toolbar" align="center" :gap="8">
        <NavButton :text="t('common.btn.add')" color="success" :icon="PlusOutlined" @click="showAddDialog = true" />

        <NavButton :text="t('SetSite.custom.btn')" color="primary" :icon="ApiOutlined" @click="openCreateCustomSite" />

        <NavButton
          :disabled="tableSelected.length === 0"
          :text="t('SetSite.batchEdit.btn')"
          color="info"
          :icon="EditOutlined"
          @click="showBatchEditDialog = true"
        />

        <NavButton
          :disabled="tableSelected.length === 0"
          :text="t('common.remove')"
          color="error"
          :icon="MinusOutlined"
          @click="deleteSite(tableSelected)"
        />

        <a-divider style="margin-inline: 8px" type="vertical" />

        <NavButton
          color="info"
          :icon="AimOutlined"
          :text="t('SetSite.index.oneClickImport')"
          @click="() => (showOneClickImportDialog = true)"
        />

        <NavButton
          color="warning"
          :icon="ThunderboltOutlined"
          :text="t('SetSite.speedTest.btn')"
          @click="() => openDomainSpeedTest()"
        />

        <a-divider style="margin-inline: 8px" type="vertical" />

        <NavButton
          :disabled="tableSelected.length === 0"
          :loading="isFaviconFlushing"
          :text="t('SetSite.index.table.flushFavicon')"
          color="indigo"
          :icon="ScanOutlined"
          @click="() => flushSiteFavicon(tableSelected)"
        />

        <NavButton
          :text="t('SetSite.index.reBuildMap')"
          color="indigo"
          :icon="ToolOutlined"
          @click="showRebuildMapDialog = true"
        />

        <div style="flex: 1 1 auto; min-width: 8px" />
        <a-input
          v-model:value="tableWaitFilterRef"
          allow-clear
          :placeholder="t('common.search')"
          style="max-width: 500px"
        >
          <template #prefix>
            <a-popover v-model:open="filterMenuOpen" :trigger="['click']" placement="bottomLeft">
              <template #content>
                <div style="min-width: 180px" @click="closeFilterMenu">
                  <a-checkbox
                    v-for="keyword in booleanUserConfigKeywords"
                    :key="keyword"
                    :checked="Boolean(advanceFilterDictRef[`userConfig.${keyword}`]?.required?.includes('1'))"
                    :indeterminate="isKeywordExcluded(`userConfig.${keyword}`, '1')"
                    style="display: block"
                    @change="() => onBoolFilterCheck(keyword)"
                    @click.stop
                  >
                    {{ t(`SetSite.common.${keyword}`) }}
                  </a-checkbox>

                  <a-divider style="margin: 8px 0" />

                  <div style="margin: 8px">{{ t("SetSite.common.groups") }}</div>
                  <a-checkbox
                    v-for="(item, index) in metadataStore.getSitesGroupData"
                    :key="index"
                    :checked="Boolean(advanceFilterDictRef['userConfig.groups']?.required?.includes(String(index)))"
                    :indeterminate="isKeywordExcluded('userConfig.groups', String(index))"
                    style="display: block; padding-right: 24px"
                    @change="() => onGroupFilterCheck(String(index))"
                    @click.stop
                  >
                    {{ index }} ({{ item.length }})
                  </a-checkbox>
                </div>
              </template>
              <!-- 打开筛选面板时以当前筛选串重建字典：直接传空串会把手输关键词从字典里抹掉，
                   之后勾选任一快捷筛选项会用空字典覆盖输入框。 -->
              <FilterOutlined style="cursor: pointer" @click="buildFilterDictFn(tableWaitFilterRef)" />
            </a-popover>
          </template>
          <template #suffix>
            <SearchOutlined style="opacity: 0.45" />
          </template>
          <template #clearIcon>
            <CloseCircleFilled @click="buildFilterDictFn('')" />
          </template>
        </a-input>
      </a-flex>
    </template>

    <a-table
      :sticky="mainTableSticky"
      class="table-stripe table-header-no-wrap"
      :columns="columns"
      :data-source="dataSource"
      :loading="isStoreHydrating"
      :pagination="pagination"
      :row-key="(record: ISiteTableItem) => record.id"
      :row-selection="rowSelection"
      :scroll="scroll"
      @change="onTableChange"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'userConfig.sortIndex'">
          <div style="display: flex; justify-content: center">
            <SiteFavicon :site-id="record.id" :size="20" />
          </div>
        </template>

        <template v-else-if="column.key === 'name'">
          <a-tooltip v-if="record.metadata.description" :overlay-style="{ maxWidth: '400px' }">
            <template #title>
              <div>{{ siteDisplayName(record) }}</div>
              <span v-if="typeof record.metadata.description === 'string'">{{ record.metadata.description }}</span>
              <div v-else>
                <div v-for="text in record.metadata.description" :key="text">{{ text }}</div>
              </div>
            </template>
            <span class="ptd-cell-ellipsis" style="max-width: 11rem">{{ siteDisplayName(record) }}</span>
          </a-tooltip>
          <span v-else class="ptd-cell-ellipsis" style="max-width: 11rem" :title="siteDisplayName(record)">{{
            siteDisplayName(record)
          }}</span>
        </template>

        <template v-else-if="column.key === 'groups'">
          <span class="ptd-cell-ellipsis" style="max-width: 10rem" :title="(record.userConfig.groups ?? []).join(', ')">
            {{ (record.userConfig.groups ?? []).join(", ") }}
          </span>
        </template>

        <template v-else-if="column.key === 'url'">
          <span
            class="ptd-cell-ellipsis"
            style="max-width: 14rem"
            :title="record.userConfig?.url ?? record.metadata?.urls?.[0]"
          >
            <a-typography-link
              :href="record.userConfig?.url ?? record.metadata?.urls?.[0]"
              rel="noopener noreferrer nofollow"
              target="_blank"
            >
              {{ record.userConfig?.url ?? record.metadata?.urls?.[0] }}
              <ExportOutlined class="ptd-icon-sm" />
            </a-typography-link>
          </span>
        </template>

        <template v-else-if="column.key === 'userConfig.isOffline'">
          <a-switch
            v-model:checked="record.userConfig.isOffline"
            class="table-switch-btn"
            :disabled="record.metadata.isDead"
            @change="(v: boolean) => metadataStore.simplePatch('sites', record.id, 'isOffline', v)"
          />
        </template>

        <template v-else-if="column.key === 'userConfig.allowSearch'">
          <a-switch
            v-model:checked="record.userConfig.allowSearch"
            class="table-switch-btn"
            :disabled="record.metadata.isDead || record.userConfig.isOffline || !record.metadata.hasSearch"
            @change="(v: boolean) => metadataStore.simplePatch('sites', record.id, 'allowSearch', v)"
          />
        </template>

        <template v-else-if="column.key === 'userConfig.allowQueryUserInfo'">
          <a-flex align="center" justify="center" :gap="4">
            <a-switch
              :checked="record.metadata.hasUserInfo ? record.userConfig.allowQueryUserInfo : false"
              class="table-switch-btn"
              :disabled="record.metadata.isDead || record.userConfig.isOffline || !record.metadata.hasUserInfo"
              @change="(v: boolean) => metadataStore.simplePatch('sites', record.id, 'allowQueryUserInfo', v)"
            />
            <!-- 常驻小问号：禁用态的 a-switch 不保证触发 hover，所以提示挂在图标上 -->
            <a-tooltip :title="userInfoSwitchHint(record)" placement="top" :overlay-style="{ maxWidth: '400px' }">
              <QuestionCircleOutlined :style="{ color: infoIconColor, cursor: 'help' }" />
            </a-tooltip>
          </a-flex>
        </template>

        <template v-else-if="column.key === 'userConfig.allowContentScript'">
          <a-switch
            v-model:checked="record.userConfig.allowContentScript"
            class="table-switch-btn"
            :disabled="record.metadata.isDead || record.userConfig.isOffline"
            @change="(v: boolean) => metadataStore.simplePatch('sites', record.id, 'allowContentScript', v)"
          />
        </template>

        <template v-else-if="column.key === 'action'">
          <a-button-group class="table-action">
            <!-- 站点信息编辑 -->
            <a-tooltip :title="t('common.edit')">
              <a-button
                :disabled="
                  record.metadata.isDead || (!siteMetadataIndex[record.id] && !metadataStore.customSites?.[record.id])
                "
                size="small"
                @click="() => editSite(record.id)"
              >
                <template #icon>
                  <EditOutlined />
                </template>
              </a-button>
            </a-tooltip>

            <!-- 多域名连通性测速 -->
            <a-tooltip v-if="(record.metadata.urls?.length ?? 0) > 1" :title="t('SetSite.speedTest.btn')">
              <a-button :disabled="record.metadata.isDead" size="small" @click="() => openDomainSpeedTest([record.id])">
                <template #icon>
                  <ThunderboltOutlined />
                </template>
              </a-button>
            </a-tooltip>

            <!-- 默认站点搜索入口编辑（只有配置了 siteMetadata.searchEntry 的站点才支持该设置） -->
            <a-popover :trigger="['click']" placement="bottom">
              <template #content>
                <EditSearchEntryList :item="record" />
              </template>
              <a-button
                :disabled="record.metadata.isDead || !record.metadata.searchEntries"
                :title="t('SetSite.index.table.searchEntries')"
                size="small"
              >
                <SearchOutlined />
              </a-button>
            </a-popover>

            <!-- 站点排序（短按：与相邻站点交换位置；长按：移至最前/最后，均要求表格按优先级排序） -->
            <SortIndexMoveButton
              direction="up"
              :disabled="!canMoveSiteSortIndex(record.id, 'up')"
              :title="sortIndexMoveTitle('up')"
              @move="(position) => moveSiteSortIndex(record.id, position)"
            />
            <SortIndexMoveButton
              direction="down"
              :disabled="!canMoveSiteSortIndex(record.id, 'down')"
              :title="sortIndexMoveTitle('down')"
              @move="(position) => moveSiteSortIndex(record.id, position)"
            />

            <a-tooltip :title="t('SetSite.index.table.flushFavicon')">
              <a-button
                :disabled="record.metadata.isDead"
                :loading="isFaviconFlushing"
                size="small"
                @click="() => flushSiteFavicon(record.id)"
              >
                <template #icon>
                  <ScanOutlined />
                </template>
              </a-button>
            </a-tooltip>

            <a-tooltip :title="t('common.remove')">
              <a-button danger size="small" @click="() => deleteSite([record.id])">
                <template #icon>
                  <DeleteOutlined />
                </template>
              </a-button>
            </a-tooltip>
          </a-button-group>
        </template>
      </template>

      <!-- 无任何已添加站点时的空状态占位 -->
      <template #emptyText>
        <NoDataPlaceholder compact />
      </template>
    </a-table>
  </a-card>

  <AddDialog v-model="showAddDialog" />
  <DeleteDialog
    v-model="showDeleteDialog"
    :to-delete-ids="toDeleteIds"
    :confirm-delete="confirmDeleteSite"
    @all-delete="pruneTableSelected"
  />
  <EditDialog v-model="showEditDialog" :site-id="toEditId!" />
  <OneClickImportDialog v-model="showOneClickImportDialog" />
  <RebuildMapDialog v-model="showRebuildMapDialog" />
  <CustomSiteDialog v-model="showCustomSiteDialog" :edit-site-id="customSiteEditId" />
  <BatchEditDialog v-model="showBatchEditDialog" :site-ids="tableSelected" />
  <DomainSpeedTestDialog v-model="showDomainSpeedTestDialog" :site-ids="speedTestSiteIds" />
</template>
