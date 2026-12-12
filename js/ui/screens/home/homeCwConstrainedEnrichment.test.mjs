import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

const strip = (source) =>
  source
    .replace(/^import [\s\S]*?";$/gm, "")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");

const enrichSource = strip(
  await readFile(
    new URL("./homeScreenMethods-27-enrich-continue-watching.js", import.meta.url),
    "utf8"
  )
);

function createEnrichContext() {
  const cacheCalls = [];
  const context = vm.createContext({
    isLiveContinueWatchingItem,
    internals: {
      Router: {},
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
      isSeriesTypeForContinueWatching: () => false,
      findEpisodeEntry: () => null,
      sortContinueWatchingItemsForDisplay: (items) => items,
      normalizeCatalogItem: (item) => item,
      isCloudContinueWatchingItem: () => false,
      needsContinueWatchingMetadataRefresh: () => true,
      applyCachedContinueWatchingEnrichment: (item) => {
        cacheCalls.push(item.contentId);
        return { ...item, title: `cached:${item.title}` };
      },
      saveContinueWatchingEnrichments: () => {}
    },
    resolveContinueWatchingSeriesContentId: (contentId) => contentId,
    resolveContinueWatchingEpisodeRating: async () => null,
    isServerContentId: () => false,
    dedupeContinueWatchingInProgress: (items) => items
  });
  context.globalThis = context;
  vm.runInContext(`${enrichSource}\nglobalThis.api = createHomeScreenMethods27();`, context);
  return { api: context.api, cacheCalls };
}

function buildItems(count) {
  return Array.from({ length: count }, (_, index) => ({
    contentId: `tt${1000 + index}`,
    contentType: "movie",
    title: `Movie ${index}`,
    poster: `https://img/poster-${index}.jpg`
  }));
}

function createScreen(api, { constrained, batchSize, sortMode = "default" } = {}) {
  const fetched = [];
  return {
    screen: Object.assign(Object.create(api), {
      layoutPrefs: { continueWatchingSortMode: sortMode },
      isPerformanceConstrained: () => constrained,
      getContinueWatchingRenderBatchSize: () => batchSize,
      async fetchMetaForContinueWatching(_type, contentId) {
        fetched.push(contentId);
        return {
          id: contentId,
          type: "movie",
          name: `meta:${contentId}`,
          poster: `https://img/meta-${contentId}.jpg`
        };
      },
      async enrichContinueWatchingMetaWithTmdb(meta) {
        return meta;
      },
      async buildNextUpItems() {
        return [];
      }
    }),
    fetched
  };
}

const emptyOptions = {
  forceRefreshMetadata: true,
  allProgress: [],
  watchedItems: [],
  nextUpProgressCandidates: []
};

test("a constrained TV enriches only the first rendered batch", async () => {
  const { api } = createEnrichContext();
  const { screen, fetched } = createScreen(api, { constrained: true, batchSize: 2 });
  const items = buildItems(5);

  const result = await api.enrichContinueWatching.call(screen, items, emptyOptions);

  assert.equal(fetched.length, 2);
  assert.deepEqual(fetched, ["tt1000", "tt1001"]);
  assert.deepEqual(
    Array.from(result, (item) => item.contentId),
    items.map((item) => item.contentId)
  );
  assert.equal(result[0].title, "meta:tt1000");
  // Items beyond the batch stay in the row, reusing cached enrichment without
  // starting another metadata lookup.
  assert.equal(result[4].title, "cached:Movie 4");
});

test("a constrained TV enriches the whole row when all cards are rendered at once", async () => {
  const { api } = createEnrichContext();
  const { screen, fetched } = createScreen(api, {
    constrained: true,
    batchSize: 2,
    sortMode: "split_upcoming"
  });

  await api.enrichContinueWatching.call(screen, buildItems(5), emptyOptions);

  assert.equal(fetched.length, 5);
});

test("a modern TV keeps the existing enrichment pass", async () => {
  const { api } = createEnrichContext();
  const { screen, fetched } = createScreen(api, { constrained: false, batchSize: 2 });

  await api.enrichContinueWatching.call(screen, buildItems(5), emptyOptions);

  assert.equal(fetched.length, 5);
});
