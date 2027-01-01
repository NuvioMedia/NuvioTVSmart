import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import {
  watchedItemIdentityValues,
  watchedItemsShareIdentity
} from "../../../data/repository/watchedIdentity.js";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
const { buildWatchedNextUpEvidence, withoutWatchedNextUpCards } =
  await import("./continueWatchingStability.js");

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [src24, src25, src26] = await Promise.all([
  readFile(
    new URL("./homeScreenMethods-24-schedule-home-lazy-image-hydration.js", import.meta.url),
    "utf8"
  ).then(stripModule),
  readFile(
    new URL("./homeScreenMethods-25-build-episode-progress-index.js", import.meta.url),
    "utf8"
  ).then(stripModule),
  readFile(new URL("./homeScreenMethods-26-build-next-up-items.js", import.meta.url), "utf8").then(
    stripModule
  )
]);

function createMethods24() {
  const context = vm.createContext({
    internals: {
      episodeKey: (season, episode) => `${Number(season)}:${Number(episode)}`,
      watchedItemIdentityValues
    }
  });
  vm.runInContext(`${src24}\nglobalThis.api = createHomeScreenMethods24();`, context);
  return context.api;
}

function createMethods25() {
  const context = vm.createContext({
    watchProgressRepository: { isHiddenForContinueWatching: () => false },
    internals: {
      watchedItemsShareIdentity,
      episodeKey: (season, episode) => `${Number(season)}:${Number(episode)}`,
      isCompletedForContinueWatching: (entry) => Number(entry?.progressPercent || 0) >= 90,
      shouldTreatAsInProgressForContinueWatching: (entry) =>
        Number(entry?.positionMs || 0) > 0 && Number(entry?.progressPercent || 0) < 90,
      normalizeEpisodeEntries: (videos = []) =>
        videos
          .map((video) => ({
            ...video,
            season: Number(video.season),
            episode: Number(video.episode)
          }))
          .filter((video) => video.season > 0 && video.episode > 0)
          .sort((a, b) => a.season - b.season || a.episode - b.episode),
      mapAbsoluteWatchedEpisodeKeys: (episodes, keys) => keys,
      mapAbsoluteEpisodeProgress: (episodes, progress) => progress,
      shouldShowNextUpEpisodeForContinueWatching: () => true
    }
  });
  vm.runInContext(`${src25}\nglobalThis.api = createHomeScreenMethods25();`, context);
  return context.api;
}

function createMethods26({ api24, api25, meta, watchedItems = [], progressItems = [] }) {
  const context = vm.createContext({
    console,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Promise,
    Object,
    JSON,
    Math,
    watchedItemsShareIdentity,
    EpisodeShuffleStore: { get: () => ({ enabled: false }) },
    selectShuffleEpisode: () => null,
    episodeKey: (season, episode) => `${Number(season)}:${Number(episode)}`,
    ProfileManager: { getActiveProfileId: () => "p1" },
    NoNextUpSeedStore: { all: () => ({}), save: () => {} },
    earliestUpcomingReleaseMs: () => null,
    isNoNextUpStillConfirmed: () => false,
    noNextUpRecheckAt: () => 0,
    isLiveContinueWatchingItem: () => false,
    internals: {
      watchProgressRepository: {
        isHiddenForContinueWatching: () => false,
        isTrackedAsWatching: () => true
      },
      ContinueWatchingPreferences: { getDismissedNextUpKeys: () => [] },
      TmdbService: {},
      TmdbMetadataService: {},
      TmdbSettingsStore: { get: () => ({ enabled: false }) },
      LocalStore: { get: () => ({}), set: () => {} },
      TMDB_API_KEY: "",
      shouldKeepNextUpForAiringSetting: () => true,
      CW_DISPLAY_SNAPSHOT_KEY: "snap",
      CW_MAX_NEXT_UP_CONCURRENCY: 4,
      CW_MAX_NEXT_UP_LOOKUPS: 24,
      CW_NEXT_UP_META_TIMEOUT_MS: 1800,
      resolveNextUpCandidates: async (candidates, resolver) => {
        const out = [];
        for (const candidate of candidates) {
          const resolved = await resolver(candidate);
          if (resolved) out.push(resolved);
        }
        return out;
      },
      shouldSurfaceNextUpForUntrackedSeries: () => true,
      firstNonEmpty: (...values) => values.find((value) => value != null && value !== "") || "",
      prettyId: (value) => String(value || ""),
      resolveImdbRating: () => null,
      withTimeout: async (promise) => promise,
      isSeriesTypeForContinueWatching: (type) => String(type || "") === "series",
      findEpisodeEntry: (videos, season, episode) =>
        (videos || []).find((video) => video.season === season && video.episode === episode) ||
        null,
      hasEpisodeAiredForContinueWatching: () => true,
      resolveNextUpReleaseState: () => ({ hasAired: true }),
      getContinueWatchingNextUpSeedOptions: () => ({}),
      writeContinueWatchingDisplaySnapshot: () => {}
    }
  });
  vm.runInContext(`${src26}\nglobalThis.api = createHomeScreenMethods26();`, context);
  return Object.assign(Object.create(context.api), {
    shuffleVisit: 1,
    layoutPrefs: { showUnairedNextUp: true },
    allProgress: progressItems,
    buildWatchedEpisodeIndex: api24.buildWatchedEpisodeIndex.bind(api24),
    buildEpisodeProgressIndex: api25.buildEpisodeProgressIndex.bind(api25),
    resolveNextUpEpisode: api25.resolveNextUpEpisode.bind(api25),
    fetchMetaForContinueWatching: async () => meta,
    enrichContinueWatchingMetaWithTmdb: async (value) => value
  });
}

