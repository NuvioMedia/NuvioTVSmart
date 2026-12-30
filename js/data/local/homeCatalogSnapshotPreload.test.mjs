import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const values = new Map();
globalThis.localStorage = {
  getItem: (key) => (values.has(key) ? values.get(key) : null),
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key)
};

const records = new Map();
let reads = [];
const request = (run) => {
  const result = {};
  queueMicrotask(() => {
    result.result = run();
    result.onsuccess?.();
  });
  return result;
};
const store = {
  get(key) {
    reads.push(key);
    return request(() => records.get(key));
  },
  put(record) {
    records.set(record.key, record);
    return {};
  },
  getAll: () => request(() => [...records.values()]),
  getAllKeys: () => request(() => [...records.keys()]),
  delete(key) {
    records.delete(key);
    return {};
  }
};
globalThis.indexedDB = {
  open: () =>
    request(() => ({
      objectStoreNames: { contains: () => true },
      transaction() {
        const transaction = { objectStore: () => store };
        setTimeout(() => transaction.oncomplete?.(), 0);
        return transaction;
      }
    }))
};

const { HomeCatalogSnapshotStore } = await import("./homeCatalogSnapshotStore.js");

const row = (id) => ({
  homeCatalogKey: id,
  result: { status: "success", data: { items: [{ id }] } }
});
const ids = (rows) => rows?.map((entry) => entry.homeCatalogKey);

beforeEach(async () => {
  await HomeCatalogSnapshotStore.clearProfile("1");
  records.clear();
  values.clear();
  await HomeCatalogSnapshotStore.write({ key: "1:a", rows: [row("a")] });
  reads = [];
});

test("Home uses the rows read during startup without reading them again", async () => {
  HomeCatalogSnapshotStore.preload();
  assert.deepEqual(ids(await HomeCatalogSnapshotStore.read({ key: "1:a" })), ["a"]);
  assert.deepEqual(reads, ["1:a"]);
  assert.deepEqual(ids(await HomeCatalogSnapshotStore.read({ key: "1:a" })), ["a"]);
  assert.deepEqual(reads, ["1:a", "1:a"]);
});

test("a different source never receives the preloaded rows", async () => {
  HomeCatalogSnapshotStore.preload();
  assert.equal(await HomeCatalogSnapshotStore.read({ key: "1:b" }), null);
  assert.deepEqual(reads, ["1:a", "1:b"]);
});

test("another profile's last key is not preloaded", () => {
  values.set("homeCatalogSnapshotLastKey", JSON.stringify("2:a"));
  HomeCatalogSnapshotStore.preload();
  assert.deepEqual(reads, []);
});

test("rows written or cleared after the preload win over it", async () => {
  HomeCatalogSnapshotStore.preload();
  await HomeCatalogSnapshotStore.write({ key: "1:a", rows: [row("new")] });
  assert.deepEqual(ids(await HomeCatalogSnapshotStore.read({ key: "1:a" })), ["new"]);
  HomeCatalogSnapshotStore.preload();
  await HomeCatalogSnapshotStore.clearProfile("1");
  assert.equal(await HomeCatalogSnapshotStore.read({ key: "1:a" }), null);
});
