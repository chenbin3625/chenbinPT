import { computed, toRaw, type Ref } from "vue";
import { useDebounceFn } from "@vueuse/core";
import { ITorrentTag } from "@ptd/site";

import { routerInstance } from "@/options/plugins/router.ts";
import { useConfigStore } from "@/options/stores/config.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";
import { useTableCustomFilter, type ITextValue } from "@/options/directives/useAdvanceFilter.ts";

const runtimeStore = useRuntimeStore();
const configStore = useConfigStore();
const metadataStore = useMetadataStore();

// 滑块步进会产出 0.35000000000000003 这类浮点噪声，生成过滤词时统一保留两位小数
const decimalRangeFormat = {
  parse: (value: number | string) => Number(value),
  build: (value: number | string) => String(Math.round(Number(value) * 100) / 100),
};

/**
 * seeders / leechers / completed 的范围值来自筛选串时是字符串，而 `stringifyFilterDictFn`
 * 用 `Number.isFinite` 判断边界是否有效 —— 字符串 "10" 会被当成「未设置」而静默丢弃，
 * chip 也会退回 0~∞。这里显式 parse 成 number（不能直接复用 "number" 格式，它的 parse 仍返回字符串）。
 */
const countRangeFormat = {
  parse: (value: number | string) => Number(value),
  build: (value: number | string) => String(value),
};

export const tableCustomFilter = useTableCustomFilter({
  parseOptions: {
    keywords: ["site", "tags", "status"],
    // downloadVolumeFactor / uploadVolumeFactor 由 utils/promotion.ts 归一后一定存在于种子上（未知时为 undefined，
    // 此时 checkRangeValue 会判为不匹配），因此可以像其它数值字段一样参与范围筛选。
    ranges: ["time", "size", "seeders", "leechers", "completed", "downloadVolumeFactor", "uploadVolumeFactor"],
  },
  titleFields: ["title", "subTitle"],
  // V-5：initialSearchValue 必须是「store 恢复完成之后」的值，因此这里不再在模块求值期读取
  // `metadataStore.lastSearchFilter`，改由下面的 $onReady 回调灌入（见那里的说明）。
  initialSearchValue: "",
  initialItems: computed(() => runtimeStore.search.searchResult),
  format: {
    tags: {
      parse: (value: ITorrentTag | string) => ((value ?? {}) as ITorrentTag).name ?? value,
    },
    time: "date",
    size: "size",
    seeders: countRangeFormat,
    leechers: countRangeFormat,
    completed: countRangeFormat,
    downloadVolumeFactor: decimalRangeFormat,
    uploadVolumeFactor: decimalRangeFormat,
  },
});

/**
 * `tableFilterRef` 是 `refDebounced(tableWaitFilterRef, 500)` 的返回值，VueUse 在其外层包了
 * `shallowReadonly` —— 直接给 `tableFilterRef.value` 赋值会被当作只读写入静默丢弃。
 * 点击标签需要立刻生效、不能等 500ms 防抖，因此用 toRaw 取回内部那个可写 ref 直接写入。
 */
const writableTableFilterRef = toRaw(tableCustomFilter.tableFilterRef) as Ref<string>;

export function updateTableFilterNow() {
  tableCustomFilter.updateTableFilterValueFn();
  writableTableFilterRef.value = tableCustomFilter.tableWaitFilterRef.value;
}

/**
 * 立即应用指定筛选词（重建高级筛选字典并同步防抖后的 tableFilterRef），供快照切换等
 * 需要跳过 500ms 防抖、避免把旧筛选词经 watch(tableFilterRef) 写回地址栏的场景。
 */
export function applyTableFilterNow(filters: string) {
  tableCustomFilter.buildFilterDictFn(filters);
  tableCustomFilter.tableWaitFilterRef.value = filters;
  writableTableFilterRef.value = filters;
}

/**
 * 当前处于「必选」状态的标签名（供视图高亮已激活的标签）。
 * 返回拷贝：调用方是 computed，不能让外部拿到字典里那个可变数组的引用。
 */
export function getActiveTagFilterNames(): string[] {
  const tagsState = tableCustomFilter.advanceFilterDictRef.value.tags as ITextValue | undefined;
  return [...(tagsState?.required ?? [])];
}

/**
 * 切换某个标签的「必选」筛选状态（点击标签一键筛选），返回切换后是否处于必选。
 *
 * 刻意与 SearchFilterBar 共用同一个 `advanceFilterDictRef`：标签筛选条里的「标签」勾选框与
 * 标题列里的标签点击是同一份状态，从任一处修改，另一处与筛选串都必须同步，否则界面会自相矛盾。
 *
 * 注意 `tableFilterRef` 是 `tableWaitFilterRef` 的 500ms 防抖副本：点击标签是离散操作，
 * 用户期望立刻看到结果，不能等防抖；所以重建筛选串后直接把防抖 ref 同步成新值。这样写是安全的，
 * 随后防抖回调写回的也是同一个串，不会把状态改回去。
 */
