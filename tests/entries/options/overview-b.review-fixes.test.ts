/**
 * options-overview-b 的修复回归网（OPTIONSOVERVIEW-6/7/8/9）。
 *
 * 每条用例都打在**真实渲染 / 真实副作用**上，旧实现下会红：
 * - 6：搜索页不再渲染独立的 `.quick-site-filter`，站点筛选只保留在筛选栏内；
 * - 7：ClientStatusDialog 的下载器筛选行可聚焦、能报出 aria-pressed、Enter/Space 能切换筛选；
 * - 8：日期预设写进筛选字典的上界是 Infinity，系统时间前进 61 秒后仍显示「今天」且 radio 仍有选中项；
 * - 9：暂停/继续全部失败时 snackbar 用 error 色（与 recheck/moveQueue 一致）。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sendMessageMock = vi.hoisted(() => vi.fn());
vi.mock("@/messages.ts", () => ({ sendMessage: sendMessageMock, onMessage: vi.fn() }));
vi.mock("@/options/utils/saveAs.ts", () => ({ saveAs: vi.fn() }));

/** `getDownloaderMetaData` 依赖 Vite 的 `import.meta.glob`，单测环境下拿不到实体模块 */
vi.mock("@ptd/downloader", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getDownloaderMetaData: async (type: string) => ({ type, name: type, feature: {}, advanceAddTorrentOptions: {} }),
    getDownloaderIcon: () => "",
  };
});

/** 站点名 / favicon 子组件会去读 metadata store 并打后台消息，这里只关心父组件结构 */
vi.mock("@/options/components/SiteName.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      name: "SiteNameStub",
      props: { siteId: { type: String, default: "" }, tag: { type: String, default: "span" } },
      setup: (props) => () => h(props.tag, { class: "stub-site-name" }, props.siteId),
    }),
  };
});
vi.mock("@/options/components/SiteFavicon/Index.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      name: "SiteFaviconStub",
      props: { siteId: { type: String, default: "" } },
      setup: (props) => () => h("i", { class: "stub-site-favicon" }, props.siteId),
    }),
  };
});

/**
 * `SearchEntity/utils/filter.ts` 在模块求值期就创建 store / 调 `$onReady`；
 * 这里换成可控的 ref，既服务 SearchFilterBar，也服务 SearchEntity/Index.vue 的挂载。
 */
const filterMock = vi.hoisted(() => ({ state: {} as Record<string, any> }));
vi.mock("@/options/views/Overview/SearchEntity/utils/filter.ts", async () => {
  const { ref } = await import("vue");
  const { vi: vitest } = await import("vitest");

  const advanceItemPropsRef = ref<Record<string, any>>({ site: [], tags: [] });
  const advanceFilterDictRef = ref<Record<string, any>>({});
  const tableWaitFilterRef = ref("");
  const tableFilterRef = ref("");
  const updateTableFilterValueFn = vitest.fn();
  const buildFilterDictFn = vitest.fn();
  const buildAdvanceItemPropsFn = vitest.fn();
  const filterTableItems = vitest.fn((items) => items);
  // SearchEntity/Index.vue 现在还会在渲染期调用「标签一键筛选」的两个导出；
  // 整模块 mock 必须把它们一起返回，否则挂载搜索结果页时会报 No export defined。
  const getActiveTagFilterNames = vitest.fn(() => [] as string[]);
  const toggleTagFilter = vitest.fn(() => true);

  filterMock.state = {
    advanceItemPropsRef,
    advanceFilterDictRef,
    tableWaitFilterRef,
    tableFilterRef,
    updateTableFilterValueFn,
    buildFilterDictFn,
    buildAdvanceItemPropsFn,
    filterTableItems,
  };

  const recordUserSearchFilter = vitest.fn();

  return {
    tableCustomFilter: filterMock.state,
    getActiveTagFilterNames,
    toggleTagFilter,
    updateTableFilterNow: updateTableFilterValueFn,
    recordUserSearchFilter,
  };
});

import { mountOptionsView, prepareOptionsPinia } from "../../helpers/optionsView.ts";

const emptyDict = () => ({
  site: { required: [], exclude: [] },
  tags: { required: [], exclude: [] },
  status: { required: [], exclude: [] },
  text: { required: [], exclude: [] },
  time: [-Infinity, Infinity],
  size: [-Infinity, Infinity],
  seeders: [-Infinity, Infinity],
  leechers: [-Infinity, Infinity],
  completed: [-Infinity, Infinity],
});

