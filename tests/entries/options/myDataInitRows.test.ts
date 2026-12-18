import { describe, expect, it, vi } from "vitest";
import { shallowRef } from "vue";
import { prepareOptionsPinia } from "../../helpers/optionsView.ts";

const loadMetadata = vi.hoisted(() => vi.fn());
vi.mock("@/options/views/Overview/MyData/utils/siteMetadata.ts", () => ({
  loadAllAddedSiteMetadata: loadMetadata,
  isSiteOffline: () => false,
}));
vi.mock("@/options/views/Overview/MyData/utils/format.ts", () => ({
  fixUserInfo: (info: unknown) => info,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

const siteMeta = (id: string) => ({
  id,
  type: "private",
  combinedSiteName: id,
  isDead: false,
  isOffline: false,
  hasUserInfo: true,
});

describe("MyData initTableData", () => {
  const pinia = prepareOptionsPinia();

  it("1PTBar 在首次刷新前按保存的等级名称恢复显示与升级目标", async () => {
    const cache = await import("@/options/views/Overview/MyData/utils/siteMetadataCache.ts");
    const { siteMetadata } = await import("@ptd/site/definitions/1ptba.ts");
    const { getNextLevelUnMet } = await import("@ptd/site/utils/level.ts");
    const { EResultParseStatus } = await import("@ptd/site/types.ts");
    const { tableData, perSiteLastUserData } = await import("@/options/views/Overview/MyData/utils/lastUserData.ts");
    const levels = shallowRef<NonNullable<typeof siteMetadata.levelRequirements>>([]);
    const metadata = vi.spyOn(cache, "getSiteLevelMetadata").mockImplementation(() => ({
      levelRequirements: levels.value,
      loaded: levels.value.length > 0,
      userInfo: undefined,
    }));
    try {
      const old = {
        site: "1ptba",
        siteName: "1PTBar",
        siteUserConfig: {},
        levelId: 1,
        levelName: "Power User",
        status: EResultParseStatus.success,
        updateAt: 1,
        downloaded: 0,
        ratio: 0,
      };
      perSiteLastUserData.value = { "1ptba": old, other: { ...old, site: "other" } };
      expect(tableData.value[0].levelId).toBe(1);
      levels.value = siteMetadata.levelRequirements!;
      const [row, other] = tableData.value;
      expect(levels.value.find((level) => level.id === row.levelId)?.name).toBe("Power User");
      expect(getNextLevelUnMet(row, levels.value).level?.name).toBe("Elite User");
      expect(other.levelId).toBe(1);
      expect(old.levelId).toBe(1);

      perSiteLastUserData.value["1ptba"] = { ...old, levelName: "Peasant" };
      expect(tableData.value[0].levelId).toBe(1);
    } finally {
      metadata.mockRestore();
      perSiteLastUserData.value = {};
    }
  });

  it("重建时移除旧行，并忽略迟到的旧轮次", async () => {
    const { useMetadataStore } = await import("@/options/stores/metadata.ts");
    const { initTableData, perSiteLastUserData, isTableDataLoading } =
      await import("@/options/views/Overview/MyData/utils/lastUserData.ts");
    const meta = useMetadataStore(pinia);
    const old = deferred<Record<string, any>>();
    loadMetadata
      .mockReset()
      .mockReturnValueOnce(old.promise)
      .mockImplementation(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, siteMeta(id)])));
    perSiteLastUserData.value = { removed: { site: "removed" } as any };
    meta.sites = { a: { id: "a" } as any };
    const first = initTableData();
    await vi.waitFor(() => expect(loadMetadata).toHaveBeenCalledTimes(1));
    meta.sites = { b: { id: "b" } as any };
    const second = initTableData();
    await second;
    expect(Object.keys(perSiteLastUserData.value)).toEqual(["b"]);
    old.resolve({ a: siteMeta("a") });
    await first;
    expect(Object.keys(perSiteLastUserData.value)).toEqual(["b"]);
    expect(isTableDataLoading.value).toBe(false);

    meta.sites = {};
    await initTableData();
    expect(perSiteLastUserData.value).toEqual({});
  });
});
