import assert from "node:assert/strict";
import test from "node:test";
import { calendarPremiereCandidates } from "./calendarPremieres.js";
import { releaseStartYear } from "../tracking/libraryEntryFilters.js";

const libraryEntry = (id, overrides = {}) => ({
  id,
  type: "series",
  name: id,
  releaseInfo: "",
  listedAt: 0,
  listKeys: [],
  ...overrides
});

test("only never watched recent series from the library are candidates", () => {
  const candidates = calendarPremiereCandidates({
    library: [
      libraryEntry("tt-new"),
      libraryEntry("tt-announced", { releaseInfo: "2027" }),
      libraryEntry("tt-last-year", { releaseInfo: "2025-" }),
      libraryEntry("tt-old", { releaseInfo: "2019-2023" }),
      libraryEntry("tt-in-progress"),
      libraryEntry("tt-watched-sibling"),
      libraryEntry("tt-dropped"),
      libraryEntry("tt-simkl-dropped", { listKeys: ["simkl:status:dropped"] }),
      libraryEntry("tt-simkl-hold", { listKeys: ["simkl:status:hold"] }),
      libraryEntry("tt-nuvio-dropped", { listKeys: ["local:all", "local:status:dropped"] }),
      libraryEntry("tt-dynamic-list", { listKeys: ["mdblist:dynamic:1"] }),
      libraryEntry("tt-movie", { type: "movie" }),
      libraryEntry("srv1:connection:item")
    ],
    progressContentIds: ["tt-in-progress"],
    progressSeriesIds: [],
    watchedEpisodes: { "tmdb:7": new Set(["1:1"]) },
    siblings: { "tt-watched-sibling": ["tmdb:7"] },
    isDropped: (id) => id === "tt-dropped",
    currentYear: 2026
  });
  assert.deepEqual(
    candidates.map((entry) => entry.contentId),
    ["tt-new", "tt-announced", "tt-last-year"]
  );
});

test("the newest library additions win when there are more candidates than the limit", () => {
  const candidates = calendarPremiereCandidates({
    library: [
      libraryEntry("tt-first", { listedAt: 10 }),
      libraryEntry("tt-third", { listedAt: 30 }),
      libraryEntry("tt-second", { listedAt: 20 })
    ],
    currentYear: 2026,
    limit: 2
  });
  assert.deepEqual(
    candidates.map((entry) => entry.contentId),
    ["tt-third", "tt-second"]
  );
});

test("a series watched under a video id of another namespace is not a candidate", () => {
  const candidates = calendarPremiereCandidates({
    library: [libraryEntry("kitsu:13209"), libraryEntry("kitsu:500")],
    progressContentIds: ["tt7441658"],
    progressSeriesIds: ["tt7441658", "kitsu:13209"],
    currentYear: 2026
  });
  assert.deepEqual(
    candidates.map((entry) => entry.contentId),
    ["kitsu:500"]
  );
});

test("progress under an ambiguous id does not hide other seasons", () => {
  const candidates = calendarPremiereCandidates({
    library: [libraryEntry("tmdb:2")],
    progressContentIds: ["tt-anthology"],
    siblings: {
      "tt-anthology": ["__ambiguous__"],
      "tmdb:2": ["tt-anthology", "trakt:2"]
    },
    currentYear: 2026
  });
  assert.deepEqual(
    candidates.map((entry) => entry.contentId),
    ["tmdb:2"]
  );
});

test("a show watched through a sibling is not a premiere", () => {
  const candidates = calendarPremiereCandidates({
    library: [libraryEntry("tt-show"), libraryEntry("tt-other")],
    watchedEpisodes: { "tmdb:5": new Set(["2:1"]) },
    siblings: { "tt-show": ["tmdb:5"], "tmdb:5": ["tt-show"] },
    currentYear: 2026
  });
  assert.deepEqual(
    candidates.map((entry) => entry.contentId),
    ["tt-other"]
  );
});

test("release start year is read from the first year in the release info", () => {
  assert.equal(releaseStartYear("2019-2023"), 2019);
  assert.equal(releaseStartYear("2026"), 2026);
  assert.equal(releaseStartYear(null), null);
  assert.equal(releaseStartYear("TBA"), null);
});