let SearchEntityView: any;
let SearchFilterBar: any;
let ClientStatusDialog: any;
let MyClientView: any;

beforeAll(async () => {
  prepareOptionsPinia();
  SearchEntityView = (await import("@/options/views/Overview/SearchEntity/Index.vue")).default;
  SearchFilterBar = (await import("@/options/views/Overview/SearchEntity/SearchFilterBar.vue")).default;
  ClientStatusDialog = (await import("@/options/views/Overview/MyClient/ClientStatusDialog.vue")).default;
  MyClientView = (await import("@/options/views/Overview/MyClient/Index.vue")).default;
});

/** 每个用例前把 filter mock 复位到「无筛选」 */
function resetFilterMock() {
  filterMock.state.advanceFilterDictRef.value = emptyDict();
  filterMock.state.advanceItemPropsRef.value = { site: ["mteam"], tags: [] };
  filterMock.state.tableWaitFilterRef.value = "";
  filterMock.state.tableFilterRef.value = "";
  filterMock.state.updateTableFilterValueFn.mockClear();
}

beforeEach(() => {
  resetFilterMock();
});

// ── OPTIONSOVERVIEW-6 ─────────────────────────────────────────────────────

describe("OPTIONSOVERVIEW-6：搜索页移除独立快速站点筛选条", () => {
  it("不再渲染快速站点筛选条，原筛选栏仍保留", async () => {
    const pinia = prepareOptionsPinia();
    const { useMetadataStore } = await import("@/options/stores/metadata.ts");
    const { useRuntimeStore } = await import("@/options/stores/runtime.ts");

    const meta = useMetadataStore(pinia);
    meta.sites = { mteam: { id: "mteam", url: "https://example.com/" } } as any;
    const runtime = useRuntimeStore(pinia);
    runtime.search = {
      ...runtime.search,
      searchKey: "matrix",
      searchResult: [{ site: "mteam", id: "1", uniqueId: "mteam-1", title: "x" }],
    } as any;

    const view = mountOptionsView(SearchEntityView, { pinia, router: true });
    await view.settle(80);

    expect(view.$(".quick-site-filter"), "搜索页不应再渲染独立快速站点筛选条").toBeNull();
    expect(view.$$(".quick-site-filter__option")).toHaveLength(0);
    expect(view.$(".search-filter-bar"), "原来的下拉筛选条必须还在").not.toBeNull();
    expect(view.$(".ant-table"), "关掉开关不应影响搜索结果表格").not.toBeNull();

    view.unmount();
  });
});

// ── OPTIONSOVERVIEW-7 ─────────────────────────────────────────────────────

