import assert from "node:assert/strict";
import { test } from "node:test";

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
globalThis.__NUVIO_ENV__ = {};

const { watchedItemsRepository } = await import("./watchedItemsRepository.js");
const { WatchedItemsStore } = await import("../local/watchedItemsStore.js");

// One long series marked today, then shows watched before it.
function history(longSeriesEpisodes) {
  const items = [];
  for (let index = 0; index < longSeriesEpisodes; index += 1) {
    items.push({
      contentId: "long",
      contentType: "series",
      season: 1 + Math.floor(index / 20),
      episode: 1 + (index % 20),
      watchedAt: 1_000_000
    });
  }
  for (let show = 0; show < 30; show += 1) {
    for (let episode = 1; episode <= 3; episode += 1) {
      items.push({
        contentId: `old-${show}`,
        contentType: "series",
        season: 2,
        episode,
        watchedAt: 1000 + show * 10 + episode
      });
    }
  }
  return items;
}

function assertEverySeriesKeepsItsFurthestEpisode(items, longSeriesEpisodes) {
  const has = (contentId, season, episode) =>
    items.some(
      (item) => item.contentId === contentId && item.season === season && item.episode === episode
    );
  assert.ok(has("long", Math.ceil(longSeriesEpisodes / 20), 20));
  for (let show = 0; show < 30; show += 1) {
    assert.ok(has(`old-${show}`, 2, 3), `old-${show} lost its Next Up seed`);
  }
}

test("Nuvio Sync reads the whole history, so old episodes stay watched", async () => {
  const items = history(6000);
  WatchedItemsStore.replaceForProfile("1", items);
  const read = await watchedItemsRepository.getAll(2000);
  assert.equal(read.length, items.length);
  assert.ok(
    read.some((item) => item.contentId === "old-0" && item.season === 2 && item.episode === 1)
  );
  assert.equal(await watchedItemsRepository.isWatched("old-0", { season: 2, episode: 1 }), true);
});

test("a stored row leaves out its empty fields and reads back complete", () => {
  WatchedItemsStore.replaceForProfile("1", [
    { contentId: "movie", contentType: "movie", title: "Movie", watchedAt: 5 }
  ]);
  assert.equal(storage.get("watchedItems").includes("null"), false);
  const [item] = WatchedItemsStore.listForProfile("1");
  assert.equal(item.season, null);
  assert.equal(item.imdbId, null);
});

test("a history over the stored limit keeps every series of each profile", async () => {
  WatchedItemsStore.replaceForProfile("2", [
    { contentId: "old-0", contentType: "series", season: 9, episode: 9, watchedAt: 1 }
  ]);
  WatchedItemsStore.replaceForProfile("1", history(16000));
  assert.equal(WatchedItemsStore.listAll().length, 15000);
  assert.ok(storage.get("watchedItems").length < 2_500_000);
  assert.equal(WatchedItemsStore.listForProfile("2").length, 1);
  assertEverySeriesKeepsItsFurthestEpisode(await watchedItemsRepository.getAll(2000), 16000);

  WatchedItemsStore.upsert({ contentId: "new", contentType: "movie", watchedAt: 2_000_000 }, "1");
  assert.equal(WatchedItemsStore.listAll().length, 15000);
  assertEverySeriesKeepsItsFurthestEpisode(WatchedItemsStore.listForProfile("1"), 16000);
});
