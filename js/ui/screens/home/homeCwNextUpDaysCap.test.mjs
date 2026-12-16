import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const source24 = await readFile(
  new URL("./homeScreenMethods-24-schedule-home-lazy-image-hydration.js", import.meta.url),
  "utf8"
).then(stripModule);

const DAY_MS = 24 * 60 * 60 * 1000;

function createEnv({ continueWatchingDaysCap }) {
  const settings = { continueWatchingDaysCap };
  const context = vm.createContext({
    console,
    Date,
    isLiveContinueWatchingItem,
    internals: {
      MODERN_HOME_CONSTANTS: {
        smartTvLazyHydrationDebounceMs: 0,
        verticalScrollSettlePollMs: 0
      },
      HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR: ".home-lazy",
      HOME_LAZY_IMAGE_ROW_SELECTOR: ".home-row",
      HOME_LEGACY_LAZY_HYDRATION_DEBOUNCE_MS: 180,
      HOME_LEGACY_LAZY_HYDRATION_MAX_PER_FRAME: 2,
      Router: { getCurrent: () => "home" },
      getTvRuntimePerformanceProfile: () => ({ isTvRuntime: true }),
      isSeriesTypeForContinueWatching: (type) => String(type || "") === "series",
      isCompletedForContinueWatching: (entry) =>
        Number(entry?.season || 0) > 0 && Number(entry?.episode || 0) > 0,
      episodeKey: (season, episode) => `${Number(season || 0)}:${Number(episode || 0)}`,
      episodeSortKey: (season, episode) => Number(season || 0) * 10000 + Number(episode || 0),
      buildNextUpSeedFromWatchedItem: () => null
    },
    TraktSettingsStore: { get: () => settings },
    SimklRewatchMode: { OFF: "OFF" },
    SimklAuthService: { isAuthenticated: () => false },
    SimklSyncService: { getRewatchRuns: () => [] },
    applyRewatchRunPositions: (seeds) => seeds,
    rescaleHomeArtwork: () => Promise.resolve(null),
    releaseHomeArtwork: () => {},
    shouldRescaleHomeArtwork: () => false,
    getTvArtworkPixelRatio: () => 1,
    getHomeArtworkObjectFit: () => "cover",
    isRescalableArtworkFit: () => false,
    getArtworkEvictIdleMs: () => 0,
    getArtworkEvictMarginPx: () => 1600,
    getDeviceMemoryGb: () => 2
  });
  context.globalThis = context;
  context.innerWidth = 1920;
  context.innerHeight = 1080;
  context.document = { documentElement: { clientWidth: 1920, clientHeight: 1080 } };
  class HTMLElement {}
  class HTMLImageElement extends HTMLElement {}
  context.HTMLElement = HTMLElement;
  context.HTMLImageElement = HTMLImageElement;
  vm.runInContext(`${source24}\nglobalThis.api = createHomeScreenMethods24();`, context);
  return { api: context.api, settings };
}

const seed = (contentId, daysAgo) => ({
  contentId,
  contentType: "series",
  season: 3,
  episode: 4,
  updatedAt: Date.now() - daysAgo * DAY_MS
});

const ids = (items) => Array.from(items, (item) => item.contentId).sort();

test("next-up seeds honour the Continue Watching window setting", () => {
  const recent = seed("recent", 2);
  const old = seed("old", 200);

  const allHistory = createEnv({ continueWatchingDaysCap: 0 }).api;
  assert.deepEqual(ids(allHistory.selectNextUpProgressCandidates([recent, old], [], [])), [
    "old",
    "recent"
  ]);

  const sevenDays = createEnv({ continueWatchingDaysCap: 7 }).api;
  assert.deepEqual(ids(sevenDays.selectNextUpProgressCandidates([recent, old], [], [])), [
    "recent"
  ]);

  const sixtyDays = createEnv({ continueWatchingDaysCap: 60 }).api;
  const hundredDays = seed("hundred", 100);
  assert.deepEqual(ids(sixtyDays.selectNextUpProgressCandidates([recent, hundredDays], [], [])), [
    "recent"
  ]);
});

test("next-up seeds read the setting at call time and can skip the cap", () => {
  const { api, settings } = createEnv({ continueWatchingDaysCap: 7 });
  const old = seed("old", 200);
  assert.deepEqual(ids(api.selectNextUpProgressCandidates([old], [], [])), []);

  settings.continueWatchingDaysCap = 0;
  assert.deepEqual(ids(api.selectNextUpProgressCandidates([old], [], [])), ["old"]);

  settings.continueWatchingDaysCap = 7;
  assert.deepEqual(
    ids(api.selectNextUpProgressCandidates([old], [], [], { applyDaysCap: false })),
    ["old"]
  );
});