describe("OPTIONSOVERVIEW-7：下载器筛选行可键盘操作", () => {
  /** a-modal 内容 teleport 到 body，按最后一个 .ant-list 取本次挂载的列表 */
  function listItems(): HTMLElement[] {
    const list = Array.from(document.querySelectorAll<HTMLElement>(".ant-list")).at(-1);
    return Array.from(list?.querySelectorAll<HTMLElement>(".ant-list-item") ?? []);
  }

  async function mountDialog() {
    const pinia = prepareOptionsPinia();
    const { useMetadataStore } = await import("@/options/stores/metadata.ts");
    const meta = useMetadataStore(pinia);
    meta.downloaders = {
      d1: { id: "d1", type: "qbittorrent", name: "QB", address: "http://qb.local", enabled: true },
      d2: { id: "d2", type: "transmission", name: "TR", address: "http://tr.local", enabled: true },
    } as any;

    const utils = await import("@/options/views/Overview/MyClient/utils.ts");
    utils.selectedDownloaderIds.value = [];

    const view = mountOptionsView(ClientStatusDialog, { pinia, props: { modelValue: true } });
    await view.settle(60);
    return { view, utils };
  }

  it("筛选行可聚焦、报出 aria-pressed，Enter/Space 都能切换筛选", async () => {
    const { view, utils } = await mountDialog();

    let items = listItems();
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.getAttribute("role")).toBe("button");
      expect(item.getAttribute("tabindex")).toBe("0");
      // 未选择任何下载器时 = 不过滤，两个都算 active
      expect(item.getAttribute("aria-pressed")).toBe("true");
    }

    // Enter 选中第一个下载器（只保留该下载器的种子）
    items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.settle();
    expect(utils.selectedDownloaderIds.value).toEqual(["d1"]);

    items = listItems();
    expect(items[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(items[1]!.getAttribute("aria-pressed")).toBe("false");

    // Space 追加第二个下载器
    items[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    await view.settle();
    expect(utils.selectedDownloaderIds.value).toEqual(["d1", "d2"]);

    view.unmount();
    utils.selectedDownloaderIds.value = [];
  });
});

// ── OPTIONSOVERVIEW-8 ─────────────────────────────────────────────────────

describe("OPTIONSOVERVIEW-8：日期预设的上界是 Infinity，不随时间回落", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("选择「今天」后上界为 Infinity；系统时间前进 61 秒仍显示「今天」且 radio 仍选中", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = new Date("2026-10-06T10:00:00");
    vi.setSystemTime(base);

    const pinia = prepareOptionsPinia();
    const view = mountOptionsView(SearchFilterBar, { pinia });
    await view.settle();

    view.$<HTMLButtonElement>('[data-filter="time"]')!.click();
    await view.settle();
    const menu = Array.from(document.querySelectorAll<HTMLElement>(".search-filter-menu")).at(-1)!;
    const dates = Array.from(menu.querySelectorAll<HTMLInputElement>("input[type=radio]"));
    expect(dates).toHaveLength(5);

    dates[0]!.click(); // 今天
    await view.settle();

    const time = filterMock.state.advanceFilterDictRef.value.time as [number, number];
    expect(time[1], "预设上界应为「直到现在」而不是点击那一刻的死值").toBe(Infinity);
    expect(time[0]).toBe(new Date("2026-10-06T00:00:00").getTime());
    expect(view.$('[data-filter="time"]')?.textContent).toContain("今天");

    // 时间前进 61 秒（旧实现用 60 秒时间差猜预设，此刻会回落到自定义区间）。
    // 组件只在有响应式依赖变化时重渲染，这里改一下搜索框绑定的值来触发，模拟任意一次页面更新。
    vi.setSystemTime(new Date(base.getTime() + 61_000));
    filterMock.state.tableWaitFilterRef.value = "matrix";
    await view.settle();

    expect(view.$('[data-filter="time"]')?.textContent).toContain("今天");
    expect(menu.querySelector(".ant-radio-wrapper-checked"), "预设 radio 不应变成无选中态").not.toBeNull();

    view.unmount();
  });

  it("自定义日期区间仍走 picker 的固定上界", async () => {
    const pinia = prepareOptionsPinia();
    const view = mountOptionsView(SearchFilterBar, { pinia });
    await view.settle();

    // 模拟用户在 picker 里选了区间（组件对外只暴露 setCustomDate 行为，这里直接落字典再断言展示）
    const start = new Date("2026-09-01T00:00:00").getTime();
    const end = new Date("2026-09-30T00:00:00").getTime();
    filterMock.state.advanceFilterDictRef.value.time = [start, end];
    await view.settle();

    expect(view.$('[data-filter="time"]')?.textContent).toContain("2026-09-01 ~ 2026-09-30");
    view.unmount();
  });
});

// ── OPTIONSOVERVIEW-9 ─────────────────────────────────────────────────────

const MYCLIENT_TORRENTS = [
  {
    clientId: "d1",
    id: "hash-1",
    infoHash: "hash-1",
    name: "下载中的种子",
    progress: 12.6,
    totalSize: 1024,
    savePath: "/downloads",
    label: "",
    state: "downloading",
    uploadSpeed: 0,
    downloadSpeed: 0,
    ratio: 1.5,
  },
  {
    clientId: "d1",
    id: "hash-2",
    infoHash: "hash-2",
    name: "已暂停的种子",
    progress: 100,
    totalSize: 2048,
    savePath: "/downloads",
    label: "",
    state: "paused",
    uploadSpeed: 0,
    downloadSpeed: 0,
    ratio: 1.2,
  },
];