export function toggleTagFilter(tagName: string): boolean {
  const { advanceFilterDictRef } = tableCustomFilter;

  // 显式标注类型：advanceFilterDictRef 的值是 Record<string, any>，不标注会让
  // `tagsState.exclude.filter((name) => ...)` 的 name 退回隐式 any（vue-tsc TS7006）。
  const tagsState: ITextValue = (advanceFilterDictRef.value.tags ??= { required: [], exclude: [] });
  tagsState.required ??= [];
  tagsState.exclude ??= [];

  const index = tagsState.required.indexOf(tagName);
  const active = index === -1;
  if (active) {
    tagsState.required.push(tagName);
    // 同一个标签不能既必选又排除：加入必选时顺手从排除项里摘掉
    tagsState.exclude = tagsState.exclude.filter((name) => name !== tagName);
  } else {
    tagsState.required.splice(index, 1);
  }

  updateTableFilterNow();
  recordUserSearchFilter(tableCustomFilter.tableWaitFilterRef.value);

  return active;
}

/**
 * V-5 / F0169：等 metadata store 与 config store 都从 storage 恢复完成后再恢复「上次筛选」。
 *
 * 本文件是 SearchEntity 懒加载路由的 chunk，模块求值发生在首次导航时
 * （包括右键菜单深链 `#/search-entity?search=…&plan=…&flush=1`）；此刻 `useMetadataStore()` 与
 * `useConfigStore()` 才刚创建，水合（`chrome.storage.local.get`）均是异步的 ——
 * 必须两者都就绪后再判断 `configStore.searchEntity.saveLastFilter` 并灌入 `metadataStore.lastSearchFilter`。
 */
let isMetadataReady = false;
let isConfigReady = typeof configStore.$onReady !== "function";

function restoreLastSearchFilterIfReady() {
  if (!isMetadataReady || !isConfigReady) return;

  // 开关关闭时不恢复旧值（此时 lastSearchFilter 是历史残留），也不回写
  if (!configStore.searchEntity.saveLastFilter) return;

  const lastSearchFilter = metadataStore.lastSearchFilter?.trim();
  // 输入框已有内容（例如本轮 flush 搜索刚重置出的筛选串）时不覆盖
  if (!lastSearchFilter || tableCustomFilter.tableWaitFilterRef.value) return;

  // 地址栏 filters 优先级最高（含 `?filters=` 空串）：有值时不再用 lastSearchFilter 兜底，
  // 由 SearchEntity/Index.vue 把地址栏的筛选词应用到输入框与高级筛选字典。
  const routeQuery = routerInstance.currentRoute.value.query;
  if (routeQuery.filters !== undefined) return;

  // 快照自带筛选词时也除外：那是比 lastSearchFilter 更高优先级的值，由 Index.vue 的 applySnapshotFilter 应用
  // （空串同样是明确保存的值，此时不要再被 lastSearchFilter 覆盖）。
  const snapshotValue = Array.isArray(routeQuery.snapshot) ? routeQuery.snapshot[0] : routeQuery.snapshot;
  const snapshotId = typeof snapshotValue === "string" && snapshotValue ? snapshotValue : undefined;
  if (snapshotId && typeof metadataStore.snapshots?.[snapshotId]?.filter === "string") return;

  // 顺序：先构建高级筛选字典（对话框勾选状态），再写入输入框。
  // 赋值是程序化的，不会触发 a-input 的 @update:value，因此字典只能由这里显式构建。
  tableCustomFilter.buildFilterDictFn(lastSearchFilter);
  tableCustomFilter.tableWaitFilterRef.value = lastSearchFilter;
}

void metadataStore.$onReady(() => {
  isMetadataReady = true;
  restoreLastSearchFilterIfReady();
});

if (typeof configStore.$onReady === "function") {
  void configStore.$onReady(() => {
    isConfigReady = true;
    restoreLastSearchFilterIfReady();
  });
}

/**
 * 保存「上一次使用的搜索筛选词」（ #1480 ）。
 *
 * 只有用户主动设置的筛选词才记录：手动输入输入框、操作筛选条、点击标签快捷筛选。
 * 从地址栏 `?filters=`、快照保存的筛选词恢复的值，以及 doSearch 清理站点关键词、
 * 快速站点筛选等程序化重写的值都不记录 —— 否则打开过的链接 / 快照会把
 * 「上一次使用」污染成别人的筛选词。
 *
 * 写成防抖而不是监听 tableFilterRef：监听拿到的是「落地值」，无法区分它来自用户输入还是程序化恢复
 * （恢复本身也不能触发回声写入）。
 */
const debouncedSaveLastSearchFilter = useDebounceFn((filter: string) => {
  if (!configStore.searchEntity.saveLastFilter) return;
  void metadataStore.setLastSearchFilter(filter);
}, 500);

/** 用户主动设置筛选词（输入框手动输入、筛选条或标签快捷筛选）时调用，按 saveLastFilter 开关记录 */
export function recordUserSearchFilter(filter: string) {
  void debouncedSaveLastSearchFilter(filter);
}
