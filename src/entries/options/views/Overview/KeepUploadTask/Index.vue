<script setup lang="ts">
import {
  ArrowUpOutlined,
  ClearOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  NumberOutlined,
  SearchOutlined,
} from "@ant-design/icons-vue";
import { computed, ref, onMounted, shallowRef } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import type { CAddTorrentOptions } from "@ptd/downloader";
import { datePathTemplateVars, expandPathTemplate } from "@ptd/downloader/utils/pathTemplate.ts";

import type { IKeepUploadTask, TKeepUploadTaskKey } from "@/shared/types.ts";
import { sendMessage } from "@/messages.ts";
import { formatDateTimeForTable, formatSize, sanitizeDynamicReplaceValue } from "@/options/utils.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";
import { useConfigStore } from "@/options/stores/config.ts";
import type { DataTableHeader } from "@/options/types/dataTable.ts";

import NavButton from "@/options/components/NavButton.vue";
import SiteFavicon from "@/options/components/SiteFavicon/Index.vue";
import { confirmModal } from "../utils/antdConfirm.ts";
import {
  applyTableActionColumn,
  toAntdColumns,
  toPagination,
  toSortBy,
  useTableActionColumnLayout,
  useMainTableSticky,
} from "../utils/antdTable.ts";
import NoDataPlaceholder from "@/options/components/NoDataPlaceholder.vue";
import ToolbarActions, { type ToolbarAction } from "@/options/components/ToolbarActions.vue";
import { summarizeKeepUploadSendOutcomes, type TKeepUploadSendOutcome } from "./utils.ts";

// 页面级表格表头吸顶（滚动容器是 #ptd-main，见 useMainTableSticky 的说明）
const mainTableSticky = useMainTableSticky();

const { t } = useI18n();
const runtimeStore = useRuntimeStore();
const metadataStore = useMetadataStore();
const configStore = useConfigStore();
const router = useRouter();

// 任务列表只整体替换（加载 / 过滤 / 清空），无元素级就地修改，用 shallowRef 省去深层代理
const tasks = shallowRef<IKeepUploadTask[]>([]);
// 数据表格设置了 row-key="id"，因此 selectedTasks 中保存的是任务ID（TKeepUploadTaskKey）而非任务对象
const selectedTasks = ref<TKeepUploadTaskKey[]>([]);
const expanded = ref<string[]>([]);
const loading = ref(false);

// 排序 / 分页与其它列表页一致：走共享的 toAntdColumns / toPagination，并持久化到 tableBehavior.KeepUploadTask
const tableHeader: DataTableHeader[] = [
  { title: t("KeepUploadTask.table.site"), key: "site", align: "center", sortable: false },
  { title: t("KeepUploadTask.table.title"), key: "title", align: "start" },
  { title: t("KeepUploadTask.table.size"), key: "size", align: "end" },
  { title: t("KeepUploadTask.table.count"), key: "count", align: "center" },
  { title: t("KeepUploadTask.table.time"), key: "time", align: "center" },
  { title: t("common.action"), key: "action", align: "center", sortable: false },
];

const columns = computed(() =>
  // 操作列位置 / 固定（#1598）：antd 的展开列固定插在行首，所以这里不需要像上游那样把展开列
  // push 到表头末尾；反过来，操作列固定到行首时展开列要一起固定（模板里 expand-fixed）。
  applyTableActionColumn(
    toAntdColumns(tableHeader, {
      sortBy: configStore.tableBehavior.KeepUploadTask?.sortBy,
      multiSort: configStore.enableTableMultiSort,
    }).map((column) =>
      // 「种子数」不是任务上的字段（由 items.length 得出），按它排序需要单独的比较函数
      column.key === "count" && column.sorter
        ? {
            ...column,
            sorter: {
              ...column.sorter,
              compare: (a: IKeepUploadTask, b: IKeepUploadTask) => a.items.length - b.items.length,
            },
          }
        : column,
    ),
  ),
);
// 操作列固定在行首时，展开列 / 选择列要一起固定在左侧，保持固定列连续
const { rowSelectionFixed, expandFixed } = useTableActionColumnLayout();