describe("OPTIONSOVERVIEW-9：暂停/继续全部失败时用 error 色提示", () => {
  let pauseResult: boolean;

  async function mountMyClient() {
    const pinia = prepareOptionsPinia();
    const { useMetadataStore } = await import("@/options/stores/metadata.ts");
    const { useRuntimeStore } = await import("@/options/stores/runtime.ts");
    const meta = useMetadataStore(pinia);
    meta.downloaders = {
      d1: { id: "d1", type: "qbittorrent", name: "QB", address: "http://qb.local", enabled: true },
    } as any;

    const utils = await import("@/options/views/Overview/MyClient/utils.ts");
    utils.autoRefreshRunning.value = false;
    utils.torrents.value = {};
    utils.selectedDownloaderIds.value = [];
    utils.suspendedDownloaders.value = new Set();

    pauseResult = false;
    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "getClientTorrents") return JSON.parse(JSON.stringify(MYCLIENT_TORRENTS));
      if (type === "pauseClientTorrent" || type === "resumeClientTorrent") return pauseResult;
      return undefined;
    });

    const runtimeStore = useRuntimeStore(pinia);
    const showSnackbar = vi.spyOn(runtimeStore, "showSnackbar").mockImplementation(() => {});

    const view = mountOptionsView(MyClientView, { pinia, router: true });
    await view.settle(150);
    return { view, showSnackbar };
  }

  it("0 个成功时 color 为 error，全部成功时为 success", async () => {
    const { view, showSnackbar } = await mountMyClient();

    const { i18nInstance } = await import("@/options/plugins/i18n.ts");
    const t = i18nInstance.global.t;
    const before = view.$$("button").length;
    expect(before, "页面应渲染出操作按钮").toBeGreaterThan(0);

    // 下载器拒绝暂停
    const pauseBtn = view.$<HTMLButtonElement>(`.ant-table button[title="${t("MyClient.action.pause")}"]`);
    expect(pauseBtn, "应找到暂停按钮").not.toBeNull();
    pauseBtn!.click();
    await view.settle(60);

    expect(showSnackbar).toHaveBeenCalledTimes(1);
    expect(showSnackbar.mock.calls[0]![1]).toMatchObject({ color: "error" });

    // 下载器拒绝继续
    const resumeBtn = view.$<HTMLButtonElement>(`.ant-table button[title="${t("MyClient.action.resume")}"]`);
    expect(resumeBtn, "应找到继续按钮").not.toBeNull();
    resumeBtn!.click();
    await view.settle(60);

    expect(showSnackbar).toHaveBeenCalledTimes(2);
    expect(showSnackbar.mock.calls[1]![1]).toMatchObject({ color: "error" });

    // 成功路径仍然是 success
    pauseResult = true;
    pauseBtn!.click();
    await view.settle(60);

    expect(showSnackbar).toHaveBeenCalledTimes(3);
    expect(showSnackbar.mock.calls[2]![1]).toMatchObject({ color: "success" });

    view.unmount();
  });
});

// ── F4（D2-07 / D2-09 / D2-10）：批量操作与页头统计 ─────────────────────────

const MYCLIENT_ALL_STATES = [
  {
    clientId: "d1",
    id: "hash-1",
    infoHash: "hash-1",
    name: "下载中的种子",
    progress: 12.6,
    totalSize: 1024,
    savePath: "/downloads",
    label: "",
    state: "downloading",
    uploadSpeed: 10,
    downloadSpeed: 20,
    ratio: 1.5,
  },
  {
    clientId: "d1",
    id: "hash-2",
    infoHash: "hash-2",
    name: "已暂停的种子",
    progress: 100,
    totalSize: 2048,
    savePath: "/downloads",
    label: "",
    state: "paused",
    uploadSpeed: 0,
    downloadSpeed: 0,
    ratio: 1.2,
  },
  {
    clientId: "d2",
    id: "hash-3",
    infoHash: "hash-3",
    name: "另一台下载器的种子",
    progress: 50,
    totalSize: 4096,
    savePath: "/downloads2",
    label: "",
    state: "downloading",
    uploadSpeed: 100,
    downloadSpeed: 200,
    ratio: 3,
  },
];

