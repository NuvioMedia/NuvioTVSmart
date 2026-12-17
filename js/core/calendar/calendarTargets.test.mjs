import assert from "node:assert/strict";
import test from "node:test";
import { CALENDAR_RECENT_PROGRESS_MS, calendarTargets } from "./calendarTargets.js";
import { validSiblingIds, videoSeriesId } from "../tracking/libraryEntryFilters.js";

const now = 1_800_000_000_000;
const day = 24 * 3_600_000;

const libraryEntry = (id, overrides = {}) => ({
  id,
  type: "series",
  name: id,
  listedAt: 0,
  listKeys: [],
  ...overrides
});
const progress = (id, lastWatched, overrides = {}) => ({
  contentId: id,
  contentType: "series",
  name: id,
  videoId: `${id}:1:1`,
  season: 1,
  episode: 1,
  lastWatched,
  ...overrides
});
const watchedItem = (id, watchedAt, type = "series") => ({
  contentId: id,
  contentType: type,
  title: id,
  season: 1,
  episode: 1,
  watchedAt
});

test("recently watched series come first then library series by recency", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-old", { listedAt: 10 }),
      libraryEntry("tt-new", { listedAt: 20 }),
      libraryEntry("tt-watched", { listedAt: 30 })
    ],
    progress: [progress("tt-watched", now - day), progress("tt-progress-only", now - 2 * day)],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-watched", "tt-progress-only", "tt-new", "tt-old"]
  );
});

test("dropped series are left out from both progress and library", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-kept", { listedAt: 10 }),
      libraryEntry("tt-dropped-library", { listedAt: 20 })
    ],
    progress: [progress("tt-dropped-progress", now - day), progress("tt-watching", now - 2 * day)],
    now,
    isDropped: (id) => id === "tt-dropped-library" || id === "tt-dropped-progress"
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-watching", "tt-kept"]
  );
});

test("finished episodes count as recently watched", () => {
  const targets = calendarTargets({
    library: [libraryEntry("tt-library", { listedAt: 50 })],
    progress: [progress("tt-paused", now - 3 * day)],
    watched: [
      watchedItem("tt-finished", now - day),
      watchedItem("tt-long-ago", now - 200 * day),
      watchedItem("tt-movie", now - day, "movie")
    ],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-finished", "tt-paused", "tt-library"]
  );
});

test("simkl statuses order the library and leave out paused and dropped series", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-completed", { listedAt: 60, listKeys: ["simkl:status:completed"] }),
      libraryEntry("tt-plan", { listedAt: 50, listKeys: ["simkl:status:plantowatch"] }),
      libraryEntry("tt-hold", { listedAt: 40, listKeys: ["simkl:status:hold"] }),
      libraryEntry("tt-dropped", { listedAt: 30, listKeys: ["simkl:status:dropped"] }),
      libraryEntry("tt-watching", { listedAt: 10, listKeys: ["simkl:status:watching"] }),
      libraryEntry("tt-plain", { listedAt: 20 })
    ],
    progress: [progress("tt-dropped", now - day)],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-watching", "tt-plain", "tt-plan", "tt-completed"]
  );
});

test("nuvio library paused and dropped series are left out", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-hold", { listedAt: 40, listKeys: ["local:all", "local:status:hold"] }),
      libraryEntry("tt-dropped", { listedAt: 30, listKeys: ["local:all", "local:status:dropped"] }),
      libraryEntry("tt-watching", {
        listedAt: 20,
        listKeys: ["local:all", "local:status:watching"]
      }),
      libraryEntry("tt-plan", { listedAt: 10, listKeys: ["local:all", "local:status:plantowatch"] })
    ],
    progress: [progress("tt-dropped", now - day)],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-watching", "tt-plan"]
  );
});

test("completed simkl series come after the watch history", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-completed", { listedAt: 30, listKeys: ["simkl:status:completed"] }),
      libraryEntry("tt-watching", { listedAt: 10, listKeys: ["simkl:status:watching"] })
    ],
    seeds: [progress("tt-history", now - 200 * day)],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-watching", "tt-history", "tt-completed"]
  );
});

test("read only mdblist lists do not make a series followed", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-dynamic", { listedAt: 50, listKeys: ["mdblist:dynamic:1"] }),
      libraryEntry("tt-external", { listedAt: 40, listKeys: ["mdblist:external:2"] }),
      libraryEntry("tt-liked", { listedAt: 30, listKeys: ["mdblist:liked:3"] }),
      libraryEntry("tt-watchlist", { listedAt: 20, listKeys: ["mdblist:watchlist"] }),
      libraryEntry("tt-own-list", { listedAt: 10, listKeys: ["mdblist:list:4"] })
    ],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-watchlist", "tt-own-list"]
  );
});

