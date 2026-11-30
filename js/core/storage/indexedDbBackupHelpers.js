export const DEFAULT_IDB_TIMEOUT_MS = 1500;

export function canUseIndexedDb() {
  return (
    typeof globalThis.indexedDB !== "undefined" &&
    globalThis.indexedDB !== null &&
    typeof globalThis.indexedDB.open === "function"
  );
}

export function createIndexedDbHandle({
  databaseName,
  databaseVersion = 1,
  storeName,
  keyPath = "key",
  defaultTimeoutMs = DEFAULT_IDB_TIMEOUT_MS
}) {
  let databasePromise = null;
  let openDatabaseHandle = null;

  function reset(database = null) {
    if (database && openDatabaseHandle && openDatabaseHandle !== database) {
      return;
    }
    databasePromise = null;
    try {
      openDatabaseHandle?.close?.();
    } catch (_) {}
    openDatabaseHandle = null;
  }

  function open(timeoutMs = defaultTimeoutMs) {
    if (!canUseIndexedDb()) return Promise.resolve(null);
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (database) => {
        if (settled) {
          if (database && database !== openDatabaseHandle) {
            try {
              database.close?.();
            } catch (_) {}
          }
          return;
        }
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (!database) {
          databasePromise = null;
        } else {
          openDatabaseHandle = database;
          try {
            database.onversionchange = () => {
              reset(database);
            };
            database.onclose = () => {
              if (openDatabaseHandle === database) {
                openDatabaseHandle = null;
                databasePromise = null;
              }
            };
          } catch (_) {}
        }
        resolve(database);
      };

      if (typeof globalThis.setTimeout === "function") {
        timer = globalThis.setTimeout(() => finish(null), timeoutMs);
        timer?.unref?.();
      }

      let request;
      try {
        request = globalThis.indexedDB.open(databaseName, databaseVersion);
      } catch (_) {
        finish(null);
        return;
      }

      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          if (!database.objectStoreNames.contains(storeName)) {
            database.createObjectStore(storeName, { keyPath });
          }
        } catch (_) {}
      };
      request.onsuccess = () => finish(request.result || null);
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    });
    return databasePromise;
  }

  function withTransaction(
    database,
    { mode = "readonly", timeoutMs = defaultTimeoutMs, fallbackValue = false, run }
  ) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        resolve(value);
      };

      if (typeof globalThis.setTimeout === "function") {
        timer = globalThis.setTimeout(() => finish(fallbackValue), timeoutMs);
        timer?.unref?.();
      }

      try {
        const tx = database.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        tx.onerror = () => finish(fallbackValue);
        tx.onabort = () => finish(fallbackValue);
        run(store, tx, finish);
      } catch (_) {
        reset(database);
        finish(fallbackValue);
      }
    });
  }

  return {
    reset,
    open,
    withTransaction
  };
}