async function mountMyClientForBatch(pauseImpl?: (data: any) => boolean | Promise<boolean>) {
  const pinia = prepareOptionsPinia();
  const { useMetadataStore } = await import("@/options/stores/metadata.ts");
  const { useRuntimeStore } = await import("@/options/stores/runtime.ts");

  const meta = useMetadataStore(pinia);
  meta.downloaders = {
    d1: { id: "d1", type: "qbittorrent", name: "QB", address: "http://qb.local", enabled: true },
    d2: { id: "d2", type: "qbittorrent", name: "QB2", address: "http://qb2.local", enabled: true },
  } as any;

  const utils = await import("@/options/views/Overview/MyClient/utils.ts");
  utils.autoRefreshRunning.value = false;
  utils.autoRefreshUserStopped.value = false;
  utils.torrents.value = {};
  utils.selectedDownloaderIds.value = [];

  sendMessageMock.mockReset();
  sendMessageMock.mockImplementation(async (type: string, data: any) => {
    if (type === "getClientTorrents") {
      return JSON.parse(JSON.stringify(MYCLIENT_ALL_STATES.filter((item) => item.clientId === data)));
    }
    if (type === "pauseClientTorrent") return pauseImpl ? pauseImpl(data) : true;
    return undefined;
  });

  const runtimeStore = useRuntimeStore(pinia);
  const showSnackbar = vi.spyOn(runtimeStore, "showSnackbar").mockImplementation(() => {});

  const view = mountOptionsView(MyClientView, { pinia, router: true });
  await view.settle(200);

  const t = (await import("@/options/plugins/i18n.ts")).i18nInstance.global.t;
  const selectAllRows = async () => {
    // 表头的「全选」复选框一次选中当前 dataSource 的全部行（逐行点击会因表格重渲染拿到失效节点）
    const selectAll = view.$<HTMLInputElement>(".ant-table-thead input[type=checkbox]");
    expect(selectAll).not.toBeNull();
    selectAll!.click();
    await view.settle(80);
  };

  return { view, utils, showSnackbar, t, selectAllRows };
}

describe("D2-07：批量操作只作用于当前可见（筛选后）的选中行", () => {
  it("先全选再筛选，删除确认框只列出可见的 1 条", async () => {
    const { view, t, selectAllRows } = await mountMyClientForBatch();

    try {
      await selectAllRows();
      const batchDeleteBtn = view.$<HTMLButtonElement>(
        `.my-client-toolbar__actions button[title="${t("MyClient.deleteSelected")}"]`,
      );
      expect(batchDeleteBtn, "应找到批量删除按钮").not.toBeNull();
      expect(batchDeleteBtn!.disabled, "全选后批量删除可用").toBe(false);

      // 输入筛选词，只留下「已暂停的种子」
      const searchInput = view.$<HTMLInputElement>(".my-client-toolbar__filters input");
      expect(searchInput).not.toBeNull();
      searchInput!.value = "已暂停";
      searchInput!.dispatchEvent(new Event("input", { bubbles: true }));
      await view.settle(400);

      // 筛选后表格重渲染，按钮节点需重新查询
      view.$<HTMLButtonElement>(`.my-client-toolbar__actions button[title="${t("MyClient.deleteSelected")}"]`)!.click();
      await view.settle(120);

      // 同时兼容「弹窗 teleport 到 body」与「渲染在挂载容器内」两种情况
      const modals = Array.from(document.querySelectorAll(".ant-modal"));
      const modalText =
        modals.map((modal) => modal.textContent ?? "").find((text) => text.includes("同时删除数据")) ??
        view.$(".ant-modal")?.textContent ??
        "";
      expect(modalText, "确认框只应统计可见的 1 条").toContain("1");
      expect(modalText, "确认框应列出待删除的对象").toContain("已暂停的种子");
      expect(modalText, "被筛选隐藏的行不应出现在确认框里").not.toContain("下载中的种子");
    } finally {
      view.unmount();
    }
  });

  it.each([
    ["MyClient.speedLimit.batchBtn", "setClientTorrentSpeedLimit"],
    ["MyClient.label.batchBtn", "setClientTorrentLabel"],
  ])("%s 打开后固定确认对象，不受稍后生效的筛选影响", async (buttonKey, command) => {
    const { view, t, selectAllRows } = await mountMyClientForBatch();
    try {
      await selectAllRows();
      const search = view.$<HTMLInputElement>(".my-client-toolbar__filters input")!;
      search.value = "no matching torrent";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      view.$<HTMLButtonElement>(`.my-client-toolbar__actions button[title="${t(buttonKey!)}"]`)!.click();
      await view.settle(400);
      expect(document.querySelector(".ant-modal-title")?.textContent).toContain("3");

      const input = document.querySelector<HTMLInputElement>(".ant-modal input")!;
      input.value = command === "setClientTorrentSpeedLimit" ? "100" : "test-label";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new Event("blur", { bubbles: true }));
      await view.settle();
      document.querySelector<HTMLButtonElement>(".ant-modal-footer .ant-btn-primary")!.click();
      await view.settle();
      expect(
        sendMessageMock.mock.calls
          .filter(([type]) => type === command)
          .map(([, data]) => data.id)
          .sort(),
      ).toEqual(["hash-1", "hash-2", "hash-3"]);
    } finally {
      view.unmount();
    }
  });
});