const tablePagination = computed(() =>
  toPagination(
    configStore.tableBehavior.KeepUploadTask?.itemsPerPage ?? 10,
    (v) => configStore.updateTableBehavior("KeepUploadTask", "itemsPerPage", v),
    { allowUnpaginated: false },
  ),
);

/**
 * 工具条次操作：只有「清空全部」。
 * 「删除所选」跟随选中状态、是批量主操作，留在 #primary 常显；清空全部是破坏性低频操作，
 * 窄屏收进「更多」，避免和删除所选并排时误触。
 */
const toolbarItems = computed<ToolbarAction[]>(() => [
  {
    key: "clearAll",
    label: t("KeepUploadTask.clearAll"),
    icon: ClearOutlined,
    danger: true,
    disabled: tasks.value.length === 0,
  },
]);

function onToolbarAction(key: string) {
  if (key === "clearAll") void clearAllTasks();
}

function onTableChange(_pagination: unknown, _filters: unknown, sorter: unknown) {
  configStore.updateTableBehavior("KeepUploadTask", "sortBy", toSortBy(sorter as never));
}

function onSelectionChange(keys: TKeepUploadTaskKey[]) {
  selectedTasks.value = keys;
}

function onExpandedChange(keys: string[]) {
  expanded.value = keys;
}

async function loadTasks() {
  loading.value = true;
  try {
    tasks.value = await sendMessage("getKeepUploadTasks", undefined);
  } catch (e) {
    console.error("Failed to load keep upload tasks:", e);
    tasks.value = [];
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  loadTasks();
});

async function deleteTask(task: IKeepUploadTask) {
  if (!(await confirmModal(t("KeepUploadTask.deleteConfirm")))) return;

  try {
    await sendMessage("deleteKeepUploadTask", task.id);
    tasks.value = tasks.value.filter((t) => t.id !== task.id);
    // N13：删掉的任务必须从选中集合里移除，否则「删除所选」仍高亮、还会对不存在的 id 再发删除消息
    selectedTasks.value = selectedTasks.value.filter((id) => id !== task.id);
    runtimeStore.showSnackbar(t("KeepUploadTask.deleteSuccess"), { color: "success" });
  } catch (e) {
    runtimeStore.showSnackbar(t("KeepUploadTask.deleteError"), { color: "error" });
  }
}

async function deleteSelectedTasks() {
  if (selectedTasks.value.length === 0) return;
  if (!(await confirmModal(t("KeepUploadTask.deleteSelectedConfirm", { count: selectedTasks.value.length })))) return;

  // N13：逐项删除并收集结果。原先顺序 await，中途失败会让「已删掉的记录仍留在列表里」，
  // 内存与存储不一致；这里按实际成功集合更新列表，失败项保留并继续选中，方便重试。
  const targetIds = [...selectedTasks.value];
  const results = await Promise.allSettled(targetIds.map((taskId) => sendMessage("deleteKeepUploadTask", taskId)));
  const deletedIds = targetIds.filter((_, index) => results[index]?.status === "fulfilled");
  const failedIds = targetIds.filter((taskId) => !deletedIds.includes(taskId));

  if (deletedIds.length > 0) {
    const deletedSet = new Set(deletedIds);
    tasks.value = tasks.value.filter((t) => !deletedSet.has(t.id));
    expanded.value = expanded.value.filter((key) => !deletedSet.has(key as TKeepUploadTaskKey));
  }
  selectedTasks.value = failedIds;

  if (failedIds.length === 0) {
    runtimeStore.showSnackbar(t("KeepUploadTask.deleteSuccess"), { color: "success" });
  } else {
    runtimeStore.showSnackbar(t("KeepUploadTask.deleteError"), { color: deletedIds.length > 0 ? "warning" : "error" });
  }
}

async function clearAllTasks() {
  if (!(await confirmModal(t("KeepUploadTask.clearConfirm")))) return;

  try {
    await sendMessage("clearKeepUploadTasks", undefined);
    tasks.value = [];
    // N13：清空后选中集合与展开态也要复位，否则「删除所选」按钮仍可点、指向已不存在的任务
    selectedTasks.value = [];
    expanded.value = [];
    runtimeStore.showSnackbar(t("KeepUploadTask.clearSuccess"), { color: "success" });
  } catch (e) {
    runtimeStore.showSnackbar(t("KeepUploadTask.clearError"), { color: "error" });
  }
}

