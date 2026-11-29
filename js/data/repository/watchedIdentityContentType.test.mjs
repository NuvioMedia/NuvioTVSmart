import assert from "node:assert/strict";
import { test } from "node:test";

if (!globalThis.localStorage) {
  const storage = new Map();
  globalThis.localStorage = {
    get length() {
      return storage.size;
    },
    key: (index) => [...storage.keys()][index] ?? null,
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key)
  };
}
globalThis.__NUVIO_ENV__ = {};

const { watchedItemsRepository } = await import("./watchedItemsRepository.js");
const { watchedItemsShareIdentity } = await import("./watchedIdentity.js");
const { WatchedItemsStore } = await import("../local/watchedItemsStore.js");
const { buildWatchedTitleIdSet, isTitleItemWatched } =
  await import("../../ui/components/watchedTitleBadge.js");

const WRITE_OPTIONS = { skipTrackingWrite: true, skipServerWrite: true };
const SERIES = {
  contentId: "tt0944947",
  contentType: "series",
  imdbId: "tt0944947",
  tmdbId: 1399,
  title: "Fixture Show"
};
const MOVIE = {
  contentId: "tt9999999",
  contentType: "movie",
  imdbId: "tt9999999",
  tmdbId: 1399,
  title: "Fixture Movie"
};

function seed(items) {
  WatchedItemsStore.replaceForProfile("1", items);
}

function episode(season, number) {
  return { ...SERIES, season, episode: number };
}

test("the same numeric TMDB id does not merge a movie and a series", async () => {
  seed([episode(1, 1), episode(1, 2), episode(1, 3), MOVIE]);

  assert.equal(watchedItemsShareIdentity(MOVIE, { contentType: "series", tmdbId: 1399 }), false);
  assert.equal(watchedItemsShareIdentity(MOVIE, { contentType: "movie", tmdbId: 1399 }), true);
  assert.equal(watchedItemsShareIdentity(MOVIE, { tmdbId: 1399 }), true);
  assert.equal(
    await watchedItemsRepository.isWatched(SERIES.contentId, {
      contentType: "series",
      imdbId: SERIES.imdbId,
      tmdbId: SERIES.tmdbId
    }),
    false
  );

  const titleIds = buildWatchedTitleIdSet(WatchedItemsStore.listForProfile("1"));
  assert.equal(
    isTitleItemWatched(
      { id: SERIES.contentId, type: "series", imdbId: SERIES.imdbId, tmdbId: SERIES.tmdbId },
      titleIds
    ),
    false
  );
  assert.equal(
    isTitleItemWatched(
      { id: MOVIE.contentId, type: "movie", imdbId: MOVIE.imdbId, tmdbId: MOVIE.tmdbId },
      titleIds
    ),
    true
  );
});

test("unmarking a movie keeps a series with the same TMDB id", async () => {
  seed([episode(1, 1), episode(1, 2), episode(1, 3), MOVIE]);

  assert.equal(
    await watchedItemsRepository.unmark(MOVIE.contentId, {
      ...MOVIE,
      ...WRITE_OPTIONS
    }),
    true
  );

  const remaining = WatchedItemsStore.listForProfile("1").map(
    (item) => `${item.contentId}:${item.season}:${item.episode}`
  );
  assert.deepEqual(remaining.sort(), ["tt0944947:1:1", "tt0944947:1:2", "tt0944947:1:3"]);
});

test("the same content id in both TMDB spaces stays separate", async () => {
  const sharedId = "tmdb:1399";
  seed([
    { ...SERIES, contentId: sharedId, season: 1, episode: 1 },
    { ...MOVIE, contentId: sharedId }
  ]);

  const titleIds = buildWatchedTitleIdSet(WatchedItemsStore.listForProfile("1"));
  assert.equal(isTitleItemWatched({ id: sharedId, type: "series", tmdbId: 1399 }, titleIds), false);
  assert.equal(isTitleItemWatched({ id: sharedId, type: "movie", tmdbId: 1399 }, titleIds), true);

  assert.equal(
    await watchedItemsRepository.unmark(sharedId, {
      ...MOVIE,
      ...WRITE_OPTIONS
    }),
    true
  );
  assert.deepEqual(
    WatchedItemsStore.listForProfile("1").map(
      (item) => `${item.contentId}:${item.season}:${item.episode}`
    ),
    [`${sharedId}:1:1`]
  );
});