it("批量暂停在请求完成前只提交一次，并显示忙碌状态", async () => {
  let finish!: (result: boolean) => void;
  const pending = new Promise<boolean>((resolve) => (finish = resolve));
  const { view, t, selectAllRows } = await mountMyClientForBatch(() => pending);
  try {
    await selectAllRows();
    const button = view.$<HTMLButtonElement>(
      `.my-client-toolbar__actions button[title="${t("MyClient.pauseSelected")}"]`,
    )!;
    button.click();
    button.click();
    await view.settle();
    expect(sendMessageMock.mock.calls.filter(([type]) => type === "pauseClientTorrent")).toHaveLength(3);
    expect(button.classList.contains("ant-btn-loading")).toBe(true);
    const deleteButton = view.$<HTMLButtonElement>(`.table-action button[title="${t("MyClient.action.delete")}"]`)!;
    expect(deleteButton.disabled).toBe(true);
    const state = (view.app as any)._instance.setupState;
    const torrent = MYCLIENT_ALL_STATES[0];
    state.openDeleteDialog([torrent]);
    state.openRecheckDialog([torrent]);
    await view.settle();
    expect(document.querySelector(".ant-modal")).toBeNull();
  } finally {
    finish(true);
    await view.settle();
    view.unmount();
  }
});

describe("D2-09：批量操作的部分失败计数与原因", () => {
  it("1 个成功、2 个失败（返回 false）时，精确展示成功数、部分失败提示与 warning 色", async () => {
    const { view, showSnackbar, t, selectAllRows } = await mountMyClientForBatch((data) => data.id === "hash-1");

    try {
      await selectAllRows();
      const pauseBtn = view.$<HTMLButtonElement>(
        `.my-client-toolbar__actions button[title="${t("MyClient.pauseSelected")}"]`,
      );
      expect(pauseBtn).not.toBeNull();
      pauseBtn!.click();
      await view.settle(120);

      expect(showSnackbar).toHaveBeenCalledTimes(1);
      const [message, options] = showSnackbar.mock.calls.at(-1)!;
      expect(message).toBe(
        `${t("MyClient.action.pauseSelectedSuccess", { count: 1 })}，${t("MyClient.batch.partialFailure")}`,
      );
      expect(options).toMatchObject({ color: "warning" });
    } finally {
      view.unmount();
    }
  });

  it("部分失败且存在异常原因时，附带首个失败原因并用 warning 色提示", async () => {
    const { view, showSnackbar, t, selectAllRows } = await mountMyClientForBatch((data) => {
      if (data.id === "hash-1") return true;
      if (data.id === "hash-2") return false;
      return Promise.reject(new Error("rpc timeout"));
    });

    try {
      await selectAllRows();
      const pauseBtn = view.$<HTMLButtonElement>(
        `.my-client-toolbar__actions button[title="${t("MyClient.pauseSelected")}"]`,
      );
      expect(pauseBtn).not.toBeNull();
      pauseBtn!.click();
      await view.settle(120);

      expect(showSnackbar).toHaveBeenCalledTimes(1);
      const [message, options] = showSnackbar.mock.calls.at(-1)!;
      expect(message).toBe(
        `${t("MyClient.action.pauseSelectedSuccess", { count: 1 })}，${t("MyClient.batch.partialFailure")} (${t("DownloadHistory.detail.errorMessage")}: rpc timeout)`,
      );
      expect(options).toMatchObject({ color: "warning" });
    } finally {
      view.unmount();
    }
  });
});