// 发送种子到下载器
async function sendTorrentsToDownloader(task: IKeepUploadTask, items: IKeepUploadTask["items"]) {
  if (items.length === 0) return;

  const downloader = metadataStore.downloaders[task.downloadOptions.downloaderId];
  if (!downloader) {
    runtimeStore.showSnackbar(t("KeepUploadTask.downloaderNotFound"), { color: "error" });
    return;
  }

  const outcomes: TKeepUploadSendOutcome[] = [];

  const normalizeReason = (reason: string): string => {
    const trimmed = reason.trim();
    // qBittorrent 旧版 WebAPI 只回 "Fails."，换成可操作的提示
    return trimmed === "Fails." ? t("KeepUploadTask.qBittorrentLegacyFails") : trimmed;
  };

  // N11：逐项收集结果，某一项失败不能中止后续项（原先 `for + await` + 抛错，第 3 项失败会让 4~N 项
  // 根本不发送，用户重试时前 2 项又被重复推送）。
  for (const item of items) {
    try {
      const now = new Date();
      // OUI-4：替换值来自站点页面解析（标题/副标题/分类），会拼进下载器的 savePath / label。
      // 复用「发送到下载器」同一套路径安全化（Info8）：剥掉 `/`、`\`、`..`、控制字符与
      // Windows 非法字符，否则恶意/被污染的站点标题可让用户配置的下载目录被逃出。
      const replacements: Record<string, string> = {
        "torrent.title": sanitizeDynamicReplaceValue(item.title),
        "torrent.subTitle": sanitizeDynamicReplaceValue(item.subTitle ?? ""),
        "torrent.category": sanitizeDynamicReplaceValue(item.category ?? ""),
        "torrent.site": sanitizeDynamicReplaceValue(item.site),
        "torrent.siteName": sanitizeDynamicReplaceValue(await metadataStore.getSiteName(item.site)),
        ...datePathTemplateVars(now),
      };
      const addTorrentOptions: CAddTorrentOptions = {
        localDownload: true,
        // 与普通下载保持一致：是否暂停由下载器的“自动开始”设置决定。
        addAtPaused: !(downloader.feature?.DefaultAutoStart ?? true),
        savePath: task.downloadOptions.savePath || "",
        ...task.downloadOptions.addTorrentOptions,
      };

      for (const key of ["savePath", "label"] as const) {
        const value = addTorrentOptions[key];
        if (!value) continue;
        addTorrentOptions[key] = expandPathTemplate(value, replacements) ?? value;
      }

      const result = await sendMessage("downloadTorrent", {
        torrent: {
          id: item.id,
          site: item.site,
          title: item.title,
          subTitle: item.subTitle,
          link: item.url,
          // item.link 是详情页；下载链接为空时，后台需要它来动态解析真实下载地址。
          url: item.link,
          size: item.size,
        },
        downloaderId: task.downloadOptions.downloaderId,
        addTorrentOptions,
      });
      if (result?.downloadStatus === "failed") {
        outcomes.push({ status: "failed", reason: normalizeReason(result.errorMessage || item.title) });
      } else if (result?.downloadStatus === "pending") {
        // pending = 站点下载间隔未到，后台会排程稍后重发（offscreen/utils/download.ts），
        // 既不是「已发送成功」也不是「失败」，单独计数
        outcomes.push({ status: "pending" });
      } else {
        // DOWNLOADER-8：推送成功但下载器降级（部分设置未生效）时结果里是 warningMessage
        outcomes.push({ status: "success", warningMessage: result?.warningMessage });
      }
    } catch (e) {
      outcomes.push({ status: "failed", reason: normalizeReason(e instanceof Error ? e.message : String(e)) });
    }
  }

  const { succeeded, failed, pending, warned, firstFailureReason, firstWarningMessage } =
    summarizeKeepUploadSendOutcomes(outcomes);

  if (items.length === 1) {
    // D（REVIEW-FINDINGS options-2）：单条发送与批量路径对齐 —— pending（站点下载间隔未到）不是
    // 成功；warned（下载器降级、部分设置未生效）也必须提示，否则用户只看到绿色的「发送成功」。
    if (failed > 0) {
      runtimeStore.showSnackbar(t("KeepUploadTask.sendSingleErrorWithReason", { reason: firstFailureReason ?? "" }), {
        color: "error",
      });
    } else {
      let singleMessage = t("KeepUploadTask.sendSingleSuccess");
      if (pending > 0) {
        singleMessage += t("SentToDownloaderDialog.sendSummaryPending", { count: pending });
      }
      if (warned > 0) {
        singleMessage += t("SentToDownloaderDialog.sendSummaryWarning", { count: warned });
        if (firstWarningMessage) {
          singleMessage += ` (${t("DownloadHistory.detail.warningMessage")}: ${firstWarningMessage})`;
        }
      }
      runtimeStore.showSnackbar(singleMessage, {
        color: pending > 0 || warned > 0 ? "warning" : "success",
      });
    }
    return;
  }

  // L2（F1）：全部成功时用 KeepUploadTask 专用文案，不再借用「发送到下载器」的汇总 key；
  // 有 pending / warned / failed 时仍用带计数的汇总，便于用户判断下一步操作。
  if (failed === 0 && pending === 0 && warned === 0) {
    runtimeStore.showSnackbar(t("KeepUploadTask.sendSummary"), { color: "success" });
    return;
  }

  const pendingText = pending > 0 ? t("SentToDownloaderDialog.sendSummaryPending", { count: pending }) : "";
  const failedText = failed > 0 ? t("SentToDownloaderDialog.sendSummaryFailed", { count: failed }) : "";
  let summary = t("SentToDownloaderDialog.sendSummary", {
    success: succeeded,
    pending: pendingText,
    failed: failedText,
  });
  if (warned > 0) {
    summary += t("SentToDownloaderDialog.sendSummaryWarning", { count: warned });
    if (firstWarningMessage) {
      summary += ` (${t("DownloadHistory.detail.warningMessage")}: ${firstWarningMessage})`;
    }
  }
  if (firstFailureReason) {
    summary += ` (${t("DownloadHistory.detail.errorMessage")}: ${firstFailureReason})`;
  }
  runtimeStore.showSnackbar(summary, {
    color:
      failed === 0
        ? pending > 0 || warned > 0
          ? "warning"
          : "success"
        : succeeded > 0 || pending > 0
          ? "warning"
          : "error",
  });
}

