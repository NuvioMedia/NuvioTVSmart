import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";
import {
  buildLibraryPremiereCards,
  hasLibraryPremiereCache,
  isPremiereStillEligible,
  libraryPremiereCandidates,
  mergeLibraryPremiereCards,
  readLibraryPremiereCache,
  refreshLibraryPremiereEntries,
  writeLibraryPremiereCache
} from "./libraryPremieres.js";

const strip = (source) =>
  source
    .replace(/^import [\s\S]*?";$/gm, "")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");

const source = strip(
  await readFile(
    new URL("./homeScreenMethods-27-enrich-continue-watching.js", import.meta.url),
    "utf8"
  )
);

function buildContext({ libraryItems }) {
  const timers = [];
  const calls = { library: 0, meta: 0, tmdb: 0, writes: 0 };
  const context = vm.createContext({
    console,
    Date,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    },
    isLiveContinueWatchingItem,
    buildLibraryPremiereCards,
    hasLibraryPremiereCache,
    isPremiereStillEligible,
    libraryPremiereCandidates,
    mergeLibraryPremiereCards,
    readLibraryPremiereCache: () => [],
    refreshLibraryPremiereEntries,
    writeLibraryPremiereCache: () => {
      calls.writes += 1;
    },
    resolveContinueWatchingEpisodeRating: async () => null,
    dedupeContinueWatchingInProgress: (items) => items,
    isServerContentId: () => false,
    resolveContinueWatchingSeriesContentId: (contentId) => contentId,
    internals: {
      Router: { getCurrent: () => "home" },
      mapWithConcurrency: async (items, _limit, worker) =>
        Promise.all(items.map((item) => worker(item))),
      TmdbService: {},
      TmdbMetadataService: {},
      TmdbSettingsStore: {},
      TMDB_API_KEY: "",
      CW_MAX_ENRICHMENT_CONCURRENCY: 4,
      CW_MAX_VISIBLE_ITEMS: 300,
      firstNonEmpty: (...values) => values.find((value) => value != null && value !== ""),
      prettyId: (value) => String(value || ""),
      resolveImdbRating: () => null,
      parseRuntimeMinutes: () => 0,
      isCollectionFolderItem: () => false,
      normalizeCollectionFolderItem: (item) => item,
      normalizeHomeRowItem: (row, item) => item,
      withTimeout: async (promise) => promise,
      isSeriesTypeForContinueWatching: () => true,
      findEpisodeEntry: () => null,
      sortContinueWatchingItemsForDisplay: (items) => items,
      normalizeCatalogItem: (item) => item,
      isCloudContinueWatchingItem: () => false,
      needsContinueWatchingMetadataRefresh: () => false,
      applyCachedContinueWatchingEnrichment: (item) => item,
      saveContinueWatchingEnrichments: () => {},
      libraryRepository: {
        getItems: async () => {
          calls.library += 1;
          return libraryItems;
        }
      },
      metaRepository: {
        getMetaFromAllAddons: async () => {
          calls.meta += 1;
          return {
            status: "success",
            data: {
              name: "Show",
              videos: [
                {
                  id: "tt1:1:1",
                  season: 1,
                  episode: 1,
                  title: "Pilot",
                  released: new Date().toISOString()
                }
              ]
            }
          };
        }
      },
      ProfileManager: { getActiveProfileId: () => "1" },
      ContinueWatchingPreferences: { getDismissedNextUpKeys: () => [] }
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.api = createHomeScreenMethods27();`, context);

  const screen = Object.assign(Object.create(context.api), {
    layoutPrefs: { showPremieresInCw: true, continueWatchingEnabled: true },
    homeLoadToken: 1,
    continueWatchingDisplay: [],
    async enrichContinueWatchingMetaWithTmdb(meta) {
      calls.tmdb += 1;
      return meta;
    }
  });

  return { screen, timers, calls };
}

function candidate() {
  return {
    id: "tt1",
    type: "series",
    name: "Show",
    releaseInfo: "2026",
    listedAt: Date.now(),
    listKeys: ["watchlist"]
  };
}

test("premiere metadata refresh waits five seconds and enriches the first episode like other Next Up cards", async () => {
  const { screen, timers, calls } = buildContext({ libraryItems: [candidate()] });

  screen.refreshLibraryPremieresInBackground({ shouldContinue: () => true });

  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 5000);
  assert.equal(calls.library, 0, "the startup catalog must finish before the refresh starts");

  timers[0].fn();
  await screen._libraryPremiereRefreshPromise;

  assert.equal(calls.library, 1);
  assert.equal(calls.meta, 1);
  // Android d9cd4d40: the same enrichment as the other Next Up cards, under the same TMDB settings.
  assert.equal(calls.tmdb, 1, "premiere cards go through the Continue Watching TMDB enrichment");
  assert.equal(calls.writes, 1);
  assert.equal(screen._libraryPremiereRefreshTimer, null);
});

test("a route change before the delay cancels the refresh without throttling the next visit", () => {
  const { screen, timers, calls } = buildContext({ libraryItems: [candidate()] });

  screen.refreshLibraryPremieresInBackground({ shouldContinue: () => true });
  screen.homeLoadToken = 2;
  timers[0].fn();

  assert.equal(calls.library, 0);
  assert.equal(screen._libraryPremiereRefreshAt, 0);
});
