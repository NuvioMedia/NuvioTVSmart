import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildHomeCatalogSnapshotKey,
  compactHomeCatalogRows,
  HomeCatalogSnapshotStore,
  isHomeCatalogSnapshotFresh
} from "./homeCatalogSnapshotStore.js";

const descriptors = [
  {
    addonBaseUrl: "https://a.example/",
    addonId: "a",
    type: "movie",
    catalogId: "top"
  },
  {
    addonBaseUrl: "https://b.example/",
    addonId: "b",
    type: "series",
    catalogId: "new"
  }
];

test("snapshot key is stable for the same profile, addons and Home order", () => {
  const prefs = { order: ["a:movie:top"], disabled: [], customTitles: {} };
  const first = buildHomeCatalogSnapshotKey({
    profileId: "2",
    addonDescriptors: descriptors,
    homeCatalogPrefs: prefs
  });
  const second = buildHomeCatalogSnapshotKey({
    profileId: "2",
    addonDescriptors: [...descriptors].reverse(),
    homeCatalogPrefs: { ...prefs, order: [...prefs.order] }
  });
  assert.equal(first, second);
  assert.match(first, /^2:/);
});

test("snapshot key changes when the profile or addons change", () => {
  const prefs = { order: ["a:movie:top"], disabled: [], customTitles: {} };
  const base = buildHomeCatalogSnapshotKey({
    profileId: "2",
    addonDescriptors: descriptors,
    homeCatalogPrefs: prefs
  });
  assert.notEqual(
    base,
    buildHomeCatalogSnapshotKey({
      profileId: "3",
      addonDescriptors: descriptors,
      homeCatalogPrefs: prefs
    })
  );
  assert.notEqual(
    base,
    buildHomeCatalogSnapshotKey({
      profileId: "2",
      addonDescriptors: descriptors.slice(0, 1),
      homeCatalogPrefs: prefs
    })
  );
});

test("row order and visibility keep the cached rows, titles do not", () => {
  const prefs = { order: ["a:movie:top"], disabled: [], customTitles: {} };
  const base = buildHomeCatalogSnapshotKey({
    profileId: "2",
    addonDescriptors: descriptors,
    homeCatalogPrefs: prefs
  });
  assert.equal(
    base,
    buildHomeCatalogSnapshotKey({
      profileId: "2",
      addonDescriptors: descriptors,
      homeCatalogPrefs: {
        order: ["b:series:new", "a:movie:top"],
        disabled: ["a:movie:top"],
        customTitles: {}
      }
    }),
    "order and visibility are applied at paint time"
  );
  assert.notEqual(
    base,
    buildHomeCatalogSnapshotKey({
      profileId: "2",
      addonDescriptors: descriptors,
      homeCatalogPrefs: {
        ...prefs,
        customTitles: { "a:movie:top": "My row" }
      }
    }),
    "the stored row name carries the custom title"
  );
});

function row(key, itemCount = 2) {
  return {
    addonId: "a",
    addonName: "A",
    addonBaseUrl: "https://a.example/",
    catalogId: "top",
    catalogName: "Top",
    apiType: "movie",
    type: "series",
    skipStep: 20,
    homeCatalogKey: key,
    homeCatalogDisableKey: key,
    loadingItems: [{ id: "loading" }],
    result: {
      status: "success",
      data: {
        items: Array.from({ length: itemCount }, (_, index) => ({
          id: `tt${index}`,
          name: `Title ${index}`,
          poster: `https://image.tmdb.org/t/p/w500/${index}.jpg`
        }))
      }
    }
  };
}

test("only successful catalog rows are written, with bounded items and no loading rows", () => {
  const collection = { rowKind: "collection", homeCatalogKey: "collection:1" };
  const failed = { ...row("failed"), result: { status: "error" } };
  const compact = compactHomeCatalogRows([
    collection,
    failed,
    row("a:movie:top", 200),
    { ...row("empty"), result: { status: "success", data: { items: [] } } }
  ]);
  assert.equal(compact.length, 1);
  assert.equal(compact[0].homeCatalogKey, "a:movie:top");
  assert.equal(compact[0].loadingItems, null);
  assert.equal(compact[0].type, "series", "the row type drives its title suffix and cache key");
  assert.equal(compact[0].skipStep, 20);
  assert.equal(compact[0].result.data.items.length, 60);
  assert.equal(compact[0].result.data.items[0].poster, "https://image.tmdb.org/t/p/w500/0.jpg");
});

