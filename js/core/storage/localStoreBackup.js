const DATABASE_NAME = "nuvio_local_store_backup";
const DATABASE_VERSION = 1;
const STORE_NAME = "kv";
const IDB_TIMEOUT_MS = 1500;
const WRITE_DEBOUNCE_MS = 100;
// Preferences are small. Account lists and cached payloads can reach the
// localStorage quota, and duplicating them on every write would compete with
// playback on single-core TVs, so the mirror only keeps compact values.
const MAX_BACKUP_RAW_LENGTH = 64 * 1024;

const EXCLUDED_KEYS = new Set([
  // Auth session keys are managed separately and must never be mirrored here.
  "access_token",
  "refresh_token",
  "is_anonymous_session",
  "traktAuthState",
  "simklAuthState",
  "mdbListAccounts",
  // Volatile or large caches.
  "homeImageCache.v1",
  "homeContinueWatchingDisplaySnapshot",
  "homeContinueWatchingEnrichmentCache",
  "homeContinueWatchingNoNextUpSeeds",
  "addonManifestCacheV2",
  "streamLinkCache",
  "pluginCodeCache",
  "nuvioServerConfigurationV1",
  "nuvio.tvMeasuredTier",
  "nuvio_tmdb_negative_v1",
  "memberAccessCache",
  "profileLockStateCache",
  "nuvioSyncBackoffState",
  "webos_last_resume_route",
  "settingsScreenUiState"
]);

const EXCLUDED_PREFIXES = ["traktCachedStats:", "nuvio."];

let databasePromise = null;
let openDatabaseHandle = null;
let debounceTimer = null;
let immediateDeleteScheduled = false;
let mutationVersion = 0;
let clearGeneration = 0;
let opChain = Promise.resolve();
let onKeyRestoredCallback = null;

const pendingWrites = new Map();
const pendingDeletes = new Set();
const explicitlyRemovedKeys = new Set();
const keyLatestVersion = new Map();
const backedUpRawValues = new Map();

let lifecycleTargets = null;

function canUseIndexedDb() {
  return (
    typeof globalThis.indexedDB !== "undefined" &&
    globalThis.indexedDB !== null &&
    typeof globalThis.indexedDB.open === "function"
  );
}

export function isEligibleBackupKey(key) {
  if (typeof key !== "string" || !key) {
    return false;
  }
  if (EXCLUDED_KEYS.has(key)) {
    return false;
  }
  for (let index = 0; index < EXCLUDED_PREFIXES.length; index += 1) {
    if (key.startsWith(EXCLUDED_PREFIXES[index])) {
      return false;
    }
  }
  return true;
}

function isBackupValueWithinLimit(rawValue) {
  return typeof rawValue === "string" && rawValue.length <= MAX_BACKUP_RAW_LENGTH;
}

function clearDebounceTimer() {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function resetOpenDatabase(database = null) {
  if (database && openDatabaseHandle && openDatabaseHandle !== database) {
    return;
  }
  databasePromise = null;
  try {
    openDatabaseHandle?.close?.();
  } catch (_) {}
  openDatabaseHandle = null;
}

function openDatabase(timeoutMs = IDB_TIMEOUT_MS) {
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
            resetOpenDatabase(database);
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
      request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (_) {
      finish(null);
      return;
    }

    request.onupgradeneeded = () => {
      try {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      } catch (_) {}
    };
    request.onsuccess = () => finish(request.result || null);
    request.onerror = () => finish(null);
    request.onblocked = () => finish(null);
  });
  return databasePromise;
}

function readAllRecords(database, timeoutMs = IDB_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve(result);
    };

    if (typeof globalThis.setTimeout === "function") {
      timer = globalThis.setTimeout(() => finish(null), timeoutMs);
      timer?.unref?.();
    }

    try {
      const tx = database.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      if (typeof store.getAll === "function") {
        const request = store.getAll();
        request.onsuccess = () => {
          finish(Array.isArray(request.result) ? request.result : []);
        };
        request.onerror = () => finish(null);
      } else if (typeof store.openCursor === "function") {
        const rows = [];
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor) {
            rows.push(cursor.value);
            cursor.continue();
          } else {
            finish(rows);
          }
        };
        request.onerror = () => finish(null);
      } else {
        finish(null);
        return;
      }
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch (_) {
      resetOpenDatabase(database);
      finish(null);
    }
  });
}

