import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { mergeRefreshedHomeRows } from "./homeRowMerge.js";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { createHomeRowCompletionMethods } = await import("./homeRowCompletion.js");

const loadDataSource = (
  await readFile(new URL("./homeScreenMethods-21-load-data.js", import.meta.url), "utf8")
)
  .replace(/^import [\s\S]*?;$/gm, "")
  .replace(/^export /gm, "");

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeCatalog(index) {
  return {
    id: `cat-${index}`,
    name: `Catalog ${index}`,
    apiType: "movie"
  };
}

function makeRow(index, source) {
  return {
    addonBaseUrl: "https://addon.example/manifest.json",
    addonId: "addon",
    addonName: "Addon",
    catalogId: `cat-${index}`,
    catalogName: `Catalog ${index}`,
    type: "movie",
    homeCatalogKey: `addon:movie:cat-${index}`,
    homeCatalogDisableKey: `addon:movie:cat-${index}`,
    source,
    result: { status: "success", data: { items: [{ id: `item-${index}-${source}` }] } }
  };
}

function createHarness({ catalogCount, initialCount = 4, extraSavedRows = [] }) {
  const catalogList = Array.from({ length: catalogCount }, (_, idx) => makeCatalog(idx + 1));
  const savedRows = [
    ...Array.from({ length: catalogCount }, (_, idx) => makeRow(idx + 1, "snapshot")),
    ...extraSavedRows
  ];
  const snapshotRead = deferred();
  const initialGate = deferred();
  const deferredGate = deferred();
  const snapshotWrites = [];
  const rowCountsAfterSnapshot = [];
  let snapshotPainted = false;

  const internals = {
    Router: { getCurrent: () => "home" },
    addonRepository: {
      getInstalledAddons: async () => [
        {
          baseUrl: "https://addon.example/manifest.json",
          id: "addon",
          displayName: "Addon",
          catalogs: catalogList
        }
      ],
      getInstalledAddonUrls: () => [],
      isAddonEnabled: () => true,
      getCachedInstalledAddons: () => []
    },
    catalogRepository: {
      getCatalog: async () => ({ status: "success", data: { items: [] } })
    },
    watchProgressRepository: {
      getContinueWatchingSourceKey: () => "local",
      getContinueWatchingSource: () => "local",
      getAllForContinueWatching: async () => [],
      getRecent: async () => []
    },
    watchedItemsRepository: {
      getAll: async () => []
    },
    LayoutPreferences: {
      get: () => ({
        homeLayout: "modern",
        continueWatchingEnabled: false,
        heroSectionEnabled: false
      })
    },
    HomeCatalogStore: {
      ensureOrderKeys: (keys) => keys,
      get: () => ({})
    },
    CollectionsStore: { get: () => [] },
    ProfileManager: { getActiveProfileId: () => "1" },
    StartupSyncService: {
      isCurrentProfilePullPending: () => false,
      getCurrentProfilePullPromise: () => null
    },
    WatchProgressSource: { NUVIO_SYNC: "nuvio_sync" },
    buildWatchedTitleIdSet: () => new Set(),
    buildCatalogOrderKey: (addonId, type, catalogId) => `${addonId}:${type}:${catalogId}`,
    catalogShouldShowOnHome: () => true,
    catalogSkipStep: () => 20,
    catalogSupportsExtra: () => false,
    selectHeroOnlyCatalogDescriptors: () => [],
    selectHomeCatalogDescriptorsToLoad: (descriptors) => descriptors,
    getSidebarProfileState: async () => null,
    CW_MAX_VISIBLE_ITEMS: 20,
    HOME_ADDON_MANIFEST_TIMEOUT_MS: 5000,
    HOME_PERF_DEBUG: false,
    mergeRefreshedHomeRows,
    shouldApplyLateContinueWatchingFocus: () => false,
    homePerfNow: () => 0,
    logHomePerf: () => {},
    getContinueWatchingNextUpSeedOptions: () => ({}),
    buildSidebarProfileSignature: () => "",
    buildHeroIdentity: () => ""
  };

  const HomeCatalogSnapshotStore = {
    read: () => snapshotRead.promise,
    write: async ({ rows }) => {
      snapshotWrites.push(rows.map((row) => ({ key: row.homeCatalogKey, source: row.source })));
      return true;
    }
  };

  const methods = new Function(
    "internals",
    "catalogRequiredExtraDefaults",
    "startHomeContinueWatchingLoad",
    "HomeCatalogSnapshotStore",
    "buildHomeCatalogSnapshotKey",
    `${loadDataSource}\nreturn createHomeScreenMethods21();`
  )(
    internals,
    () => ({}),
    () => {},
    HomeCatalogSnapshotStore,
    () => "profile-1:key"
  );

  const fetchCalls = [];
  const screen = {
    ...createHomeRowCompletionMethods({ isHomeActive: () => true }),
    homeLoadToken: 1,
    hasLoadedOnce: false,
    rows: [],
    heroCandidates: [],
    heroItem: null,
    collections: [],
    sidebarProfile: null,
    lastHomeCatalogSnapshotWriteAt: 0,
    buildSyncSensitiveHomeSignature: () => "",
    buildHomeRouteInputSignature: () => "sig",
    getInitialCatalogLoadCount: () => initialCount,
    getDeferredCatalogBatchSize: () => 4,
    isPerformanceConstrained: () => true,
    isLegacyTvRuntime: () => false,
    sortAndFilterRows: (rows) => rows.slice(),
    refreshHeroCandidates() {},
    enrichShownHero: async () => {},
    pickInitialHero: () => null,
    releaseInitialHomeLoading: () => {},
    maybeStartPendingHomeBackgroundRefresh: () => {},
    refreshWatchedTitleState: async () => {},
    retryPendingCatalogRows: () => {},
    requestBackgroundRender: () => {
      if (snapshotPainted) rowCountsAfterSnapshot.push(screen.rows.length);
    },
    render: () => {
      if (screen.hasLoadedOnce) snapshotPainted = true;
      if (snapshotPainted) rowCountsAfterSnapshot.push(screen.rows.length);
    },
    fetchCatalogRows: async (descriptors, options = {}) => {
      if (!descriptors.length) return [];
      const isInitial = fetchCalls.length === 0;
      fetchCalls.push({ descriptors, options, isInitial });
      const gate = isInitial ? initialGate.promise : deferredGate.promise;
      await gate;
      const rows = descriptors.map((descriptor) => {
        const index = Number(descriptor.catalogId.replace("cat-", ""));
        return makeRow(index, "network");
      });
      if (typeof options.onRow === "function") {
        rows.forEach((row) => options.onRow(row));
      }
      return rows;
    },
    loadData: methods.loadData
  };

  return {
    screen,
    savedRows,
    snapshotRead,
    initialGate,
    deferredGate,
    snapshotWrites,
    rowCountsAfterSnapshot
  };
}

