import assert from "node:assert/strict";
import test from "node:test";
import {
  PREMIERE_LEAD_MS,
  PREMIERE_WINDOW_MS,
  buildLibraryPremiereCacheEntry,
  buildLibraryPremiereCards,
  createPremiereEligibilityCheck,
  libraryPremiereCandidates,
  mergeLibraryPremiereCards,
  premiereCardFromCache,
  refreshLibraryPremiereEntries,
  __resetLibraryPremiereLaunchRefreshForTests,
  videoSeriesId
} from "./libraryPremieres.js";

const now = Date.parse("2026-12-10T12:00:00Z");
const iso = (offsetMs) => new Date(now + offsetMs).toISOString();
const libraryEntry = (id, overrides = {}) => ({
  id,
  type: "series",
  name: `Show ${id}`,
  releaseInfo: "2026",
  listedAt: now,
  listKeys: ["watchlist"],
  ...overrides
});

test("only never-watched recent library series are premiere candidates", () => {
  const candidates = libraryPremiereCandidates({
    libraryItems: [
      libraryEntry("tt1", { listedAt: now - 1000 }),
      libraryEntry("tt2", { listedAt: now }),
      libraryEntry("tt3", { releaseInfo: "2019" }),
      libraryEntry("tt4", { listKeys: ["mdblist:external:1"] }),
      libraryEntry("tt5", { listKeys: ["simkl:status:dropped"] }),
      libraryEntry("tt5-hold", { listKeys: ["simkl:status:hold"] }),
      libraryEntry("tt6", { type: "movie" }),
      libraryEntry("tt7")
    ],
    progress: [{ contentId: "tt2" }],
    watched: [{ contentId: "tt7", type: "series", season: 1, episode: 1 }],
    now
  });
  assert.deepEqual(
    candidates.map((entry) => entry.id),
    ["tt1"]
  );
});

test("the premiere window is a week before and after the release", () => {
  const cached = {
    id: "tt1",
    type: "series",
    series: { name: "Show", poster: "p", background: "b" },
    video: {
      id: "tt1:1:1",
      released: iso(PREMIERE_LEAD_MS - 1000),
      title: "Pilot",
      overview: "Plot"
    }
  };
  assert.ok(premiereCardFromCache(cached, { now, showUnaired: true }));
  assert.equal(premiereCardFromCache(cached, { now, showUnaired: false }), null);
  assert.ok(premiereCardFromCache(cached, { now: now + PREMIERE_LEAD_MS }, { showUnaired: true }));
  const aired = {
    ...cached,
    video: { ...cached.video, released: iso(-PREMIERE_WINDOW_MS + 1000) }
  };
  assert.ok(premiereCardFromCache(aired, { now }));
  assert.equal(
    premiereCardFromCache(
      { ...aired, video: { ...aired.video, released: iso(-PREMIERE_WINDOW_MS - 1000) } },
      { now }
    ),
    null
  );
});

test("the first episode and its description are cached", () => {
  const entry = buildLibraryPremiereCacheEntry(
    libraryEntry("tt1"),
    {
      name: "Show",
      videos: [
        { id: "tt1:0:1", season: 0, episode: 1, title: "Special" },
        { id: "tt1:1:1", season: 1, episode: 1, title: "Pilot", overview: "Plot", released: iso(0) }
      ],
      imdbRating: "8.1"
    },
    now
  );
  assert.equal(entry.video.id, "tt1:1:1");
  assert.equal(entry.video.overview, "Plot");
  assert.equal(entry.series.imdbRating, 8.1);
});

test("the enriched language, episode text and genres reach the premiere card", () => {
  const entry = buildLibraryPremiereCacheEntry(
    libraryEntry("tt1"),
    {
      name: "Show",
      language: "it",
      genres: ["Drama"],
      episodeTitle: "Episodio pilota",
      episodeDescription: "Trama",
      videos: [{ id: "tt1:1:1", season: 1, episode: 1, released: iso(0) }]
    },
    now
  );
  const card = premiereCardFromCache(entry, { now });
  assert.equal(card.language, "it");
  assert.deepEqual(card.genres, ["Drama"]);
  assert.equal(card.episodeTitle, "Episodio pilota");
  assert.equal(card.episodeDescription, "Trama");
});

