import assert from "node:assert/strict";
import { test } from "node:test";

const local = new Map();
globalThis.localStorage = {
  get length() {
    return local.size;
  },
  key: (index) => [...local.keys()][index] ?? null,
  getItem: (key) => (local.has(key) ? local.get(key) : null),
  setItem: (key, value) => local.set(String(key), String(value)),
  removeItem: (key) => local.delete(key),
  clear: () => local.clear()
};

const databases = new Map();
const fakeIndexedDb = {
  failWrites: false,
  open(name) {
    const request = {};
    setTimeout(() => {
      let stores = databases.get(name);
      if (!stores) {
        stores = new Map();
        databases.set(name, stores);
      }
      const db = {
        objectStoreNames: {
          contains: (storeName) => stores.has(storeName)
        },
        createObjectStore: (storeName) => {
          if (!stores.has(storeName)) stores.set(storeName, new Map());
          return {};
        },
        transaction: (storeName, _mode) => {
          const tx = { oncomplete: null, onerror: null, onabort: null };
          const map = stores.get(storeName) || new Map();
          const store = {
            get(key) {
              const getRequest = {};
              setTimeout(() => {
                getRequest.result = map.get(key);
                getRequest.onsuccess?.();
              }, 0);
              return getRequest;
            },
            put(record) {
              setTimeout(() => {
                if (fakeIndexedDb.failWrites) {
                  tx.onerror?.();
                  return;
                }
                map.set(record.key, record);
                tx.oncomplete?.();
              }, 0);
            },
            delete(key) {
              setTimeout(() => {
                map.delete(key);
                tx.oncomplete?.();
              }, 0);
            }
          };
          tx.objectStore = () => store;
          return tx;
        }
      };
      request.result = db;
      if (!db.objectStoreNames.contains("envelopes")) {
        request.onupgradeneeded?.();
      }
      request.onsuccess?.();
    }, 0);
    return request;
  }
};
globalThis.indexedDB = fakeIndexedDb;

function storedRecord() {
  const stores = databases.get("nuvio_profile_scoped_store");
  if (!stores) return null;
  const store = stores.get("envelopes");
  return store ? store.get("collectionsState") || null : null;
}

const { CollectionsStore } = await import("./collectionsStore.js");

test("a large legacy collections value moves to IndexedDB and leaves Web Storage", async () => {
  const cover = "data:image/jpeg;base64," + "A".repeat(20000);
  local.set(
    "collectionsState",
    JSON.stringify({
      __profileScoped: true,
      version: 1,
      profiles: {
        1: {
          collections: [
            {
              id: "c1",
              title: "Platforms",
              folders: [{ id: "f1", title: "Covers", coverImageUrl: cover }]
            }
          ]
        }
      }
    })
  );
  assert.equal(await CollectionsStore.hydrate(), true);
  assert.equal(globalThis.localStorage.getItem("collectionsState"), null);
  assert.equal(CollectionsStore.getForProfile("1")[0].folders[0].coverImageUrl, cover);
  assert.match(storedRecord().rawValue, /Platforms/);
  assert.doesNotMatch(storedRecord().rawValue, /profileScopedPacked/);
});

test("profile changes persist to IndexedDB and a failed durable write rolls back memory", async () => {
  const before = CollectionsStore.getForProfile("1");
  const changed = [{ ...before[0], title: "Renamed" }];
  CollectionsStore.replaceForProfile("1", changed, { silentSync: true });
  assert.equal(await CollectionsStore.flush(), true);
  assert.match(storedRecord().rawValue, /Renamed/);

  fakeIndexedDb.failWrites = true;
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    CollectionsStore.replaceForProfile("1", [{ ...before[0], title: "Lost" }], {
      silentSync: true
    });
    assert.equal(await CollectionsStore.flush(), false);
  } finally {
    console.warn = originalWarn;
    fakeIndexedDb.failWrites = false;
  }
  assert.equal(CollectionsStore.getForProfile("1")[0].title, "Renamed");
  assert.match(storedRecord().rawValue, /Renamed/);
});

test("profiles are isolated and profile removal persists", async () => {
  assert.deepEqual(CollectionsStore.getForProfile("2"), []);
  CollectionsStore.replaceForProfile("2", [{ id: "c2", title: "Other profile", folders: [] }], {
    silentSync: true
  });
  assert.equal(await CollectionsStore.flush(), true);
  assert.equal(CollectionsStore.getForProfile("2")[0].title, "Other profile");
  assert.equal(CollectionsStore.getForProfile("1")[0].title, "Renamed");

  assert.equal(await CollectionsStore.clearProfileData("2"), true);
  assert.deepEqual(CollectionsStore.getForProfile("2"), []);
  assert.doesNotMatch(storedRecord().rawValue, /Other profile/);
  assert.match(storedRecord().rawValue, /Renamed/);
});

test("sign-out clears the IndexedDB copy too", async () => {
  assert.equal(await CollectionsStore.clearAll(), true);
  assert.equal(storedRecord(), null);
  assert.deepEqual(CollectionsStore.getForProfile("1"), []);
});