// 设为基准种子（移动到第一位并更新存储）
async function setAsBaseTorrent(task: IKeepUploadTask, itemIndex: number) {
  if (itemIndex === 0) {
    return;
  }

  // N12：先构造新顺序并持久化，成功后才改内存 —— 原先先 splice/unshift 再 await，
  // 存储写入失败时内存顺序已经变了且不回滚，「发送基准种子」会以未持久化的顺序为准。
  const nextItems = [...task.items];
  const [item] = nextItems.splice(itemIndex, 1);
  nextItems.unshift(item);

  try {
    await sendMessage("updateKeepUploadTask", { ...task, items: nextItems });
    // 持久化成功后再更新内存；表格按 row-key 复用行，不需要 tableKey 整表重挂载
    // （重挂载会丢失展开行 / 滚动位置）。
    task.items = nextItems;
    runtimeStore.showSnackbar(t("KeepUploadTask.setBaseSuccess"), { color: "success" });
  } catch (e) {
    runtimeStore.showSnackbar(t("KeepUploadTask.setBaseError"), { color: "error" });
  }
}

// 发送基准种子到下载器
function sendBaseTorrent(task: IKeepUploadTask) {
  const items = task.items.slice(0, 1);
  sendTorrentsToDownloader(task, items);
}

// 发送其他种子到下载器
async function sendOtherTorrents(task: IKeepUploadTask) {
  if (task.items.length <= 1) return;
  if (!(await confirmModal(t("KeepUploadTask.sendConfirm", { count: task.items.length - 1 })))) return;
  const items = task.items.slice(1);
  sendTorrentsToDownloader(task, items);
}

