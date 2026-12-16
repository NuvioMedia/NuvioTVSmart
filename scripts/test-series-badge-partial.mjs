// Android SeriesWatchedBadgeSync: partial or offline provider data can add a
// fully-watched series badge, but only complete data may remove one.
import assert from "node:assert/strict";
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, v),
  removeItem: (k) => storage.delete(k)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { watchedSeriesReconciliationService: service } =
  await import("../js/data/repository/watchedSeriesReconciliationService.js");
const { watchedItemsRepository } = await import("../js/data/repository/watchedItemsRepository.js");
const { watchProgressRepository } = await import("../js/data/repository/watchProgressRepository.js");

const meta = {
  id: "tt1",
  type: "series",
  name: "Show",
  videos: [
    { id: "tt1:1:1", season: 1, episode: 1, title: "One", released: "2020-01-01" },
    { id: "tt1:1:2", season: 1, episode: 2, title: "Two", released: "2020-01-02" }
  ]
};
const episode = (number) => ({
  contentId: "tt1",
  contentType: "series",
  imdbId: "tt1",
  season: 1,
  episode: number,
  videoId: `tt1:1:${number}`,
  watchedAt: Date.now()
});

const originals = {
  getAll: watchedItemsRepository.getAll,
  isWatched: watchedItemsRepository.isWatched,
  mark: watchedItemsRepository.mark,
  unmark: watchedItemsRepository.unmark,
  progressGetAll: watchProgressRepository.getAll,
  isRemoteProgressLoaded: watchProgressRepository.isRemoteProgressLoaded,
  getSource: watchProgressRepository.getContinueWatchingSource,
  getAllForContinueWatching: watchProgressRepository.getAllForContinueWatching
};

function setup({ loaded = false, watchedItems = [], progressItems = [], hasMarker = false, loadError = false }) {
  const calls = { mark: [], unmark: [] };
  watchedItemsRepository.getAll = async () => {
    if (loadError) throw new Error("offline");
    return watchedItems;
  };
  watchedItemsRepository.isWatched = async () => hasMarker;
  watchedItemsRepository.mark = async (item) => {
    calls.mark.push(item);
    return true;
  };
  watchedItemsRepository.unmark = async (contentId, options) => {
    calls.unmark.push({ contentId, options });
    return true;
  };
  watchProgressRepository.getAll = async () => progressItems;
  watchProgressRepository.getContinueWatchingSource = () => "simkl";
  watchProgressRepository.isRemoteProgressLoaded = () => loaded;
  watchProgressRepository.getAllForContinueWatching = async () => [];
  return calls;
}

try {
  let calls = setup({ loaded: false, hasMarker: true, watchedItems: [episode(1)] });
  await service.reconcile("tt1", "series", { meta, completeTimeoutMs: 20 });
  assert.equal(calls.unmark.length, 0, "partial data never removes the badge");

  calls = setup({ loaded: false, watchedItems: [episode(1), episode(2)] });
  assert.equal(await service.reconcile("tt1", "series", { meta, completeTimeoutMs: 20 }), true);
  assert.equal(calls.mark.length, 1, "every episode watched adds the badge even from partial data");

  calls = setup({ loaded: true, hasMarker: true, watchedItems: [episode(1)] });
  await service.reconcile("tt1", "series", { meta });
  assert.equal(calls.unmark.length, 1, "complete data removes an incomplete badge");
  assert.equal(calls.unmark[0].options.rootOnly, true);

  calls = setup({ loaded: true, hasMarker: true, watchedItems: [episode(1)], loadError: true });
  await service.reconcile("tt1", "series", { meta });
  assert.equal(calls.unmark.length, 0, "a failed read cannot remove the badge");

  calls = setup({
    loaded: true,
    hasMarker: true,
    watchedItems: [
      { contentId: "tt1", trackingProviderId: "simkl", contentType: "series", season: null, episode: null }
    ]
  });
  await service.reconcile("tt1", "series", { meta });
  assert.equal(calls.unmark.length, 0, "Simkl root markers are provider state, not local aggregates");

  console.log("Series badge partial data checks passed");
} finally {
  watchedItemsRepository.getAll = originals.getAll;
  watchedItemsRepository.isWatched = originals.isWatched;
  watchedItemsRepository.mark = originals.mark;
  watchedItemsRepository.unmark = originals.unmark;
  watchProgressRepository.getAll = originals.progressGetAll;
  watchProgressRepository.isRemoteProgressLoaded = originals.isRemoteProgressLoaded;
  watchProgressRepository.getContinueWatchingSource = originals.getSource;
  watchProgressRepository.getAllForContinueWatching = originals.getAllForContinueWatching;
}