test("premiere enrichment is fetched again once per app start and after a day", async () => {
  __resetLibraryPremiereLaunchRefreshForTests();
  const candidates = [libraryEntry("tt1")];
  const fresh = buildLibraryPremiereCacheEntry(
    libraryEntry("tt1"),
    { name: "Show", videos: [{ id: "tt1:1:1", season: 1, episode: 1, released: iso(0) }] },
    now
  );
  let fetches = 0;
  const run = (entries, at) =>
    refreshLibraryPremiereEntries({
      candidates,
      entries,
      now: at,
      mapWithConcurrency: async (items, _limit, worker) => Promise.all(items.map(worker)),
      fetchMeta: async () => {
        fetches += 1;
        return {
          name: "Show",
          videos: [{ id: "tt1:1:1", season: 1, episode: 1, released: iso(0) }]
        };
      }
    });
  const first = await run([fresh], now);
  assert.equal(fetches, 1, "a cached entry from an earlier launch is refreshed once");
  await run(first, now + 1000);
  assert.equal(fetches, 1, "not again in the same launch");
  await run(first, now + 25 * 60 * 60 * 1000);
  assert.equal(fetches, 2, "and again after a day");
});

test("cards already in Continue Watching are not duplicated", () => {
  const card = {
    contentId: "tt1",
    title: "Show",
    type: "series",
    season: 1,
    episode: 1,
    isPremiere: true
  };
  assert.equal(mergeLibraryPremiereCards([{ contentId: "tt1", title: "Show" }], [card]).length, 1);
  assert.equal(mergeLibraryPremiereCards([], [card]).length, 1);
  const built = buildLibraryPremiereCards(
    [
      {
        id: "tt1",
        type: "series",
        series: { name: "Show" },
        video: { id: "tt1:1:1", released: iso(0) }
      }
    ],
    { now, shownItems: [{ contentId: "tmdb:1", title: "Show" }] }
  );
  assert.equal(built.length, 0);
});

test("video series ids match Android's parser", () => {
  assert.equal(videoSeriesId("tt123:1:2"), "tt123");
  assert.equal(videoSeriesId("tmdb:55:1:2"), "tmdb:55");
  assert.equal(videoSeriesId("abc"), null);
});

test("premieres match accented titles without collapsing distinct non-Latin names", () => {
  const shown = [{ contentId: "tt1", title: "Café — 東京" }];
  const same = { contentId: "tt2", title: "Cafe: 東京" };
  const other = { contentId: "tt3", title: "Cafe: 京都" };
  assert.deepEqual(mergeLibraryPremiereCards(shown, [same, other]), [...shown, other]);
});

test("the history is read once for every premiere checked in a pass", () => {
  let reads = 0;
  const counted = (item) =>
    Object.defineProperty(item, "contentId", {
      get: () => {
        reads += 1;
        return "tt100";
      }
    });
  const check = createPremiereEligibilityCheck({
    progress: [counted({})],
    watched: [counted({ type: "series" })]
  });
  assert.equal(reads, 0, "nothing is read without a cached premiere");
  assert.equal(check({ id: "tt1", type: "series" }), true);
  const afterFirst = reads;
  assert.equal(check({ id: "tt2", type: "series" }), true);
  assert.equal(check({ id: "tt100", type: "series" }), false);
  assert.equal(reads, afterFirst);
});

test("premieres are excluded by alternate IDs but not by a movie with the same number", () => {
  const eligible = (history, entry) => createPremiereEligibilityCheck(history)(entry);
  const entry = { id: "tt1", type: "series", tmdbId: 55 };
  assert.equal(
    eligible({ watched: [{ contentId: "tmdb:55", season: 1, episode: 1 }] }, entry),
    false
  );
  assert.equal(eligible({ watched: [{ contentId: "tmdb:55" }] }, entry), false);
  assert.equal(
    eligible({ watched: [{ contentId: "tmdb:55", contentType: "movie" }] }, entry),
    true
  );
  assert.equal(eligible({ progress: [{ contentId: "x", videoId: "tt1:1:2" }] }, entry), false);
  assert.equal(
    eligible(
      { watched: [{ contentId: "tmdb:55", contentType: "movie" }] },
      { ...entry, contentType: "other" }
    ),
    false,
    "an unknown type matches every watched type"
  );
  assert.equal(eligible({}, { id: " " }), false);
});
