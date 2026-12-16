// Android persists the Trakt sync snapshot per profile, so a cold start checks /sync/last_activities
// and reuses it instead of reading every Trakt list again. This is a cache: a changed activity, a
// different account or a newer shape makes the normal refresh run. IndexedDB keeps it out of the
// TV's small localStorage quota.
const DATABASE_NAME = "nuvio_trakt_progress_cache";
const DATABASE_VERSION = 1;
const STORE_NAME = "snapshots";
const RATINGS_STORE_NAME = "ratings";
const SNAPSHOT_VERSION = 1;
const SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let databasePromise = null;

function openDatabase() {
  if (typeof globalThis.indexedDB === "undefined") return Promise.resolve(null);
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve) => {
    let request;
    try {
      request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (_) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "profileId" });
      }
      if (!database.objectStoreNames.contains(RATINGS_STORE_NAME)) {
        database.createObjectStore(RATINGS_STORE_NAME, { keyPath: "profileId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return databasePromise;
}

function run(mode, operation, storeName = STORE_NAME) {
  return openDatabase().then((database) => {
    if (!database) return null;
    return new Promise((resolve) => {
      try {
        const tx = database.transaction(storeName, mode);
        const request = operation(tx.objectStore(storeName));
        tx.oncomplete = () => resolve(request?.result ?? null);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  });
}

export const TraktProgressSnapshotStore = {
  /** The stored snapshot for this profile and Trakt account, or null. */
  async load(profileId, accountKey) {
    const record = await run("readonly", (store) => store.get(String(profileId)));
    if (
      !record ||
      record.version !== SNAPSHOT_VERSION ||
      record.accountKey !== accountKey ||
      !(Date.now() - Number(record.savedAt || 0) < SNAPSHOT_TTL_MS) ||
      !record.snapshot ||
      !record.activity
    ) {
      return null;
    }
    return { snapshot: record.snapshot, activity: record.activity };
  },

  save(profileId, accountKey, snapshot, activity) {
    return run("readwrite", (store) =>
      store.put({
        profileId: String(profileId),
        accountKey,
        version: SNAPSHOT_VERSION,
        savedAt: Date.now(),
        snapshot,
        activity
      })
    );
  },

  /** Persisted Trakt ratings for this profile and account, or null. */
  async loadRatings(profileId, accountKey) {
    const record = await run("readonly", (store) => store.get(String(profileId)), RATINGS_STORE_NAME);
    if (
      !record ||
      record.version !== SNAPSHOT_VERSION ||
      record.accountKey !== accountKey ||
      !(Date.now() - Number(record.savedAt || 0) < SNAPSHOT_TTL_MS) ||
      !Array.isArray(record.ratings)
    ) {
      return null;
    }
    return { ratings: record.ratings, activity: record.activity };
  },

  saveRatings(profileId, accountKey, ratings, activity) {
    return run(
      "readwrite",
      (store) =>
        store.put({
          profileId: String(profileId),
          accountKey,
          version: SNAPSHOT_VERSION,
          savedAt: Date.now(),
          ratings: Array.isArray(ratings) ? ratings : [],
          activity
        }),
      RATINGS_STORE_NAME
    );
  },

  clear(profileId) {
    const id = String(profileId);
    return Promise.all([
      run("readwrite", (store) => store.delete(id)),
      run("readwrite", (store) => store.delete(id), RATINGS_STORE_NAME)
    ]).then(() => undefined);
  }
};