// 发送所有种子到下载器
async function sendAllTorrents(task: IKeepUploadTask) {
  if (!(await confirmModal(t("KeepUploadTask.sendConfirm", { count: task.items.length })))) return;
  const items = task.items.slice(0);
  sendTorrentsToDownloader(task, items);
}

// 复制下载链接
async function copyLinksToClipboard(task: IKeepUploadTask) {
  // 部分任务项可能没有下载链接（校验时未能解析 link）：不能把它们当成空行复制，
  // 否则用户会得到一份夹杂空行的“成功”剪贴板内容。
  const urls = task.items
    .map((item) => (typeof item.url === "string" ? item.url.trim() : ""))
    .filter((url) => url.length > 0);
  if (urls.length === 0) {
    runtimeStore.showSnackbar(t("KeepUploadTask.copyError"), { color: "error" });
    return;
  }

  try {
    await navigator.clipboard.writeText(urls.join("\n"));
    runtimeStore.showSnackbar(t("KeepUploadTask.copySuccess", { count: urls.length }), { color: "success" });
  } catch (e) {
    runtimeStore.showSnackbar(t("KeepUploadTask.copyError"), { color: "error" });
  }
}
</script>

<template>
  <a-card>
    <!-- 与其它列表页一致的共享工具条（NavButton：窄屏只显示图标） -->
    <a-flex class="page-toolbar" align="center" :gap="8">
      <ToolbarActions :items="toolbarItems" @select="onToolbarAction">
        <template #primary>
          <NavButton
            :disabled="selectedTasks.length === 0"
            color="error"
            :icon="DeleteOutlined"
            :text="t('common.remove')"
            @click="deleteSelectedTasks"
          />
        </template>
      </ToolbarActions>
    </a-flex>

    <a-table
      :sticky="mainTableSticky"
      :columns="columns"
      :data-source="tasks"
      :loading="loading"
      :pagination="tablePagination"
      :row-key="'id'"
      :row-selection="{ selectedRowKeys: selectedTasks, onChange: onSelectionChange, fixed: rowSelectionFixed }"
      :expanded-row-keys="expanded"
      :expand-fixed="expandFixed"
      :scroll="{ x: 'max-content' }"
      class="table-stripe table-header-no-wrap"
      @change="onTableChange"
      @expanded-rows-change="onExpandedChange"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'site'">
          <div class="keep-upload__site">
            <SiteFavicon :site-id="record.items[0]?.site" :size="18" />
          </div>
        </template>

        <template v-else-if="column.key === 'title'">
          <div>
            <a-typography-link
              class="ptd-cell-ellipsis keep-upload__title"
              :href="record.items[0]?.link"
              target="_blank"
              rel="noopener noreferrer nofollow"
              :title="String(record.title ?? '')"
            >
              {{ record.title }}
            </a-typography-link>
            <div
              class="ptd-cell-ellipsis keep-upload__path"
              :title="`${t('KeepUploadTask.savePath')}${record.downloadOptions?.clientName} -> ${
                record.downloadOptions?.savePath || t('KeepUploadTask.defaultPath')
              }`"
            >
              {{ t("KeepUploadTask.savePath") }}{{ record.downloadOptions?.clientName }} ->
              {{ record.downloadOptions?.savePath || t("KeepUploadTask.defaultPath") }}
            </div>
            <div class="keep-upload__count">{{ t("KeepUploadTask.torrentCount") }}{{ record.items.length }}</div>
          </div>
        </template>

        <template v-else-if="column.key === 'size'">
          {{ formatSize(record.size) }}
        </template>

        <template v-else-if="column.key === 'count'">
          {{ record.items.length }}
        </template>

        <template v-else-if="column.key === 'time'">
          <span class="ptd-date-time">{{ formatDateTimeForTable(record.time) }}</span>
        </template>

        <!-- 操作列：与其它列表页一致的紧凑图标按钮组（.table-action） -->
        <template v-else-if="column.key === 'action'">
          <a-button-group class="table-action">
            <a-button
              :title="t('KeepUploadTask.sendBaseTorrent')"
              size="small"
              type="primary"
              @click="sendBaseTorrent(record)"
              ><template #icon><NumberOutlined /></template
            ></a-button>
            <a-button :title="t('KeepUploadTask.sendOtherTorrents')" size="small" @click="sendOtherTorrents(record)"
              ><template #icon><NumberOutlined /></template
            ></a-button>
            <a-button :title="t('KeepUploadTask.sendAllTorrents')" size="small" @click="sendAllTorrents(record)"
              ><template #icon><DownloadOutlined /></template
            ></a-button>
            <a-button :title="t('KeepUploadTask.copyLinks')" size="small" @click="copyLinksToClipboard(record)"
              ><template #icon><CopyOutlined /></template
            ></a-button>
            <a-button :title="t('common.remove')" danger size="small" @click="deleteTask(record)"
              ><template #icon><DeleteOutlined /></template
            ></a-button>
          </a-button-group>
        </template>
      </template>

      <!-- 注意：antd Table 的 expandedRowRender 外层已自带展开行容器，
           这里只能返回纯内容，禁止再包一层表格行（非法嵌套 + colspan 少算列，见 OV-13） -->
      <template #expandedRowRender="{ record }">
        <a-list size="small" :split="false">
          <!-- index 仍被下方 setAsBaseTorrent(record, index) 作为业务下标使用，故保留 -->
          <a-list-item v-for="(subItem, index) in record.items" :key="`${subItem.site}-${subItem.link}`">
            <a-list-item-meta>
              <template #avatar><SiteFavicon :site-id="subItem.site" :size="16" /></template>
              <template #title>
                <a-typography-link
                  class="ptd-cell-ellipsis keep-upload__sub-title"
                  :href="subItem.link"
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  :title="String(subItem.title ?? '')"
                >
                  {{ subItem.title }}
                </a-typography-link>
              </template>
              <template #description>
                {{ formatSize(subItem.size) }}, {{ t("KeepUploadTask.seeders") }}{{ subItem.seeders ?? "-" }},
                {{ t("KeepUploadTask.leechers") }}{{ subItem.leechers ?? "-" }}
              </template>
            </a-list-item-meta>
            <a-button
              :title="t('KeepUploadTask.setAsBaseTorrent')"
              type="link"
              size="small"
              @click="setAsBaseTorrent(record, Number(index))"
            >
              <ArrowUpOutlined />
            </a-button>
          </a-list-item>
        </a-list>
      </template>

      <template #emptyText>
        <NoDataPlaceholder compact :description="t('KeepUploadTask.emptyNotice')">
          <a-button v-if="tasks.length === 0 && !loading" type="primary" @click="router.push({ name: 'SearchEntity' })">
            <template #icon><SearchOutlined /></template>
            {{ t("common.search") }}
          </a-button>
        </NoDataPlaceholder>
      </template>
    </a-table>
  </a-card>

  <a-alert type="warning" show-icon class="keep-upload__warning">
    <template #description>
      <div>
        {{ t("KeepUploadTask.warning.title") }}
        <a-list size="small" :split="false">
          <a-list-item>{{ t("KeepUploadTask.warning.item1") }}</a-list-item>
          <a-list-item>{{ t("KeepUploadTask.warning.item2") }}</a-list-item>
          <a-list-item>{{ t("KeepUploadTask.warning.item3") }}</a-list-item>
        </a-list>
      </div>
    </template>
  </a-alert>
</template>

<style scoped>
/* 表格单元格 / 页尾提示的静态样式，收敛为语义类（不再散落行内） */
.keep-upload__site {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.keep-upload__title {
  max-width: 28rem;
  font-size: 16px;
}

.keep-upload__path {
  max-width: 28rem;
  font-size: var(--ptd-font-size-sm);
  color: var(--ptd-text-tertiary);
}

.keep-upload__count {
  font-size: var(--ptd-font-size-sm);
}

.keep-upload__sub-title {
  max-width: 48rem;
}

.keep-upload__warning {
  margin-top: 16px;
}
</style>