test("older watch history fills the remaining places after the library", () => {
  const targets = calendarTargets({
    library: [libraryEntry("tt-library", { listedAt: 10 })],
    seeds: [
      progress("tt-old", now - 300 * day),
      progress("tt-between-seasons", now - 120 * day),
      progress("tt-dropped", now - 100 * day),
      progress("tt-library", now - 200 * day)
    ],
    now,
    isDropped: (id) => id === "tt-dropped"
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-library", "tt-between-seasons", "tt-old"]
  );
});

test("series past the limit stay followed while a new episode is announced", () => {
  const targets = calendarTargets({
    library: [libraryEntry("tt-library", { listedAt: 10 })],
    seeds: [
      progress("tt-recent-history", now - 100 * day),
      progress("tt-returning", now - 200 * day),
      progress("tt-ended", now - 300 * day)
    ],
    siblings: { "tt-returning": ["tmdb:5"] },
    upcomingIds: new Set(["tmdb:5"]),
    limit: 2,
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-library", "tt-recent-history", "tt-returning"]
  );
});

test("a series under another id is followed once", () => {
  const targets = calendarTargets({
    library: [libraryEntry("tt-show", { listedAt: 10 })],
    progress: [progress("kitsu:7", now - day)],
    seeds: [progress("tmdb:9", now - 200 * day)],
    siblings: {
      "kitsu:7": ["tt-show", "tmdb:9"],
      "tt-show": ["kitsu:7", "tmdb:9"],
      "tmdb:9": ["tt-show", "kitsu:7"]
    },
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["kitsu:7"]
  );
});

test("seasons sharing an ambiguous id stay separate targets", () => {
  const targets = calendarTargets({
    library: [libraryEntry("tmdb:1", { listedAt: 20 }), libraryEntry("tmdb:2", { listedAt: 10 })],
    siblings: {
      "tt-anthology": ["__ambiguous__"],
      "tmdb:1": ["tt-anthology", "trakt:1"],
      "tmdb:2": ["tt-anthology", "trakt:2"]
    },
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tmdb:1", "tmdb:2"]
  );
});

test("valid sibling ids skip the ambiguous marker and ambiguous siblings", () => {
  const siblings = {
    "tt-anthology": ["__ambiguous__"],
    "tmdb:1": ["tt-anthology", "trakt:1"]
  };
  assert.deepEqual([...validSiblingIds(siblings, "tt-anthology")], ["tt-anthology"]);
  assert.deepEqual([...validSiblingIds(siblings, "tmdb:1")].sort(), ["tmdb:1", "trakt:1"]);
  assert.deepEqual([...validSiblingIds(siblings, "tt-other")], ["tt-other"]);
});

test("the series id is read from known video id namespaces", () => {
  assert.equal(videoSeriesId("tt7441658:1:2"), "tt7441658");
  assert.equal(videoSeriesId("kitsu:13209:42"), "kitsu:13209");
  assert.equal(videoSeriesId("mal:63292:1"), "mal:63292");
  assert.equal(videoSeriesId("tt7441658"), null);
  assert.equal(videoSeriesId("custom:abc:1"), null);
  assert.equal(videoSeriesId("kitsu::1"), null);
});

test("movies, media server items, blanks and old progress are ignored", () => {
  const targets = calendarTargets({
    library: [
      libraryEntry("tt-movie", { type: "movie" }),
      libraryEntry("srv1:connection:item"),
      libraryEntry(" "),
      libraryEntry("tt-tv", { type: "TV" })
    ],
    progress: [
      progress("tt-stale", now - CALENDAR_RECENT_PROGRESS_MS - 1),
      progress("tt-film", now, { contentType: "movie" })
    ],
    now
  });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt-tv"]
  );
});

test("episodes of one series collapse into one target", () => {
  const targets = calendarTargets({
    progress: [
      progress("tt1", now - 3 * day, { episode: 1 }),
      progress("tt1", now - day, { episode: 2 })
    ],
    now
  });
  assert.equal(targets.length, 1);
});

test("targets are capped", () => {
  const library = Array.from({ length: 300 }, (_, index) =>
    libraryEntry(`tt${index + 1}`, { listedAt: index + 1 })
  );
  const targets = calendarTargets({ library, limit: 5, now });
  assert.deepEqual(
    targets.map((entry) => entry.contentId),
    ["tt300", "tt299", "tt298", "tt297", "tt296"]
  );
});