for (const catalogCount of [8, 24]) {
  test(`cold launch keeps all ${catalogCount} saved rows when the first 4 catalogs finish`, async () => {
    const harness = createHarness({ catalogCount, initialCount: 4 });
    const loadPromise = harness.screen.loadData({ background: false });

    harness.snapshotRead.resolve(harness.savedRows);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.screen.rows.length, catalogCount);

    harness.initialGate.resolve();
    await loadPromise;

    assert.equal(harness.screen.rows.length, catalogCount);
    assert.deepEqual(
      harness.screen.rows.slice(0, 4).map((row) => row.source),
      ["network", "network", "network", "network"]
    );
    assert.equal(
      harness.screen.rows.slice(4).every((row) => row.source === "snapshot"),
      true
    );
    assert.equal(harness.rowCountsAfterSnapshot.length > 0, true);
    assert.equal(
      harness.rowCountsAfterSnapshot.every((count) => count === catalogCount),
      true
    );
    assert.equal(harness.snapshotWrites.length, 0);

    harness.deferredGate.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.screen.rows.length, catalogCount);
    assert.equal(
      harness.screen.rows.every((row) => row.source === "network"),
      true
    );
    assert.equal(harness.snapshotWrites.length, 1);
    assert.equal(harness.snapshotWrites[0].length, catalogCount);
    assert.equal(
      harness.snapshotWrites[0].every((row) => row.source === "network"),
      true
    );
  });
}

test("restored rows are saved right away when no other catalog follows", async () => {
  const harness = createHarness({ catalogCount: 4, initialCount: 4 });
  const loadPromise = harness.screen.loadData({ background: false });
  harness.snapshotRead.resolve(harness.savedRows);
  await new Promise((resolve) => setImmediate(resolve));
  harness.initialGate.resolve();
  await loadPromise;
  assert.equal(harness.snapshotWrites.length, 1);
});

test("cold launch drops saved rows whose catalogs are no longer configured", async () => {
  const removedRow = makeRow(99, "snapshot");
  const harness = createHarness({
    catalogCount: 8,
    initialCount: 4,
    extraSavedRows: [removedRow]
  });
  const loadPromise = harness.screen.loadData({ background: false });

  harness.snapshotRead.resolve(harness.savedRows);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.screen.rows.length, 9);

  harness.initialGate.resolve();
  await loadPromise;

  assert.equal(harness.screen.rows.length, 8);
  assert.equal(
    harness.screen.rows.some((row) => row.homeCatalogKey === removedRow.homeCatalogKey),
    false
  );

  harness.deferredGate.resolve();
  await new Promise((resolve) => setImmediate(resolve));
});

test("cold launch ignores a late snapshot after network rows have painted", async () => {
  const harness = createHarness({ catalogCount: 8, initialCount: 4 });
  const loadPromise = harness.screen.loadData({ background: false });

  harness.initialGate.resolve();
  await loadPromise;
  assert.equal(harness.screen.rows.length, 4);
  assert.equal(
    harness.screen.rows.every((row) => row.source === "network"),
    true
  );

  assert.equal(harness.snapshotWrites.length, 1);

  harness.snapshotRead.resolve(harness.savedRows);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.screen.rows.length, 4);

  harness.deferredGate.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.screen.rows.length, 8);
});
