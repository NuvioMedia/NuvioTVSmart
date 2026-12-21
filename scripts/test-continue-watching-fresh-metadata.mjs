import assert from "node:assert/strict";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
const {
  applyCachedContinueWatchingEnrichment: apply,
  saveContinueWatchingEnrichment: save,
  writeContinueWatchingDisplaySnapshot: write,
  readContinueWatchingDisplaySnapshot: read
} = await import("../js/ui/screens/home/homeScreenHelpers-10-get-cached-continue-watching-enrichment.js");
const { continueWatchingRating } = await import("../js/ui/screens/home/continueWatchingRating.js");
const cached = {
  contentId: "tt123",
  contentType: "series",
  season: 1,
  episode: 2,
  videoId: "old-video",
  title: "Series",
  episodeTitle: "Old title",
  episodeDescription: "Old description",
  episodeThumbnail: "old-thumb",
  thumbnail: "old-thumb",
  poster: "poster",
  episodeImdbRating: 7,
  imdbRating: 6,
  genres: ["Old"],
  language: "en",
  originalLanguage: "ja",
  releaseInfo: "2020"
};
save(cached);
const fresh = {
  ...cached,
  videoId: "fresh-video",
  episodeTitle: "Fresh title",
  episodeDescription: "Fresh description",
  episodeThumbnail: "fresh-thumb",
  thumbnail: "fresh-thumb",
  episodeImdbRating: 9,
  imdbRating: 8,
  genres: ["Fresh"],
  language: "it",
  originalLanguage: "ko",
  releaseInfo: "2026",
  positionMs: 10,
  durationMs: 100,
  updatedAt: 123
};
const result = apply(fresh);
// Android 5924f3c95: the episode title last shown for this episode (the cache is keyed
// by episode) is kept over the remote progress one, so it no longer flips on launch.
for (const key of Object.keys(fresh)) {
  assert.deepEqual(result[key], key === "episodeTitle" ? cached.episodeTitle : fresh[key], key);
}
const incomplete = {
  contentId: "tt123",
  contentType: "series",
  season: 1,
  episode: 2,
  videoId: ""
};
const fallback = apply(incomplete);
for (const key of [
  "videoId",
  "episodeTitle",
  "episodeDescription",
  "episodeThumbnail",
  "episodeImdbRating",
  "language",
  "originalLanguage"
])
  assert.equal(fallback[key], cached[key], key);
assert.equal(
  apply({ ...incomplete, episodeTitle: "" }).episodeTitle,
  cached.episodeTitle,
  "the last shown title wins over a blank progress title"
);
assert.equal(
  apply({ ...incomplete, episode: 3 }).episodeTitle,
  undefined,
  "no cross-episode cache reuse"
);
write("fixture", [result]);
const snapshot = read("fixture")[0];
assert.equal(snapshot.episodeTitle, cached.episodeTitle);
assert.equal(snapshot.originalLanguage, fresh.originalLanguage);
assert.equal(continueWatchingRating(snapshot, "SHOW_ALL"), "9.0");
assert.equal(continueWatchingRating(snapshot, "HIDE_UNWATCHED_EPISODES"), null);
assert.equal(continueWatchingRating(snapshot, "HIDE_ALL"), null);
assert.equal(
  continueWatchingRating({ ...snapshot, isNextUp: true }, "HIDE_UNWATCHED_EPISODES"),
  null
);
const cache = JSON.parse(localStorage.getItem("homeContinueWatchingEnrichmentCache"));
delete cache["series:tt123:1:2"].episodeImdbRating;
localStorage.setItem("homeContinueWatchingEnrichmentCache", JSON.stringify(cache));
assert(
  !Object.hasOwn(apply(incomplete), "episodeImdbRating"),
  "missing ratings remain eligible for enrichment"
);
console.log(
  "Continue Watching fresh metadata, fallback, episode identity, snapshots and rating visibility passed"
);