function writeBatchToDb(entries, timeoutMs = IDB_TIMEOUT_MS) {
  if (!entries.length) return Promise.resolve(true);
  return openDatabase(timeoutMs).then((database) => {
    if (!database) return false;
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        resolve(Boolean(ok));
      };

      if (typeof globalThis.setTimeout === "function") {
        timer = globalThis.setTimeout(() => finish(false), timeoutMs);
        timer?.unref?.();
      }

      try {
        const tx = database.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const now = Date.now();
        for (let index = 0; index < entries.length; index += 1) {
          store.put({
            key: entries[index].key,
            rawValue: entries[index].rawValue,
            updatedAt: now
          });
        }
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (_) {
        resetOpenDatabase(database);
        finish(false);
      }
    });
  });
}

function deleteKeysFromDb(keys, timeoutMs = IDB_TIMEOUT_MS) {
  if (!keys.length) return Promise.resolve(true);
  return openDatabase(timeoutMs).then((database) => {
    if (!database) return false;
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        resolve(Boolean(ok));
      };

      if (typeof globalThis.setTimeout === "function") {
        timer = globalThis.setTimeout(() => finish(false), timeoutMs);
        timer?.unref?.();
      }

      try {
        const tx = database.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        for (let index = 0; index < keys.length; index += 1) {
          store.delete(keys[index]);
        }
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (_) {
        resetOpenDatabase(database);
        finish(false);
      }
    });
  });
}

function clearStoreInDb(timeoutMs = IDB_TIMEOUT_MS) {
  return openDatabase(timeoutMs).then((database) => {
    if (!database) return false;
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        resolve(Boolean(ok));
      };

      if (typeof globalThis.setTimeout === "function") {
        timer = globalThis.setTimeout(() => finish(false), timeoutMs);
        timer?.unref?.();
      }

      try {
        const tx = database.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (_) {
        resetOpenDatabase(database);
        finish(false);
      }
    });
  });
}