describe("D2-10：页头统计只统计当前筛选的下载器", () => {
  it("只勾选 d1 时种子数是 d1 的数量，速度也不再累加 d2", async () => {
    const { view, utils } = await mountMyClientForBatch();

    try {
      const statusBtnText = () =>
        view.$(".my-client-toolbar__actions .status-btn")?.textContent?.replace(/\s+/g, "") ?? "";

      expect(statusBtnText(), "默认统计全部已启用下载器").toContain("3");

      utils.selectedDownloaderIds.value = ["d1"];
      await view.settle(60);

      const text = statusBtnText();
      expect(text, "只勾选 d1 时种子数只算 d1").toContain("2");
      expect(text, "不应再把 d2 的种子计入").not.toContain("3");
      // d1 的上行速度合计 10 B/s，d2 是 100 B/s
      expect(text).not.toContain("110");
    } finally {
      view.unmount();
    }
  });
});

// ── F4（D2-08 / D2-09）：批量限速弹窗 ───────────────────────────────────────

describe("D2-08/D2-09：批量限速弹窗的预填、防重复提交与成功后刷新", () => {
  const speedTorrent = (id: string, upLimit: number, dlLimit: number) => ({
    clientId: "d1",
    id,
    name: id,
    infoHash: id,
    progress: 10,
    totalSize: 1,
    savePath: "/x",
    state: "downloading",
    raw: { up_limit: upLimit, dl_limit: dlLimit },
  });

  async function mountSpeedLimitDialog(torrents: any[], setLimitImpl: (data: any) => Promise<boolean> | boolean) {
    const pinia = prepareOptionsPinia();
    const { useRuntimeStore } = await import("@/options/stores/runtime.ts");
    vi.spyOn(useRuntimeStore(pinia), "showSnackbar").mockImplementation(() => {});

    sendMessageMock.mockReset();
    sendMessageMock.mockImplementation(async (type: string, data: any) => {
      if (type === "setClientTorrentSpeedLimit") return setLimitImpl(data);
      return undefined;
    });

    const { defineComponent, h, reactive } = await import("vue");
    // 先关闭再打开：dialogEnter 由 watch(showDialog) 触发（生产路径也是「父组件把它打开」）
    const state = reactive({ open: false });
    const onDone = vi.fn();
    const { default: SpeedLimitDialog } = await import("@/options/views/Overview/MyClient/SpeedLimitDialog.vue");
    const view = mountOptionsView(
      defineComponent({
        setup: () => () =>
          h(SpeedLimitDialog as any, {
            modelValue: state.open,
            "onUpdate:modelValue": (v: boolean) => (state.open = v),
            torrents,
            onDone,
          }),
      }),
      { pinia },
    );
    const open = async () => {
      state.open = true;
      await view.settle(100);
    };

    const modalInputs = () =>
      Array.from(document.querySelectorAll<HTMLInputElement>(".ant-modal input.ant-input-number-input"));
    const okButton = () => document.querySelector<HTMLButtonElement>(".ant-modal-footer .ant-btn-primary");

    return { view, state, onDone, open, modalInputs, okButton };
  }

  it("多选时不预填任何方向的限速（留空 = 不修改）", async () => {
    const { view, open, modalInputs } = await mountSpeedLimitDialog(
      [speedTorrent("a", 5 * 1024, 7 * 1024), speedTorrent("b", 9 * 1024, 11 * 1024)],
      async () => true,
    );
    try {
      await open();
      const values = modalInputs().map((input) => input.value);
      expect(values, "多选时两个方向都不应被首个种子预填").toEqual(["", ""]);
    } finally {
      view.unmount();
    }
  });

  it("单选时仍预填当前种子的限速", async () => {
    const { view, open, modalInputs } = await mountSpeedLimitDialog(
      [speedTorrent("a", 5 * 1024, 7 * 1024)],
      async () => true,
    );
    try {
      await open();
      expect(modalInputs().map((input) => input.value)).toEqual(["5", "7"]);
    } finally {
      view.unmount();
    }
  });

  it("提交期间显示 confirm-loading，重复点击不会再下发一批请求；成功后 emit done", async () => {
    const resolvers: Array<(value: boolean) => void> = [];
    const { view, open, onDone, modalInputs, okButton } = await mountSpeedLimitDialog(
      [speedTorrent("a", 0, 0), speedTorrent("b", 0, 0)],
      () => new Promise<boolean>((resolve) => resolvers.push(resolve)),
    );

    try {
      await open();
      // 填一个上传限速（多选时为 null，先输入）
      const input = modalInputs()[0]!;
      input.value = "100";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await view.settle(40);

      const ok = okButton()!;
      ok.click();
      await view.settle(40);
      ok.click(); // 在途时的重复点击必须被忽略
      await view.settle(40);

      expect(
        sendMessageMock.mock.calls.filter(([type]) => type === "setClientTorrentSpeedLimit"),
        "提交期间重复点击不应重复下发",
      ).toHaveLength(2); // 两个种子各一次
      expect(document.querySelector(".ant-modal-footer .ant-btn-loading"), "应显示 confirm-loading").not.toBeNull();

      resolvers.forEach((resolve) => resolve(true));
      await view.settle(80);

      expect(onDone, "成功后应通知调用方刷新受影响下载器").toHaveBeenCalledWith(["d1"]);
    } finally {
      view.unmount();
    }
  });
});

