import assert from "node:assert/strict";
import test from "node:test";
import {
  NORMALIZED_CW_SYMBOL,
  normalizeContinueWatchingItem,
  isPresentableContinueWatchingItem,
  buildVisibleContinueWatchingItems,
  buildCompleteContinueWatchingDisplay,
  selectContinueWatchingDisplayItems,
  hasContinueWatchingHeroMetadata,
  needsContinueWatchingMetadataRefresh
} from "./homeScreenHelpers-09-normalize-continue-watching-item.js";
import { startHomeContinueWatchingLoad } from "./homeContinueWatchingLoad.js";
import * as internals from "./homeScreenContext.js";

function withContentTypeReadCounter(base, contentType = "movie") {
  let reads = 0;
  const item = { ...base };
  // Non-enumerable getter is read exclusively by normalizeContinueWatchingItem(item)
  // and not by object spread ({ ...resolvedItem }), giving an exact per-item normalization count.
  Object.defineProperty(item, "contentType", {
    enumerable: false,
    configurable: true,
    get() {
      reads += 1;
      return contentType;
    }
  });
  return {
    item,
    getReads: () => reads
  };
}

test("normalizeContinueWatchingItem stamps non-enumerable NORMALIZED_CW_SYMBOL and is reference-idempotent", () => {
  const raw = {
    contentId: "tt1234567",
    contentType: "series",
    title: "Example Show",
    season: 2,
    episode: 5,
    poster: "https://img.example/poster.jpg",
    description: "Pilot synopsis",
    imdbRating: "8.4"
  };

  const first = normalizeContinueWatchingItem(raw);
  assert.ok(first);
  assert.equal(first[NORMALIZED_CW_SYMBOL], true);

  const descriptor = Object.getOwnPropertyDescriptor(first, NORMALIZED_CW_SYMBOL);
  assert.deepEqual(descriptor, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false
  });
  assert.equal(Object.keys(first).includes(String(NORMALIZED_CW_SYMBOL)), false);
  assert.doesNotThrow(() => JSON.stringify(first));

  const second = normalizeContinueWatchingItem(first);
  assert.strictEqual(
    second,
    first,
    "re-normalizing a normalized CW item must return the same object reference"
  );
  assert.equal(normalizeContinueWatchingItem(null), null);
});

test("single-pass helpers avoid double normalization and preserve reference identity", () => {
  const tracked = withContentTypeReadCounter(
    {
      contentId: "tt2000001",
      title: "Tracked Movie",
      poster: "https://img.example/movie.jpg",
      description: "Story overview",
      genres: ["Drama"]
    },
    "movie"
  );

  const visible = buildVisibleContinueWatchingItems([tracked.item], { requireArtwork: true });
  assert.equal(visible.length, 1);
  assert.equal(
    tracked.getReads(),
    1,
    "buildVisibleContinueWatchingItems must normalize each raw item only once"
  );
  assert.equal(visible[0][NORMALIZED_CW_SYMBOL], true);

  // Passing already-normalized items through downstream helpers keeps exact object references
  // without cloning or re-normalizing.
  const normalized = visible[0];
  let normalizedTitleReads = 0;
  const wrappedNormalized = new Proxy(normalized, {
    get(target, prop, receiver) {
      if (prop === "title") {
        normalizedTitleReads += 1;
      }
      return Reflect.get(target, prop, receiver);
    }
  });
  assert.strictEqual(normalizeContinueWatchingItem(wrappedNormalized), wrappedNormalized);
  assert.equal(
    normalizedTitleReads,
    0,
    "normalizeContinueWatchingItem fast-path must return before reading title"
  );

  assert.equal(isPresentableContinueWatchingItem(normalized, { requireArtwork: true }), true);
  assert.equal(hasContinueWatchingHeroMetadata(normalized), true);
  assert.equal(needsContinueWatchingMetadataRefresh([normalized]), false);
  assert.strictEqual(buildCompleteContinueWatchingDisplay([normalized])[0], normalized);
  assert.strictEqual(selectContinueWatchingDisplayItems([normalized])[0], normalized);

  // needsContinueWatchingMetadataRefresh normalizes a raw item missing hero metadata only once.
  const incomplete = withContentTypeReadCounter(
    {
      contentId: "tt2000002",
      title: "No Description Movie",
      poster: "https://img.example/movie2.jpg"
    },
    "movie"
  );
  assert.equal(needsContinueWatchingMetadataRefresh([incomplete.item]), true);
  assert.equal(incomplete.getReads(), 1);
});