function enqueueDbOp(task) {
  const run = opChain.then(
    () =>
      Promise.resolve()
        .then(task)
        .catch(() => false),
    () =>
      Promise.resolve()
        .then(task)
        .catch(() => false)
  );
  opChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function drainPendingDeletesNow() {
  if (!pendingDeletes.size) {
    return null;
  }
  const capturedClearGen = clearGeneration;
  const keys = Array.from(pendingDeletes);
  const versions = new Map();
  for (let index = 0; index < keys.length; index += 1) {
    versions.set(keys[index], keyLatestVersion.get(keys[index]) || 0);
  }
  pendingDeletes.clear();

  return enqueueDbOp(async () => {
    if (clearGeneration !== capturedClearGen) {
      return true;
    }
    const activeKeys = keys.filter(
      (key) => (keyLatestVersion.get(key) || 0) === (versions.get(key) || 0)
    );
    if (!activeKeys.length) {
      return true;
    }
    const ok = await deleteKeysFromDb(activeKeys);
    if (ok && clearGeneration === capturedClearGen) {
      for (let index = 0; index < activeKeys.length; index += 1) {
        const key = activeKeys[index];
        if ((keyLatestVersion.get(key) || 0) === (versions.get(key) || 0)) {
          backedUpRawValues.delete(key);
        }
      }
    }
    return ok;
  });
}

function scheduleImmediateDeleteDrain() {
  if (immediateDeleteScheduled) {
    return;
  }
  immediateDeleteScheduled = true;
  Promise.resolve().then(() => {
    immediateDeleteScheduled = false;
    drainPendingDeletesNow();
  });
}

function drainPendingWritesNow() {
  clearDebounceTimer();
  if (!pendingWrites.size) {
    return null;
  }
  const capturedClearGen = clearGeneration;
  const entries = Array.from(pendingWrites.values());
  pendingWrites.clear();

  return enqueueDbOp(async () => {
    if (clearGeneration !== capturedClearGen) {
      return true;
    }
    const activeEntries = entries.filter(
      (entry) =>
        entry.clearGen === clearGeneration &&
        !explicitlyRemovedKeys.has(entry.key) &&
        (keyLatestVersion.get(entry.key) || 0) === entry.version
    );
    if (!activeEntries.length) {
      return true;
    }
    const ok = await writeBatchToDb(activeEntries);
    if (ok && clearGeneration === capturedClearGen) {
      for (let index = 0; index < activeEntries.length; index += 1) {
        const entry = activeEntries[index];
        if ((keyLatestVersion.get(entry.key) || 0) === entry.version) {
          backedUpRawValues.set(entry.key, entry.rawValue);
        }
      }
    }
    return ok;
  });
}

function scheduleDebouncedFlush() {
  if (debounceTimer !== null || typeof globalThis.setTimeout !== "function") {
    if (debounceTimer === null) {
      drainPendingWritesNow();
    }
    return;
  }
  debounceTimer = globalThis.setTimeout(() => {
    debounceTimer = null;
    drainPendingWritesNow();
  }, WRITE_DEBOUNCE_MS);
  debounceTimer?.unref?.();
}

function uninstallLifecycleListeners() {
  if (!lifecycleTargets) {
    return;
  }
  const { win, doc, onPageHide, onVisibilityChange, onWebkitVisibilityChange, onBeforeExitApp } =
    lifecycleTargets;
  try {
    win?.removeEventListener?.("pagehide", onPageHide);
  } catch (_) {}
  try {
    doc?.removeEventListener?.("visibilitychange", onVisibilityChange);
  } catch (_) {}
  try {
    doc?.removeEventListener?.("webkitvisibilitychange", onWebkitVisibilityChange);
  } catch (_) {}
  try {
    doc?.removeEventListener?.("nuvio:beforeExitApp", onBeforeExitApp);
  } catch (_) {}
  lifecycleTargets = null;
}

function installLifecycleListeners() {
  if (lifecycleTargets) {
    return;
  }
  const win = typeof globalThis.window !== "undefined" ? globalThis.window : null;
  const doc = typeof globalThis.document !== "undefined" ? globalThis.document : null;
  if (!win && !doc) {
    return;
  }

  const flushNow = () => {
    void LocalStoreBackup.flush();
  };
  const onVisibilityChange = () => {
    if (doc?.visibilityState === "hidden") {
      flushNow();
    }
  };
  const onWebkitVisibilityChange = () => {
    if (doc?.webkitHidden === true) {
      flushNow();
    }
  };

  try {
    win?.addEventListener?.("pagehide", flushNow);
  } catch (_) {}
  try {
    doc?.addEventListener?.("visibilitychange", onVisibilityChange);
  } catch (_) {}
  try {
    doc?.addEventListener?.("webkitvisibilitychange", onWebkitVisibilityChange);
  } catch (_) {}
  try {
    doc?.addEventListener?.("nuvio:beforeExitApp", flushNow);
  } catch (_) {}

  lifecycleTargets = {
    win,
    doc,
    onPageHide: flushNow,
    onVisibilityChange,
    onWebkitVisibilityChange,
    onBeforeExitApp: flushNow
  };
}

export const LocalStoreBackup = {
  isEligibleBackupKey,

  setOnKeyRestored(callback) {
    onKeyRestoredCallback = typeof callback === "function" ? callback : null;
  },

  installLifecycleListeners,

  scheduleSet(key, rawValue) {
    try {
      if (!isEligibleBackupKey(key)) {
        return;
      }
      if (!isBackupValueWithinLimit(rawValue)) {
        this.remove(key);
        return;
      }
      if (!canUseIndexedDb()) {
        return;
      }
      installLifecycleListeners();
      const version = ++mutationVersion;
      explicitlyRemovedKeys.delete(key);
      pendingDeletes.delete(key);
      keyLatestVersion.set(key, version);
      pendingWrites.set(key, {
        key,
        rawValue,
        version,
        clearGen: clearGeneration
      });
      scheduleDebouncedFlush();
    } catch (_) {}
  },

  remove(key) {
    try {
      if (!isEligibleBackupKey(key)) {
        return;
      }
      const version = ++mutationVersion;
      pendingWrites.delete(key);
      explicitlyRemovedKeys.add(key);
      keyLatestVersion.set(key, version);
      backedUpRawValues.delete(key);
      if (!canUseIndexedDb()) {
        return;
      }
      pendingDeletes.add(key);
      scheduleImmediateDeleteDrain();
    } catch (_) {}
  },

  clear() {
    try {
      clearDebounceTimer();
      clearGeneration += 1;
      mutationVersion += 1;
      pendingWrites.clear();
      pendingDeletes.clear();
      explicitlyRemovedKeys.clear();
      keyLatestVersion.clear();
      backedUpRawValues.clear();
      immediateDeleteScheduled = false;
      if (!canUseIndexedDb()) {
        return Promise.resolve(false);
      }
      const capturedClearGen = clearGeneration;
      return enqueueDbOp(async () => {
        if (clearGeneration !== capturedClearGen) {
          return true;
        }
        return clearStoreInDb();
      });
    } catch (_) {
      return Promise.resolve(false);
    }
  },

  async flush() {
    try {
      clearDebounceTimer();
      if (!canUseIndexedDb()) {
        pendingWrites.clear();
        pendingDeletes.clear();
        return false;
      }
      const deleteOp = drainPendingDeletesNow();
      const writeOp = drainPendingWritesNow();
      await opChain;
      if (writeOp) {
        return Boolean(await writeOp);
      }
      if (deleteOp) {
        return Boolean(await deleteOp);
      }
      return true;
    } catch (_) {
      return false;
    }
  },

  async hydrateMissingFromBackup({ timeoutMs = IDB_TIMEOUT_MS } = {}) {
    const empty = { ok: false, restoredCount: 0, restoredKeys: [] };
    try {
      installLifecycleListeners();
      if (!canUseIndexedDb()) {
        return empty;
      }
      const storage =
        typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
      if (!storage) {
        return empty;
      }

      const startClearGen = clearGeneration;
      const startedAt = Date.now();
      const database = await openDatabase(timeoutMs);
      if (!database || clearGeneration !== startClearGen) {
        return empty;
      }

      const elapsedMs = Date.now() - startedAt;
      const remainingMs = Math.max(1, timeoutMs - elapsedMs);
      const rows = await readAllRecords(database, remainingMs);
      if (!Array.isArray(rows) || clearGeneration !== startClearGen) {
        return empty;
      }

      const restoredKeys = [];
      for (let index = 0; index < rows.length; index += 1) {
        const record = rows[index];
        const key = record?.key;
        const rawValue = record?.rawValue;
        if (!isEligibleBackupKey(key) || !isBackupValueWithinLimit(rawValue)) {
          continue;
        }
        if (explicitlyRemovedKeys.has(key)) {
          continue;
        }
        backedUpRawValues.set(key, rawValue);
        try {
          if (storage.getItem(key) === null) {
            storage.setItem(key, rawValue);
            restoredKeys.push(key);
            try {
              onKeyRestoredCallback?.(key);
            } catch (_) {}
          }
        } catch (_) {
          // Keep hydrating remaining keys if a single key fails.
        }
      }

      return {
        ok: true,
        restoredCount: restoredKeys.length,
        restoredKeys
      };
    } catch (_) {
      return empty;
    }
  },

  async seedFromLocalStorage() {
    const empty = { ok: false, seededCount: 0 };
    try {
      installLifecycleListeners();
      if (!canUseIndexedDb()) {
        return empty;
      }
      const storage =
        typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
      if (!storage) {
        return empty;
      }

      const snapshotClearGen = clearGeneration;
      const candidates = [];
      try {
        const length = Number(storage.length || 0);
        for (let index = 0; index < length; index += 1) {
          const key = storage.key(index);
          if (!isEligibleBackupKey(key) || explicitlyRemovedKeys.has(key)) {
            continue;
          }
          const rawValue = storage.getItem(key);
          if (!isBackupValueWithinLimit(rawValue)) {
            continue;
          }
          if (backedUpRawValues.get(key) === rawValue) {
            continue;
          }
          candidates.push({
            key,
            rawValue,
            version: keyLatestVersion.get(key) || 0,
            clearGen: snapshotClearGen
          });
        }
      } catch (_) {
        return empty;
      }

      if (!candidates.length) {
        return { ok: true, seededCount: 0 };
      }

      let writtenCount = 0;
      const ok = await enqueueDbOp(async () => {
        if (clearGeneration !== snapshotClearGen) {
          return true;
        }
        const activeCandidates = candidates.filter(
          (entry) =>
            !explicitlyRemovedKeys.has(entry.key) &&
            !pendingWrites.has(entry.key) &&
            (keyLatestVersion.get(entry.key) || 0) === entry.version &&
            backedUpRawValues.get(entry.key) !== entry.rawValue
        );
        if (!activeCandidates.length) {
          return true;
        }
        const wrote = await writeBatchToDb(activeCandidates);
        if (wrote && clearGeneration === snapshotClearGen) {
          for (let index = 0; index < activeCandidates.length; index += 1) {
            const entry = activeCandidates[index];
            if ((keyLatestVersion.get(entry.key) || 0) === entry.version) {
              backedUpRawValues.set(entry.key, entry.rawValue);
            }
          }
          writtenCount = activeCandidates.length;
        }
        return wrote;
      });

      return { ok: Boolean(ok), seededCount: writtenCount };
    } catch (_) {
      return empty;
    }
  },

  resetForTests() {
    clearDebounceTimer();
    pendingWrites.clear();
    pendingDeletes.clear();
    explicitlyRemovedKeys.clear();
    keyLatestVersion.clear();
    backedUpRawValues.clear();
    immediateDeleteScheduled = false;
    clearGeneration += 1;
    mutationVersion = 0;
    opChain = Promise.resolve();
    uninstallLifecycleListeners();
    resetOpenDatabase();
  }
};
