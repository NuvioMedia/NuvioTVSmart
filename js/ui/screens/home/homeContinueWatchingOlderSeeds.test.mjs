import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
const {
  buildWatchedNextUpEvidence,
  continueWatchingCardsAwaitingNextUp,
  stabilizeImmediateContinueWatchingItems,
  withoutAdvancedNextUpCards,
  withoutWatchedNextUpCards
} = await import("./continueWatchingStability.js");

const source = (await readFile(new URL("./homeContinueWatchingLoad.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.now();

const bySortTimestamp = (items = []) =>
  [...items].sort(
    (left, right) =>
      Number(right?.sortTimestamp || right?.updatedAt || 0) -
      Number(left?.sortTimestamp || left?.updatedAt || 0)
  );

function splitCandidates(candidates = [], cutoffMs = 0, maxRecent = 32) {
  const inWindow =
    Number(cutoffMs) > 0
      ? candidates.filter((entry) => Number(entry?.updatedAt || 0) >= cutoffMs)
      : candidates;
  const recent = inWindow.slice(0, maxRecent);
  const recentContentIds = new Set(recent.map((entry) => entry.contentId));
  return {
    recent,
    older: candidates.filter((entry) => !recentContentIds.has(entry.contentId))
  };
}

function buildSeeds({ withinWindow = 40, older = 5 } = {}) {
  const seeds = [];
  for (let index = 0; index < withinWindow; index += 1) {
    seeds.push({
      contentId: `recent-${index}`,
      contentType: "series",
      season: 1,
      episode: 2,
      updatedAt: now - index * DAY_MS
    });
  }
  for (let index = 0; index < older; index += 1) {
    seeds.push({
      contentId: `old-${index}`,
      contentType: "series",
      season: 1,
      episode: 2,
      updatedAt: now - (200 + index) * DAY_MS
    });
  }
  return seeds;
}

function createScreen({
  sourceType = "nuvio_sync",
  daysCap = 0,
  seeds,
  continueWatchingEnabled = true,
  dismissedKeys = [],
  hiddenIds = []
} = {}) {
  const olderPassCalls = [];
  const screen = {
    homeLoadToken: 7,
    homeContinueWatchingLoadGeneration: 3,
    homeContinueWatchingSyncRefreshGeneration: 0,
    continueWatchingDisplay: [],
    continueWatching: [{ contentId: "in-progress", title: "In progress", updatedAt: now }],
    allProgress: [],
    watchedItems: [],
    layoutMode: "modern",
    layoutPrefs: {
      showUnairedNextUp: true,
      continueWatchingSortMode: "default",
      continueWatchingEnabled
    },
    continueWatchingInitialResolved: true,
    hasLoadedOnce: true,
    isInitialHomeLoading: false,
    selectNextUpProgressCandidates: () => seeds,
    enrichContinueWatching: async () => screen.continueWatching,
    refreshWatchedTitleState: () => {},
    persistContinueWatchingSnapshot: () => {},
    clearContinueWatchingSnapshot: () => {},
    syncContinueWatchingHeroFromFocusedCard: () => {},
    scheduleContinueWatchingReleaseRefresh: () => {},
    requestBackgroundRender: () => {},
    maybeStartPendingHomeBackgroundRefresh: () => {},
    releaseInitialHomeLoading: () => {},
    pickInitialHero: () => null
  };
  const context = vm.createContext({
    console,
    Date,
    isLiveContinueWatchingItem,
    internals: {
      Router: { getCurrent: () => "home" },
      watchProgressRepository: {
        getContinueWatchingSourceKey: () => "scope",
        getContinueWatchingSource: () => sourceType,
        getContinueWatchingRemoteProgressState: () => ({ sourceKey: "scope", loaded: true }),
        isHiddenForContinueWatching: (contentId) => hiddenIds.includes(contentId)
      },
      watchedItemsRepository: {},
      StartupSyncService: {
        isCurrentProfilePullPending: () => false,
        getCurrentProfilePullPromise: () => null
      },
      WatchProgressSource: { NUVIO_SYNC: "nuvio_sync", TRAKT: "trakt" },
      buildWatchedTitleIdSet: () => new Set(),
      shouldApplyLateContinueWatchingFocus: () => false,
      shouldProtectContinueWatchingDisplay: () => false,
      CW_MAX_VISIBLE_ITEMS: 300,
      buildVisibleContinueWatchingItems: (items) => items,
      buildContinueWatchingSignature: (items) =>
        (items || []).map((item) => item.contentId).join("|"),
      buildHeroIdentity: () => "",
      sortContinueWatchingItemsForDisplay: bySortTimestamp,
      ContinueWatchingPreferences: { getDismissedNextUpKeys: () => dismissedKeys }
    },
    buildWatchedNextUpEvidence,
    continueWatchingCardsAwaitingNextUp,
    withoutAdvancedNextUpCards,
    withoutWatchedNextUpCards,
    keepsOlderNextUpItem: () => true,
    mergeOlderNextUpItems: (items = [], olderItems = []) => {
      const byContentId = new Map((items || []).map((item) => [item.contentId, item]));
      (olderItems || []).forEach((item) => byContentId.set(item.contentId, item));
      return Array.from(byContentId.values());
    },
    selectOlderNextUpItems: (items = [], seedContentIds = new Set()) =>
      (items || []).filter((item) => seedContentIds.has(item.contentId)),
    stabilizeImmediateContinueWatchingItems,
    selectContinueWatchingDisplayItems: (items) => items,
    splitNextUpCandidates: splitCandidates,
    startHomeOlderNextUpPass: (passScreen, options) => {
      olderPassCalls.push(options);
      return Promise.resolve();
    },
    TraktSettingsStore: { get: () => ({ continueWatchingDaysCap: daysCap }) },
    collectCompletedEpisodeSeeds: () => [],
    isActiveSeriesResume: () => true
  });
  vm.runInContext(`${source}\nglobalThis.startLoad = startHomeContinueWatchingLoad;`, context);
  return {
    screen,
    olderPassCalls,
    load: () =>
      context.startLoad.call(screen, {
        token: 7,
        watchedItemsPromise: Promise.resolve([]),
        progressAllPromise: Promise.resolve([]),
        recentProgressPromise: Promise.resolve(screen.continueWatching),
        progressErrors: {},
        continueWatchingSourceKey: "scope",
        continueWatchingSource: sourceType,
        startupSyncPendingAtLoad: false,
        startupSyncPullPromiseAtLoad: null,
        nextUpSeedOptions: { applyDaysCap: sourceType === "trakt" },
        prefs: screen.layoutPrefs,
        background: false,
        preserveHomeReturnState: false,
        suppressContinueWatchingLoading: false,
        hasExistingContinueWatchingDisplay: false
      })
  };
}

test("the 32 recent lookups stay the same and every other seed goes to the background pass", async () => {
  const env = createScreen({ seeds: buildSeeds() });
  await env.load();

  assert.equal(env.screen.nextUpProgressCandidates.length, 32);
  assert.deepEqual(
    env.screen.nextUpProgressCandidates.map((seed) => seed.contentId),
    buildSeeds()
      .slice(0, 32)
      .map((seed) => seed.contentId)
  );
  assert.equal(env.olderPassCalls.length, 1);
  assert.equal(env.olderPassCalls[0].seeds.length, 13);
  assert.deepEqual(
    Array.from(env.olderPassCalls[0].seeds, (seed) => seed.contentId),
    buildSeeds()
      .slice(32)
      .map((seed) => seed.contentId)
  );
  assert.equal(env.olderPassCalls[0].cutoffMs, 0);
  assert.equal(env.olderPassCalls[0].windowDays, 0);
});

test("a Trakt window still keeps the older seeds for release alerts", async () => {
  const env = createScreen({ sourceType: "trakt", daysCap: 60, seeds: buildSeeds() });
  await env.load();

  assert.equal(env.screen.nextUpProgressCandidates.length, 32);
  assert.equal(env.olderPassCalls.length, 1);
  assert.equal(env.olderPassCalls[0].seeds.length, 13);
  assert.ok(env.olderPassCalls[0].seeds.some((seed) => seed.contentId.startsWith("old-")));
  assert.ok(env.olderPassCalls[0].cutoffMs > 0);
  assert.equal(env.olderPassCalls[0].windowDays, 60);
});

test("a history made only of older shows still runs the background pass", async () => {
  const env = createScreen({
    sourceType: "trakt",
    daysCap: 7,
    seeds: buildSeeds({ withinWindow: 0, older: 5 })
  });
  env.screen.continueWatching = [];
  await env.load();

  assert.equal(env.screen.nextUpProgressCandidates.length, 0);
  assert.equal(env.olderPassCalls.length, 1);
  assert.equal(env.olderPassCalls[0].seeds.length, 5);
});

test("the background pass does not run while Continue Watching is turned off", async () => {
  const env = createScreen({ seeds: buildSeeds(), continueWatchingEnabled: false });
  await env.load();
  assert.equal(env.olderPassCalls.length, 0);
});

test("dismissed and hidden older series are not looked up", async () => {
  const env = createScreen({
    seeds: buildSeeds(),
    dismissedKeys: ["old-0"],
    hiddenIds: ["old-1"]
  });
  await env.load();

  assert.equal(env.olderPassCalls.length, 1);
  const lookedUp = env.olderPassCalls[0].seeds.map((seed) => seed.contentId);
  assert.equal(lookedUp.includes("old-0"), false);
  assert.equal(lookedUp.includes("old-1"), false);
  assert.equal(lookedUp.length, 11);
});

test("a recent seed whose metadata did not load keeps its card and goes to the background pass", async () => {
  const env = createScreen({ seeds: buildSeeds({ withinWindow: 3, older: 0 }) });
  const shown = { contentId: "recent-1", title: "Shown", isNextUp: true, updatedAt: now - DAY_MS };
  env.screen.continueWatchingDisplay = [shown];
  env.screen.enrichContinueWatching = async (items, options) => {
    options.unresolvedNextUpContentIds.add("recent-1");
    return items;
  };
  await env.load();

  assert.deepEqual(
    Array.from(env.screen.continueWatchingDisplay, (item) => item.contentId),
    ["in-progress", "recent-1"]
  );
  assert.equal(env.olderPassCalls.length, 1);
  assert.deepEqual(
    Array.from(env.olderPassCalls[0].seeds, (entry) => entry.contentId),
    ["recent-1"]
  );
  assert.ok(env.olderPassCalls[0].olderSeedContentIds.has("recent-1"));
});

test("the saved card of an older series finished elsewhere leaves the row", async () => {
  const env = createScreen({ seeds: buildSeeds() });
  const card = { contentId: "old-0", title: "Old", isNextUp: true, seedSeason: 1, seedEpisode: 1 };
  env.screen.continueWatchingDisplay = [card, { ...card, contentId: "old-1", seedEpisode: 2 }];
  await env.load();
  const shown = Array.from(env.screen.continueWatchingDisplay, (item) => item.contentId);
  assert.equal(shown.includes("old-0"), false);
  assert.equal(shown.includes("old-1"), true);
});
