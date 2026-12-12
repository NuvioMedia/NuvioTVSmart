import { test } from "node:test";
import assert from "node:assert/strict";

import { HomeCatalogSnapshotStore } from "./homeCatalogSnapshotStore.js";

// IDBObjectStore.getAllKeys() arrived in Chromium 48. On webOS 3.x (Chromium 38)
// only cursors exist, so clearing a profile must not depend on getAllKeys().
function installCursorOnlyIndexedDb(records) {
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
    openCursor: () => {
      const keys = [...records.keys()];
      let index = 0;
      const result = {};
      const advance = () => {
        queueMicrotask(() => {
          const key = keys[index];
          result.result =
            index < keys.length
              ? {
                  key,
                  value: records.get(key),
                  continue: () => {
                    index += 1;
                    advance();
                  }
                }
              : null;
          result.onsuccess?.();
        });
      };
      advance();
      return result;
    }
  };
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => {},
    transaction: () => {
      const transaction = { objectStore: () => store };
      // Complete only after queued cursor steps and deletes have run.
      setTimeout(() => transaction.oncomplete?.(), 0);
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
}

test("clearProfile works without IDBObjectStore.getAllKeys (Chromium 38)", async () => {
  const records = new Map([
    ["2:home:a", { key: "2:home:a" }],
    ["2:home:b", { key: "2:home:b" }],
    ["3:home:a", { key: "3:home:a" }]
  ]);
  installCursorOnlyIndexedDb(records);
  try {
    assert.equal(await HomeCatalogSnapshotStore.clearProfile("2"), true);
    assert.deepEqual([...records.keys()], ["3:home:a"]);
  } finally {
    delete globalThis.indexedDB;
  }
});
