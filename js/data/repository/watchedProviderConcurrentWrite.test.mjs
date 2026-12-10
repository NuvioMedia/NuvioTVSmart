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
