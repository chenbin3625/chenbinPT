<script setup lang="ts">
import {
  ApiOutlined,
  BarChartOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExportOutlined,
  DeleteOutlined,
  EditOutlined,
  MinusOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons-vue";
import { get } from "es-toolkit/compat";
import { computed, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { DataTableHeader } from "@/options/types/dataTable.ts";
import { getMediaServer, getMediaServerIcon, type IMediaServerBaseConfig } from "@ptd/mediaServer";

import { useMetadataStore } from "@/options/stores/metadata.ts";
import { useConfigStore } from "@/options/stores/config.ts";
import {
  applyTableActionColumn,
  useTableActionColumnLayout,
  withEllipsisCell,
  useMainTableSticky,
} from "@/options/views/Overview/utils/antdTable.ts";
import { useStoreHydrating } from "@/options/composables/useStoreHydrating.ts";
import type { TMediaServerKey } from "@/shared/types.ts";

import AddDialog from "./AddDialog.vue";
import EditDialog from "./EditDialog.vue";
import OverviewDialog from "./OverviewDialog.vue";
import NavButton from "@/options/components/NavButton.vue";
import DeleteDialog from "@/options/components/DeleteDialog.vue";
import NoDataPlaceholder from "@/options/components/NoDataPlaceholder.vue";

// 页面级表格表头吸顶（滚动容器是 #ptd-main，见 useMainTableSticky 的说明）
const mainTableSticky = useMainTableSticky();

const { t } = useI18n();
const configStore = useConfigStore();
const metadataStore = useMetadataStore();

// 媒体服务器列表来自 metadata store，异步水合完成前不能把空列表当成「暂无数据」
const isStoreHydrating = useStoreHydrating(metadataStore);

const showAddDialog = ref<boolean>(false);
const showEditDialog = ref<boolean>(false);
const showDeleteDialog = ref<boolean>(false);

const fullTableHeader = [
  { title: t("common.type"), key: "type", align: "center" },
  { title: t("common.sortIndex"), key: "sortIndex", align: "center" },
  { title: t("SetDownloader.common.name"), key: "name", align: "start" },
  { title: t("SetDownloader.common.address"), key: "address", align: "start" },
  { title: t("SetMediaServer.Index.status"), key: "status", align: "center", sortable: false },
  { title: t("SetDownloader.index.table.enabled"), key: "enabled", align: "center" },
  { title: t("common.action"), key: "action", align: "center", sortable: false },
] as DataTableHeader[];
const tableSelected = ref<TMediaServerKey[]>([]);

/** 服务器状态列：逐台 ping 一次，记录是否可达与耗时（只在用户点击时检测，不随页面加载自动发请求） */
interface IMediaServerStatus {
  checking: boolean;
  tested: boolean;
  ok: boolean;
  ms?: number;
}

const statuses = reactive<Record<string, IMediaServerStatus>>({});
function statusOf(id: string): IMediaServerStatus {
  return statuses[id] ?? { checking: false, tested: false, ok: false };
}

async function checkStatus(mediaServer: IMediaServerBaseConfig) {
  const id = mediaServer.id!;
  statuses[id] = { ...statusOf(id), checking: true };
  const startedAt = Date.now();
  let ok = false;
  try {
    const client = await getMediaServer(mediaServer);
    ok = await client.ping();
  } catch {
    ok = false;
  } finally {
    statuses[id] = { checking: false, tested: true, ok, ms: Date.now() - startedAt };
  }
}

async function checkAllStatus() {
  await Promise.all(metadataStore.getMediaServers.map((mediaServer) => checkStatus(mediaServer)));
}

// 调研 C14 / C20：概览**按需生成** —— 只有在弹窗里确认风险后才去遍历整库并聚合
const showOverviewDialog = ref<boolean>(false);
const toOverviewMediaServerId = ref<TMediaServerKey | null>(null);
function overviewMediaServer(mediaServerId: TMediaServerKey) {
  toOverviewMediaServerId.value = mediaServerId;
  showOverviewDialog.value = true;
}

const columns = computed(() => {
  const multiSort = configStore.enableTableMultiSort;
  // 名称列走 antd 默认文本渲染，这里补上最大宽度限制（type/address/action 列由 #bodyCell 接管）
  const ellipsisMaxWidth: Record<string, string> = { name: "14rem", type: "6rem", enabled: "6rem" };
  // 操作列位置 / 固定（#1598）：手写 antd columns 的页面也走同一 helper，最后统一调整操作列
  return applyTableActionColumn(
    fullTableHeader.map((header) => {
      const key = String(header.key);
      const compare = (a: Record<string, any>, b: Record<string, any>) => {
        if (key === "sortIndex") return (a.sortIndex ?? 100) - (b.sortIndex ?? 100);
        const left = get(a, key);
        const right = get(b, key);
        if (typeof left === "number" && typeof right === "number") return left - right;
        return String(left ?? "").localeCompare(String(right ?? ""));
      };
      return withEllipsisCell(
        {
          align: header.align === "end" ? "right" : header.align === "start" ? "left" : (header.align as "center"),
          dataIndex: key,
          key,
          sorter: header.sortable === false ? false : multiSort ? { compare, multiple: 1 } : compare,
          title: header.title,
          width: header.width,
        },
        ellipsisMaxWidth[key] ?? header.maxWidth,
      );
    }),
  );
});
/** 本表原先没有 `:scroll`：只在「固定操作列」打开时补 `scroll.x`，否则 antd 的 fixed 不生效 */
const { rowSelectionFixed, scroll } = useTableActionColumnLayout();

const rowSelection = computed(() => ({
  selectedRowKeys: tableSelected.value,
  onChange: (keys: (string | number)[]) => {
    tableSelected.value = keys as TMediaServerKey[];
  },
  // 操作列固定在行首时选择列也必须固定，保持固定列连续
  fixed: rowSelectionFixed.value,
}));

const toEditMediaServerId = ref<TMediaServerKey | null>(null);
function editMediaServer(mediaServerId: TMediaServerKey) {
  toEditMediaServerId.value = mediaServerId;
  showEditDialog.value = true;
}

const toDeleteIds = ref<TMediaServerKey[]>([]);
function deleteMediaServer(mediaServerId: TMediaServerKey[]) {
  toDeleteIds.value = mediaServerId;
  showDeleteDialog.value = true;
}

async function confirmDeleteMediaServer(mediaServerId: TMediaServerKey) {
  return await metadataStore.removeMediaServer(mediaServerId);
}

/** F2-N6：删除后清理选中项（受控 rowSelection 不会自动剔除已不存在的 key） */
function pruneTableSelected() {
  tableSelected.value = tableSelected.value.filter((id) => !!metadataStore.mediaServers[id]);
}
</script>

<template>
  <a-card class="ptd-settings-card">
    <template #title>
      <a-flex class="page-toolbar" align="center" :gap="8">
        <NavButton :text="t('common.btn.add')" color="success" :icon="PlusOutlined" @click="showAddDialog = true" />
        <NavButton
          :disabled="tableSelected.length === 0"
          :text="t('common.remove')"
          color="error"
          :icon="MinusOutlined"
          @click="deleteMediaServer(tableSelected)"
        />
        <NavButton
          :disabled="metadataStore.getMediaServers.length === 0"
          :text="t('SetMediaServer.Index.refreshStatus')"
          color="info"
          :icon="ApiOutlined"
          @click="checkAllStatus"
        />
      </a-flex>
    </template>

    <a-table
      :sticky="mainTableSticky"
      class="table-stripe table-header-no-wrap"
      :columns="columns"
      :data-source="metadataStore.getMediaServers"
      :loading="isStoreHydrating"
      :pagination="{ pageSize: 25, showSizeChanger: true }"
      :row-key="(record: any) => record.id"
      :row-selection="rowSelection"
      :scroll="scroll"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'type'">
          <a-avatar :alt="record.type" :src="getMediaServerIcon(record.type)" />
        </template>

        <template v-else-if="column.key === 'sortIndex'">
          {{ record.sortIndex ?? 100 }}
        </template>

        <template v-else-if="column.key === 'address'">
          <span class="ptd-cell-ellipsis" style="max-width: 40rem" :title="String(record.address ?? '')">
            <a-typography-link :href="record.address" rel="noopener noreferrer nofollow" target="_blank">
              {{ record.address }}
              <ExportOutlined class="ptd-icon-sm" />
            </a-typography-link>
          </span>
        </template>

        <template v-else-if="column.key === 'status'">
          <a-flex align="center" justify="center" :gap="4" style="white-space: nowrap">
            <a-spin v-if="statusOf(record.id).checking" size="small" />
            <template v-else-if="!statusOf(record.id).tested">
              <ApiOutlined style="color: var(--ptd-text-tertiary)" />
              <span class="info-label">{{ t("SetMediaServer.Index.statusUntested") }}</span>
            </template>
            <template v-else-if="statusOf(record.id).ok">
              <CheckCircleOutlined style="color: var(--ptd-success)" />
              <span class="info-label">{{ statusOf(record.id).ms }} ms</span>
            </template>
            <template v-else>
              <CloseCircleOutlined style="color: var(--ptd-danger)" />
              <span class="info-label">{{ t("SetMediaServer.Index.statusOffline") }}</span>
            </template>
            <a-tooltip :title="t('SetMediaServer.Index.refreshStatus')">
              <a-button
                :disabled="statusOf(record.id).checking"
                size="small"
                type="text"
                @click="() => checkStatus(record as IMediaServerBaseConfig)"
              >
                <template #icon>
                  <ReloadOutlined />
                </template>
              </a-button>
            </a-tooltip>
          </a-flex>
        </template>

        <template v-else-if="column.key === 'enabled'">
          <a-switch
            v-model:checked="record.enabled"
            class="table-switch-btn"
            @change="(v: boolean) => metadataStore.simplePatch('mediaServers', record.id, 'enabled', v)"
          />
        </template>

        <template v-else-if="column.key === 'action'">
          <a-button-group class="table-action">
            <a-tooltip :title="t('SetMediaServer.Overview.title')">
              <a-button size="small" @click="overviewMediaServer(record.id)">
                <template #icon>
                  <BarChartOutlined />
                </template>
              </a-button>
            </a-tooltip>
            <a-tooltip :title="t('common.edit')">
              <a-button size="small" @click="editMediaServer(record.id)">
                <template #icon>
                  <EditOutlined />
                </template>
              </a-button>
            </a-tooltip>
            <a-tooltip :title="t('common.remove')">
              <a-button danger size="small" @click="deleteMediaServer([record.id])">
                <template #icon>
                  <DeleteOutlined />
                </template>
              </a-button>
            </a-tooltip>
          </a-button-group>
        </template>
      </template>

      <!-- 无任何媒体服务器时的空状态占位 -->
      <template #emptyText>
        <NoDataPlaceholder compact />
      </template>
    </a-table>

    <AddDialog v-model="showAddDialog" />
    <EditDialog v-model="showEditDialog" :client-id="toEditMediaServerId!" />
    <OverviewDialog
      v-model="showOverviewDialog"
      :media-server-id="toOverviewMediaServerId!"
      :media-server-name="toOverviewMediaServerId ? metadataStore.mediaServers[toOverviewMediaServerId]?.name : ''"
    />

    <DeleteDialog
      v-model="showDeleteDialog"
      :to-delete-ids="toDeleteIds"
      :confirm-delete="confirmDeleteMediaServer"
      @all-delete="pruneTableSelected"
    />
  </a-card>
</template>
