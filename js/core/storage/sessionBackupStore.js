import { SessionStore } from "./sessionStore.js";
import {
  DEFAULT_IDB_TIMEOUT_MS,
  canUseIndexedDb,
  createIndexedDbHandle
} from "./indexedDbBackupHelpers.js";

const DATABASE_NAME = "nuvio_auth_session_backup";
const DATABASE_VERSION = 1;
const STORE_NAME = "session";
const RECORD_KEY = "active";

const dbHandle = createIndexedDbHandle({
  databaseName: DATABASE_NAME,
  databaseVersion: DATABASE_VERSION,
  storeName: STORE_NAME,
  keyPath: "key",
  defaultTimeoutMs: DEFAULT_IDB_TIMEOUT_MS
});

let clearGeneration = 0;
let opChain = Promise.resolve();

function enqueueOp(task, fallbackValue) {
  const run = opChain.then(
    () =>
      Promise.resolve()
        .then(task)
        .catch(() => fallbackValue),
    () =>
      Promise.resolve()
        .then(task)
        .catch(() => fallbackValue)
  );
  opChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function normalizeBackendUrl(value) {
  return String(value || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase();
}

export const SessionBackupStore = {
  async load() {
    if (!canUseIndexedDb()) return null;
    const capturedClearGen = clearGeneration;
    return enqueueOp(async () => {
      if (clearGeneration !== capturedClearGen) {
        return null;
      }
      const database = await dbHandle.open();
      if (!database || clearGeneration !== capturedClearGen) {
        return null;
      }
      const result = await dbHandle.withTransaction(database, {
        mode: "readonly",
        fallbackValue: null,
        run: (store, _tx, finish) => {
          const request = store.get(RECORD_KEY);
          request.onsuccess = () => {
            const row = request.result;
            const accessToken = SessionStore.normalizeToken(row?.accessToken);
            const refreshToken = SessionStore.normalizeToken(row?.refreshToken);
            if (!accessToken || !refreshToken) {
              finish(null);
              return;
            }
            finish({
              accessToken,
              refreshToken,
              backendUrl: normalizeBackendUrl(row?.backendUrl),
              updatedAt: Number(row?.updatedAt || 0) || 0
            });
          };
          request.onerror = () => finish(null);
        }
      });
      if (clearGeneration !== capturedClearGen) {
        return null;
      }
      return result;
    }, null);
  },

  async save({ accessToken, refreshToken, backendUrl = "" } = {}) {
    const normalizedAccessToken = SessionStore.normalizeToken(accessToken);
    const normalizedRefreshToken = SessionStore.normalizeToken(refreshToken);
    if (!normalizedAccessToken || !normalizedRefreshToken) {
      return false;
    }
    if (!canUseIndexedDb()) return false;
    const capturedClearGen = clearGeneration;
    const normalizedBackendUrl = normalizeBackendUrl(backendUrl);
    return enqueueOp(async () => {
      if (clearGeneration !== capturedClearGen) {
        return false;
      }
      const database = await dbHandle.open();
      if (!database || clearGeneration !== capturedClearGen) {
        return false;
      }
      return Boolean(
        await dbHandle.withTransaction(database, {
          mode: "readwrite",
          fallbackValue: false,
          run: (store, tx, finish) => {
            store.put({
              key: RECORD_KEY,
              accessToken: normalizedAccessToken,
              refreshToken: normalizedRefreshToken,
              backendUrl: normalizedBackendUrl,
              updatedAt: Date.now()
            });
            tx.oncomplete = () => finish(true);
          }
        })
      );
    }, false);
  },

  async clear() {
    clearGeneration += 1;
    if (!canUseIndexedDb()) return true;
    const capturedClearGen = clearGeneration;
    return enqueueOp(async () => {
      if (clearGeneration !== capturedClearGen) {
        return true;
      }
      const database = await dbHandle.open();
      if (!database) return false;
      return Boolean(
        await dbHandle.withTransaction(database, {
          mode: "readwrite",
          fallbackValue: false,
          run: (store, tx, finish) => {
            store.delete(RECORD_KEY);
            tx.oncomplete = () => finish(true);
          }
        })
      );
    }, false);
  },

  resetForTests() {
    clearGeneration += 1;
    opChain = Promise.resolve();
    dbHandle.reset();
  }
};