test("a Next Up card already watched under another ID alias is dropped", () => {
  const evidence = buildWatchedNextUpEvidence([
    { contentId: "tmdb:615", contentType: "series", season: 8, episode: 11, watchedAt: 5 }
  ]);
  const items = [
    {
      contentId: "tt0149460",
      tmdbId: 615,
      title: "Futurama",
      isNextUp: true,
      season: 8,
      episode: 11
    },
    {
      contentId: "tt0149460",
      tmdbId: 615,
      title: "Futurama",
      isNextUp: true,
      season: 8,
      episode: 12
    }
  ];
  assert.deepEqual(
    withoutWatchedNextUpCards(items, evidence).map((item) => item.episode),
    [12]
  );
});

test("Next Up skips a watched episode recorded under a different content ID", async () => {
  const api24 = createMethods24();
  const api25 = createMethods25();
  const meta = {
    id: "tt0149460",
    type: "series",
    name: "Futurama",
    ids: { imdb: "tt0149460", tmdb: 615 },
    videos: [
      { id: "e10", season: 8, episode: 10, title: "Ten", released: "2024-01-01" },
      { id: "e11", season: 8, episode: 11, title: "Eleven", released: "2024-01-02" }
    ]
  };
  const watchedItems = [
    { contentId: "tmdb:615", contentType: "series", season: 8, episode: 11, watchedAt: 5 }
  ];
  const screen = createMethods26({ api24, api25, meta, watchedItems });
  const nextUp = await screen.buildNextUpItems({
    watchedItems,
    nextUpProgressCandidates: [
      { contentId: "tt0149460", contentType: "series", season: 8, episode: 10, updatedAt: 5 }
    ]
  });
  assert.equal(nextUp.length, 0);
});

test("Next Up skips an episode completed in progress under another content ID", async () => {
  const api25 = createMethods25();
  const meta = {
    id: "tt0149460",
    type: "series",
    ids: { imdb: "tt0149460", tmdb: 615 },
    videos: [
      { id: "e10", season: 8, episode: 10, title: "Ten" },
      { id: "e11", season: 8, episode: 11, title: "Eleven" }
    ]
  };
  const resolved = api25.resolveNextUpEpisode(
    meta,
    { contentId: "tt0149460", season: 8, episode: 10 },
    [
      {
        contentId: "tmdb:615",
        contentType: "series",
        season: 8,
        episode: 11,
        positionMs: 100,
        durationMs: 100,
        progressPercent: 100
      }
    ],
    new Set(),
    { showUnairedNextUp: true }
  );
  assert.equal(resolved, null);
});

test("the watched episode index keeps every identity alias", () => {
  const api24 = createMethods24();
  const index = api24.buildWatchedEpisodeIndex([
    { contentId: "tmdb:615", contentType: "series", season: 8, episode: 11, watchedAt: 5 }
  ]);
  assert.ok(index.get("tmdb:615")?.has("8:11"));
});