test("snapshot freshness rejects another version, missing rows and expired records", () => {
  const now = 1_000_000_000;
  const fresh = { version: 3, savedAt: now - 1000, rows: [row("a")] };
  assert.equal(isHomeCatalogSnapshotFresh(fresh, now), true);
  assert.equal(isHomeCatalogSnapshotFresh({ ...fresh, version: 1 }, now), false);
  assert.equal(isHomeCatalogSnapshotFresh({ ...fresh, rows: null }, now), false);
  assert.equal(
    isHomeCatalogSnapshotFresh({ ...fresh, savedAt: now - 13 * 60 * 60 * 1000 }, now),
    false
  );
});

function installFakeIndexedDb() {
  const records = new Map();
  const request = (run) => {
    const result = {};
    queueMicrotask(() => {
      result.result = run();
      result.onsuccess?.();
    });
    return result;
  };
  const store = {
    put: (record) => {
      records.set(record.key, record);
      return {};
    },
    get: (key) => request(() => records.get(key)),
    delete: (key) => {
      records.delete(key);
      return {};
    },
    clear: () => {
      records.clear();
      return {};
    },
    getAll: () => request(() => [...records.values()]),
    getAllKeys: () => request(() => [...records.keys()])
  };
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => {},
    transaction: () => {
      const transaction = { objectStore: () => store };
      queueMicrotask(() => transaction.oncomplete?.());
      return transaction;
    }
  };
  globalThis.indexedDB = {
    open: () => {
      const result = {};
      queueMicrotask(() => {
        result.result = database;
        result.onupgradeneeded?.();
        result.onsuccess?.();
      });
      return result;
    }
  };
  return records;
}

test("snapshot store round-trips, expires and clears by profile", async () => {
  const records = installFakeIndexedDb();
  try {
    const key = buildHomeCatalogSnapshotKey({
      profileId: "2",
      addonDescriptors: descriptors,
      homeCatalogPrefs: { order: [], disabled: [], customTitles: {} }
    });
    await HomeCatalogSnapshotStore.clearAll();
    assert.equal(await HomeCatalogSnapshotStore.read({ key }), null);

    assert.equal(await HomeCatalogSnapshotStore.write({ key, rows: [row("a:movie:top")] }), true);
    const stored = await HomeCatalogSnapshotStore.read({ key });
    assert.equal(stored.length, 1);
    assert.equal(stored[0].result.data.items.length, 2);

    const record = records.get(key);
    record.savedAt = Date.now() - 13 * 60 * 60 * 1000;
    records.set(key, record);
    assert.equal(await HomeCatalogSnapshotStore.read({ key }), null);

    await HomeCatalogSnapshotStore.write({ key, rows: [row("a:movie:top")] });
    assert.equal(await HomeCatalogSnapshotStore.clearProfile("2"), true);
    assert.equal(await HomeCatalogSnapshotStore.read({ key }), null);
  } finally {
    delete globalThis.indexedDB;
  }
});

test("a stored row is a private copy, bounded and without undefined fields", () => {
  const item = { id: "tt1", name: "One", extra: { tags: ["a"] }, missing: undefined };
  const row = {
    homeCatalogKey: "a",
    skipStep: 20,
    retryPending: true,
    result: {
      status: "success",
      data: { hasMore: true, items: [item, ...Array.from({ length: 80 }, () => ({ id: "x" }))] }
    }
  };
  const [stored] = compactHomeCatalogRows([row]);
  item.extra.tags.push("b");
  assert.equal(stored.result.data.items.length, 60);
  assert.deepEqual(stored.result.data.items[0], {
    id: "tt1",
    name: "One",
    extra: { tags: ["a"] }
  });
  assert.equal(stored.result.data.hasMore, true);
  assert.equal(stored.skipStep, 20);
  assert.equal(stored.loadingItems, null);
  assert.equal("retryPending" in stored, false);
});

test("a write reads the stored rows only when there are records to remove", async () => {
  const records = installFakeIndexedDb();
  // The store keeps its database open, so this fake needs its own copy.
  const { HomeCatalogSnapshotStore: Store } = await import("./homeCatalogSnapshotStore.js?trim");
  const database = await new Promise((resolve) => {
    const opening = globalThis.indexedDB.open();
    opening.onsuccess = () => resolve(opening.result);
  });
  const store = database.transaction().objectStore();
  const getAll = store.getAll;
  let fullReads = 0;
  store.getAll = () => {
    fullReads += 1;
    return getAll();
  };
  try {
    for (let index = 1; index <= 8; index += 1) {
      await Store.write({ key: `${index}:k`, rows: [row("a:movie:top")] });
      records.get(`${index}:k`).savedAt = index;
    }
    assert.equal(fullReads, 0);
    await Store.write({ key: "9:k", rows: [row("a:movie:top")] });
    assert.equal(fullReads, 1);
    assert.equal(records.size, 8);
    assert.equal(records.has("1:k"), false);
  } finally {
    delete globalThis.indexedDB;
  }
});
