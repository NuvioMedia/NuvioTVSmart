import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

const originalLocalStorage = globalThis.localStorage;
const storage = new Map();

function resetMemoryStorage() {
  storage.clear();
  globalThis.localStorage = {
    get length() {
      return storage.size;
    },
    key: (index) => Array.from(storage.keys())[index] ?? null,
    getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
    setItem: (key, value) => storage.set(String(key), String(value)),
    removeItem: (key) => storage.delete(String(key)),
    clear: () => storage.clear()
  };
}

resetMemoryStorage();

const { LocalStore } = await import("../../core/storage/localStore.js");
const { TraktSettingsStore, WatchProgressSource } = await import("../local/traktSettingsStore.js");
const { SimklAuthStore } = await import("../local/simklAuthStore.js");
const { SimklSyncService } = await import("./simklSyncService.js");
const { MdbListTracking } = await import("./mdbListTracking.js");
const { TraktAuthService } = await import("./traktAuthService.js");
const { TraktEpisodeMappingService } = await import("./traktEpisodeMappingService.js");
const { watchedItemsRepository } = await import("./watchedItemsRepository.js");

const originalSimklIsAuthenticated = SimklAuthStore.isAuthenticated;
const originalSimklMarkBatch = SimklSyncService.markWatchedBatch;
const originalMdbWriteHistory = MdbListTracking.writeHistory;

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  resetMemoryStorage();
  SimklAuthStore.isAuthenticated = originalSimklIsAuthenticated;
  SimklSyncService.markWatchedBatch = originalSimklMarkBatch;
  MdbListTracking.writeHistory = originalMdbWriteHistory;
});

after(() => {
  SimklAuthStore.isAuthenticated = originalSimklIsAuthenticated;
  SimklSyncService.markWatchedBatch = originalSimklMarkBatch;
  MdbListTracking.writeHistory = originalMdbWriteHistory;
  globalThis.localStorage = originalLocalStorage;
});

test("writes watched history to connected tracking providers concurrently", async () => {
  SimklAuthStore.isAuthenticated = () => true;
  LocalStore.set("mdbListAccounts", {
    1: {
      generation: "g1",
      user: { id: 7 },
      tokens: { refreshToken: "rt-mdblist" }
    }
  });

  const simklGate = deferred();
  const mdbGate = deferred();
  const started = [];

  SimklSyncService.markWatchedBatch = async () => {
    started.push("simkl");
    await simklGate.promise;
    return true;
  };
  MdbListTracking.writeHistory = async () => {
    started.push("mdblist");
    await mdbGate.promise;
    return true;
  };

  const pending = watchedItemsRepository.mark(
    {
      contentId: "tt1234567",
      contentType: "movie",
      title: "Concurrent Write Movie"
    },
    { skipServerWrite: true }
  );

  await Promise.resolve();
  await Promise.resolve();

  // Both providers must have started BEFORE either resolves
  assert.deepEqual(started, ["simkl", "mdblist"]);

  simklGate.resolve();
  mdbGate.resolve();
  assert.equal(await pending, true);
});

test("returns false when MDBList write fails and MDBList is the authoritative progress source", async () => {
  TraktSettingsStore.setWatchProgressSource(WatchProgressSource.MDBLIST);
  SimklAuthStore.isAuthenticated = () => true;
  LocalStore.set("mdbListAccounts", {
    1: {
      generation: "g1",
      user: { id: 7 },
      tokens: { refreshToken: "rt-mdblist" }
    }
  });

  const simklGate = deferred();
  let simklFinished = false;

  SimklSyncService.markWatchedBatch = async () => {
    await simklGate.promise;
    simklFinished = true;
    return true;
  };
  MdbListTracking.writeHistory = async () => {
    throw new Error("mdblist 503");
  };

  const pending = watchedItemsRepository.mark(
    {
      contentId: "tt7654321",
      contentType: "movie",
      title: "MDBList Failure Movie"
    },
    { skipServerWrite: true }
  );

  simklGate.resolve();
  assert.equal(await pending, false);
  assert.equal(simklFinished, true);
});

test("still returns true when secondary MDBList write fails while Nuvio Sync is selected", async () => {
  TraktSettingsStore.setWatchProgressSource(WatchProgressSource.NUVIO_SYNC);
  SimklAuthStore.isAuthenticated = () => true;
  LocalStore.set("mdbListAccounts", {
    1: {
      generation: "g1",
      user: { id: 7 },
      tokens: { refreshToken: "rt-mdblist" }
    }
  });

  let simklFinished = false;
  SimklSyncService.markWatchedBatch = async () => {
    simklFinished = true;
    return true;
  };
  MdbListTracking.writeHistory = async () => {
    throw new Error("mdblist_partial_history_write");
  };

  const result = await watchedItemsRepository.mark(
    {
      contentId: "tt7654322",
      contentType: "movie",
      title: "Secondary MDBList Failure Movie"
    },
    { skipServerWrite: true }
  );

  assert.equal(result, true);
  assert.equal(simklFinished, true);
});

test("a batch mark sends Trakt only the episodes it does not have or keeps paused", async (t) => {
  t.mock.method(TraktAuthService, "isAuthenticated", () => true);
  t.mock.method(TraktAuthService, "getValidAccessToken", async () => "token");
  t.mock.method(TraktEpisodeMappingService, "remapItemsToTrakt", async (items) => items);
  let shows = [
    {
      type: "series",
      contentId: "tt0434665",
      imdbId: "tt0434665",
      seasons: [{ number: 2, episodes: [{ number: 1 }, { number: 2 }] }],
      specials: [{ number: 0, episodes: [{ number: 7 }] }]
    }
  ];
  let playback = [];
  const lookup = t.mock.method(TraktAuthService, "fetchWatchedShows", async () => {
    if (!shows) throw new Error("offline");
    return shows;
  });
  t.mock.method(TraktAuthService, "fetchPlaybackState", async () => playback);
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).includes("/sync/history")) sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ added: { episodes: 1 } }), { status: 201 });
  });
  let season = 2;
  const mark = async (...episodes) => {
    sent.length = 0;
    await watchedItemsRepository.markBatch(
      episodes.map((episode) => ({
        contentId: "tt0434665",
        contentType: "series",
        season,
        episode
      })),
      { skipServerWrite: false }
    );
    return sent.flatMap((body) =>
      body.shows.flatMap((show) =>
        show.seasons.flatMap((season) => season.episodes.map((episode) => episode.number))
      )
    );
  };

  assert.deepEqual(await mark(1, 2, 3), [3]);
  assert.deepEqual(await mark(1, 2), []);
  season = 0;
  assert.deepEqual(await mark(7, 8), [8], "a special Trakt has is left out too");
  season = 2;
  playback = [{ type: "episode", contentId: "tt0434665", seasonNumber: 2, episodeNumber: 2 }];
  assert.deepEqual(await mark(1, 2), [2]);
  const lookups = lookup.mock.callCount();
  assert.deepEqual(await mark(1), [1], "a single mark is always sent");
  assert.equal(lookup.mock.callCount(), lookups);
  shows = null;
  assert.deepEqual(await mark(1, 2), [1, 2], "an unreadable history keeps every mark");
});
