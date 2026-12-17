import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const store = new Map();
globalThis.localStorage = {
  get length() {
    return store.size;
  },
  key: (index) => [...store.keys()][index] ?? null,
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear()
};

const { LocalStore } = await import("../../../core/storage/localStore.js");
const source = (
  await readFile(
    new URL("./settingsScreenMethods-05-render-advanced-section.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

test("manual Continue Watching cache clear only removes the active profile's caches", async () => {
  store.clear();
  const expired = { count: 0 };
  const context = vm.createContext({
    CalendarRepository: {
      expireAll() {
        expired.count += 1;
      }
    },
    DeviceLocalPlayerPreferences: {
      isPlayerStatsHudButtonEnabled: () => false,
      setPlayerStatsHudButtonEnabled() {}
    },
    NO_NEXT_UP_SEEDS_STORAGE_KEY: "homeContinueWatchingNoNextUpSeeds",
    OLDER_NEXT_UP_CHECKS_STORAGE_KEY: "homeContinueWatchingOlderSeedChecks",
    continueWatchingEnrichmentCacheKey: (item) =>
      `${String(item.contentType || item.type || "movie").toLowerCase()}:${item.contentId}:${item.season ?? ""}:${item.episode ?? ""}`,
    internals: {
      LocalStore,
      ExperienceModeStore: { isEssential: () => false },
      ProfileManager: {
        getActiveProfileId: () => "2",
        isStartupSplashEnabled: () => false,
        isRememberLastProfileEnabled: () => false,
        isConfirmExitEnabled: () => false
      },
      CW_DISPLAY_SNAPSHOT_KEY: "homeContinueWatchingDisplaySnapshot",
      CW_ENRICHMENT_CACHE_KEY: "homeContinueWatchingEnrichmentCache",
      LIBRARY_PREMIERE_CACHE_KEY: "homeLibraryPremieres",
      isFastHorizontalNavigationEnabled: () => false,
      SECTION_META: [{ id: "advanced" }],
      t: (key) => key,
      escapeHtml: String
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.create = createSettingsScreenMethods05;`, context);
  const screen = {
    ...context.create(),
    actionMap: new Map(),
    renderSectionHeader: () => "",
    renderActionRow: () => "",
    renderToggleRow: () => "",
    renderNetworkTestsSection: () => ""
  };
  screen.renderAdvancedSection({ experience: { mode: "ADVANCED" } });

  LocalStore.set("homeContinueWatchingDisplaySnapshot", {
    "1:TRAKT": { items: [{ contentId: "tt1", contentType: "movie" }] },
    "2:TRAKT": {
      items: [
        { contentId: "tt2", contentType: "series", season: 1, episode: 2 },
        { contentId: "tt9", contentType: "movie" }
      ]
    },
    "3:SIMKL": {
      items: [
        { contentId: "tt3", contentType: "movie" },
        { contentId: "tt9", contentType: "movie" }
      ]
    }
  });
  LocalStore.set("homeContinueWatchingEnrichmentCache", {
    "movie:tt1::": { title: "profile 1" },
    "series:tt2:1:2": { title: "profile 2" },
    "series:tt2:1:2:legacy": { title: "keep unrelated" },
    "movie:tt9::": { title: "profile 2 movie" },
    "movie:tt9:0:0": { title: "profile 2 movie legacy" },
    "movie:tt3::": { title: "profile 3" }
  });
  for (const key of [
    "homeLibraryPremieres",
    "homeContinueWatchingNoNextUpSeeds",
    "homeContinueWatchingOlderSeedChecks"
  ]) {
    LocalStore.set(key, { 1: { keep: "main" }, 2: { secret: "old" }, 3: { keep: "other" } });
  }
  screen.actionMap.get("advanced:clearContinueWatchingCache")();

  assert.equal(screen.advancedCacheCleared, true);
  assert.equal(expired.count, 1);
  assert.deepEqual(Object.keys(LocalStore.get("homeContinueWatchingDisplaySnapshot", {})), [
    "1:TRAKT",
    "3:SIMKL"
  ]);
  assert.deepEqual(
    Object.keys(LocalStore.get("homeContinueWatchingEnrichmentCache", {})).sort(),
    ["movie:tt1::", "movie:tt3::", "movie:tt9::", "movie:tt9:0:0"].sort()
  );
  for (const key of [
    "homeLibraryPremieres",
    "homeContinueWatchingNoNextUpSeeds",
    "homeContinueWatchingOlderSeedChecks"
  ]) {
    assert.deepEqual(LocalStore.get(key, null), { 1: { keep: "main" }, 3: { keep: "other" } }, key);
  }
});