// ── F4（I1 / I2）：下载历史高级筛选弹窗 ─────────────────────────────────────

describe("I1/I2：高级筛选弹窗在数据未就绪时的日期区间与三态复选框", () => {
  it("range 为 ±Infinity 时滑块 min/max 有限；站点复选框按 required → exclude → none 循环", async () => {
    const pinia = prepareOptionsPinia();
    const utils = await import("@/options/views/Overview/DownloadHistory/utils.ts");
    // 有一条记录（提供站点选项），但没有可解析的 downloadAt → generateRangeField 返回 ±Infinity
    (utils.downloadHistory as any).value = {
      "1": {
        id: "1",
        siteId: "mteam",
        downloaderId: "d1",
        title: "t1",
        downloadStatus: "completed",
        downloadAt: undefined,
        torrent: { title: "t1" },
      },
    };
    utils.tableCustomFilter.buildAdvanceItemPropsFn();
    expect(utils.tableCustomFilter.advanceItemPropsRef.value.downloadAt.range).toEqual([-Infinity, Infinity]);

    const { defineComponent, h, reactive } = await import("vue");
    const { default: AdvanceFilterDialog } =
      await import("@/options/views/Overview/DownloadHistory/AdvanceFilterGenerateDialog.vue");
    const state = reactive({ open: true });
    const view = mountOptionsView(
      defineComponent({
        setup: () => () =>
          h(AdvanceFilterDialog as any, {
            modelValue: state.open,
            "onUpdate:modelValue": (v: boolean) => (state.open = v),
          }),
      }),
      { pinia },
    );

    try {
      await view.settle(120);

      const handle = document.querySelector<HTMLElement>(".ant-slider-handle");
      expect(handle, "应渲染日期滑块").not.toBeNull();
      const min = Number(handle!.getAttribute("aria-valuemin"));
      const max = Number(handle!.getAttribute("aria-valuemax"));
      expect(Number.isFinite(min), "Infinity 不能直接传给 slider 的 min").toBe(true);
      expect(Number.isFinite(max), "Infinity 不能直接传给 slider 的 max").toBe(true);
      expect(min).toBeLessThanOrEqual(max);

      const checkboxState = () => {
        const el = document.querySelector(".ant-modal .ant-col .ant-checkbox");
        if (el?.classList.contains("ant-checkbox-checked")) return "required";
        if (el?.classList.contains("ant-checkbox-indeterminate")) return "exclude";
        return "none";
      };
      const clickSite = async () => {
        const checkbox = document.querySelector<HTMLElement>(".ant-modal .ant-col .ant-checkbox");
        expect(checkbox, "应渲染站点复选框").not.toBeNull();
        checkbox!.click();
        await view.settle(20);
      };

      expect(checkboxState()).toBe("none");
      await clickSite();
      expect(checkboxState(), "第一次点击 = 只保留（required）").toBe("required");
      await clickSite();
      expect(checkboxState(), "第二次点击 = 排除（exclude）").toBe("exclude");
      await clickSite();
      expect(checkboxState(), "第三次点击 = 不参与筛选（none，原先不可达）").toBe("none");
    } finally {
      view.unmount();
      (utils.downloadHistory as any).value = {};
    }
  });
});
