/**
 * 筛选词与地址栏 filters / 快照筛选词的优先级（#1480、#1812）：
 * - 进入搜索页时地址栏 `?filters=` 优先于 lastSearchFilter，并写回筛选状态；
 * - 打开带筛选词的快照时应用快照保存的筛选词；
 * - 地址栏 filters 优先级高于快照保存的筛选词。
 */
import { describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";

import { mountOptionsView, prepareOptionsPinia } from "../../helpers/optionsView.ts";

const msg = vi.hoisted(() => ({ snapshotData: null as any }));
vi.mock("@/messages.ts", () => ({
  sendMessage: vi.fn(async (type: string) =>
    type === "getSearchResultSnapshotData" ? msg.snapshotData : undefined,
  ),
  onMessage: vi.fn(),
}));

function createSearchRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/:pathMatch(.*)*", name: "SearchEntity", component: { template: "<div />" } }],
  });
}

describe("SearchEntity 地址栏 filters 与快照筛选词", () => {
  it("地址栏 filters 在挂载时应用到筛选状态并保留在地址栏", async () => {
    const pinia = prepareOptionsPinia();
    const { useMetadataStore } = await import("@/options/stores/metadata.ts");
    useMetadataStore(pinia).$save = vi.fn(async () => undefined) as any;

    const router = createSearchRouter();
    await router.push("/search-entity?filters=tags%3AFree");
    const { default: View } = await import("@/options/views/Overview/SearchEntity/Index.vue");
    const view = mountOptionsView(View, { pinia, plugins: [router] });
    try {
      await view.settle(80);
      const { tableCustomFilter } = await import("@/options/views/Overview/SearchEntity/utils/filter.ts");
      expect(tableCustomFilter.tableWaitFilterRef.value).toContain("tags:Free");
      expect(router.currentRoute.value.query.filters).toBe("tags:Free");
    } finally {
      view.unmount();
    }
  });

  it("快照保存的筛选词可恢复，且地址栏 filters 优先于快照筛选词", async () => {
    const pinia = prepareOptionsPinia();
    const { useMetadataStore } = await import("@/options/stores/metadata.ts");
    const metadata = useMetadataStore(pinia);
    metadata.$save = vi.fn(async () => undefined) as any;
    metadata.snapshots["snap-1"] = {
      id: "snap-1",
      name: "s",
      createdAt: 1,
      recordCount: 1,
      filter: "tags:UHD",
    } as any;
    msg.snapshotData = {
      searchKey: "kw",
      searchPlanKey: "all",
      startAt: 1,
      isSearching: false,
      searchPlan: {},
      searchResult: [
        { site: "mteam", id: "1", uniqueId: "mteam-1", title: "t", tags: [{ name: "Free" }] },
      ],
    };

    const router = createSearchRouter();
    await router.push("/search-entity?snapshot=snap-1");
    const { default: View } = await import("@/options/views/Overview/SearchEntity/Index.vue");
    const { tableCustomFilter } = await import("@/options/views/Overview/SearchEntity/utils/filter.ts");

    const view = mountOptionsView(View, { pinia, plugins: [router] });
    try {
      await view.settle(120);
      expect(tableCustomFilter.tableWaitFilterRef.value).toBe("tags:UHD");
    } finally {
      view.unmount();
    }

    await router.push("/search-entity?snapshot=snap-1&filters=tags%3AFree");
    const view2 = mountOptionsView(View, { pinia, plugins: [router] });
    try {
      await view2.settle(120);
      expect(tableCustomFilter.tableWaitFilterRef.value).toBe("tags:Free");
    } finally {
      view2.unmount();
    }
  });
});