test("selectContinueWatchingDisplayItems runs a single pass and matches strict/loose/fallback selection parity", () => {
  // Case 1: All items have meaningful title + artwork -> returns strict list in one pass.
  const a = withContentTypeReadCounter({
    contentId: "tt3000001",
    title: "Alpha",
    poster: "https://img.example/a.jpg"
  });
  const b = withContentTypeReadCounter({
    contentId: "tt3000002",
    title: "Beta",
    backdrop: "https://img.example/b.jpg"
  });
  const strictSelected = selectContinueWatchingDisplayItems([a.item, b.item]);
  assert.deepEqual(
    strictSelected.map((item) => item.contentId),
    ["tt3000001", "tt3000002"]
  );
  assert.equal(a.getReads(), 1);
  assert.equal(b.getReads(), 1);

  // Case 2: One item has meaningful title but no artwork -> loose matches fallback length, strict is shorter.
  const c = withContentTypeReadCounter({
    contentId: "tt3000003",
    title: "Complete",
    poster: "https://img.example/c.jpg"
  });
  const d = withContentTypeReadCounter({
    contentId: "tt3000004",
    title: "Title Only"
  });
  const looseSelected = selectContinueWatchingDisplayItems([c.item, d.item]);
  assert.deepEqual(
    looseSelected.map((item) => item.contentId),
    ["tt3000003", "tt3000004"]
  );
  assert.equal(c.getReads(), 1);
  assert.equal(d.getReads(), 1);

  // Case 3: One item has only raw contentId (no meaningful title, no artwork) -> falls back to all items with contentId.
  const e = withContentTypeReadCounter({
    contentId: "tt3000005",
    title: "With Art",
    poster: "https://img.example/e.jpg"
  });
  const f = withContentTypeReadCounter({ contentId: "tt3000006" });
  const fallbackSelected = selectContinueWatchingDisplayItems([e.item, f.item]);
  assert.deepEqual(
    fallbackSelected.map((item) => item.contentId),
    ["tt3000005", "tt3000006"]
  );
  assert.equal(e.getReads(), 1);
  assert.equal(f.getReads(), 1);

  // Case 4: Null/empty inputs are ignored safely.
  assert.deepEqual(selectContinueWatchingDisplayItems([null, undefined]), []);
  assert.deepEqual(selectContinueWatchingDisplayItems([]), []);
});

test("startHomeContinueWatchingLoad normalizes enriched CW items once via selectContinueWatchingDisplayItems", async () => {
  const originalGetCurrent = internals.Router.getCurrent;
  const originalSourceKey = internals.watchProgressRepository.getContinueWatchingSourceKey;
  const originalRemoteState =
    internals.watchProgressRepository.getContinueWatchingRemoteProgressState;
  const originalDismissed = internals.ContinueWatchingPreferences.getDismissedNextUpKeys;

  internals.Router.getCurrent = () => "home";
  internals.watchProgressRepository.getContinueWatchingSourceKey = () => "local";
  internals.watchProgressRepository.getContinueWatchingRemoteProgressState = () => ({
    sourceKey: "local",
    loaded: true
  });
  internals.ContinueWatchingPreferences.getDismissedNextUpKeys = () => [];

  const trackedEnriched = withContentTypeReadCounter({
    contentId: "tt4000001",
    title: "Enriched Film",
    poster: "https://img.example/enriched.jpg"
  });

  try {
    const screen = {
      homeLoadToken: 1,
      homeContinueWatchingLoadGeneration: 0,
      homeContinueWatchingSyncRefreshGeneration: 0,
      continueWatchingDisplay: [],
      continueWatchingInitialResolved: false,
      continueWatchingLoading: false,
      hasLoadedOnce: true,
      isInitialHomeLoading: false,
      layoutMode: "modern",
      layoutPrefs: { continueWatchingEnabled: true },
      heroItem: null,
      refreshWatchedTitleState: async () => {},
      selectNextUpProgressCandidates: () => [],
      persistContinueWatchingSnapshot: () => {},
      clearContinueWatchingSnapshot: () => {},
      releaseInitialHomeLoading: () => {},
      pickInitialHero: () => null,
      requestBackgroundRender: () => {},
      maybeStartPendingHomeBackgroundRefresh: () => {},
      enrichContinueWatching: async () => [trackedEnriched.item]
    };

    await startHomeContinueWatchingLoad.call(screen, {
      token: 1,
      watchedItemsPromise: Promise.resolve([]),
      progressAllPromise: Promise.resolve([]),
      recentProgressPromise: Promise.resolve([
        { contentId: "tt4000001", contentType: "movie", title: "Enriched Film" }
      ]),
      progressErrors: { all: null, recent: null },
      continueWatchingSourceKey: "local",
      continueWatchingSource: "local",
      startupSyncPendingAtLoad: false,
      startupSyncPullPromiseAtLoad: null,
      nextUpSeedOptions: {},
      prefs: {},
      background: false,
      preserveHomeReturnState: true,
      suppressContinueWatchingLoading: true,
      hasExistingContinueWatchingDisplay: false
    });

    assert.equal(screen.continueWatchingDisplay.length, 1);
    assert.equal(screen.continueWatchingDisplay[0].contentId, "tt4000001");
    assert.equal(screen.continueWatchingDisplay[0][NORMALIZED_CW_SYMBOL], true);
    assert.equal(
      trackedEnriched.getReads(),
      1,
      "enriched items must be normalized exactly once instead of 3-5x across strict/fallback/loose passes"
    );
  } finally {
    internals.Router.getCurrent = originalGetCurrent;
    internals.watchProgressRepository.getContinueWatchingSourceKey = originalSourceKey;
    internals.watchProgressRepository.getContinueWatchingRemoteProgressState = originalRemoteState;
    internals.ContinueWatchingPreferences.getDismissedNextUpKeys = originalDismissed;
  }
});
