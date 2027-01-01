import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const originalLocalStorage = globalThis.localStorage;
const originalIndexedDb = globalThis.indexedDB;
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;

function makeMemoryStorage() {
  const store = new Map();
  return {
    _store: store,
    getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
    setItem: (key, value) => store.set(String(key), String(value)),
    removeItem: (key) => store.delete(String(key)),
    clear: () => store.clear(),
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    }
  };
}

function makeFakeEventTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(eventOrType) {
      const event = typeof eventOrType === "string" ? { type: eventOrType } : eventOrType;
      const set = listeners.get(event.type);
      if (!set) return;
      for (const fn of Array.from(set)) {
        fn(event);
      }
    }
  };
}

function makeFakeIndexedDb({
  supportGetAll = true,
  hangOpen = false,
  hangRead = false,
  errorOpen = false,
  blockedOpen = false
} = {}) {
  const databases = new Map();
  let writeTxCount = 0;
  let openCount = 0;
  return {
    _databases: databases,
    getWriteTxCount: () => writeTxCount,
    getOpenCount: () => openCount,
    open(name) {
      openCount += 1;
      const req = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null
      };
      if (hangOpen) {
        return req;
      }
      queueMicrotask(() => {
        if (errorOpen) {
          req.onerror?.();
          return;
        }
        if (blockedOpen) {
          req.onblocked?.();
          return;
        }
        let stores = databases.get(name);
        const needsUpgrade = !stores;
        if (!stores) {
          stores = new Map();
          databases.set(name, stores);
        }
        const db = {
          objectStoreNames: {
            contains: (storeName) => stores.has(storeName)
          },
          createObjectStore: (storeName) => {
            if (!stores.has(storeName)) {
              stores.set(storeName, new Map());
            }
          },
          close() {},
          transaction(storeName, mode = "readonly") {
            if (mode === "readwrite") {
              writeTxCount += 1;
            }
            const store = stores.get(storeName) || new Map();
            stores.set(storeName, store);
            let pendingOps = 0;
            let completeScheduled = false;
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                const finishOp = () => {
                  pendingOps -= 1;
                  if (pendingOps === 0 && !completeScheduled) {
                    completeScheduled = true;
                    queueMicrotask(() => tx.oncomplete?.());
                  }
                };
                const objStore = {
                  get(key) {
                    pendingOps += 1;
                    const opReq = { result: undefined, onsuccess: null, onerror: null };
                    if (hangRead) return opReq;
                    queueMicrotask(() => {
                      const val = store.get(key);
                      opReq.result = val ? { ...val } : undefined;
                      opReq.onsuccess?.();
                      finishOp();
                    });
                    return opReq;
                  },
                  put(value) {
                    pendingOps += 1;
                    const opReq = { onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      store.set(value.key, { ...value });
                      opReq.onsuccess?.();
                      finishOp();
                    });
                    return opReq;
                  },
                  delete(key) {
                    pendingOps += 1;
                    const opReq = { onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      store.delete(key);
                      opReq.onsuccess?.();
                      finishOp();
                    });
                    return opReq;
                  },
                  clear() {
                    pendingOps += 1;
                    const opReq = { onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      store.clear();
                      opReq.onsuccess?.();
                      finishOp();
                    });
                    return opReq;
                  },
                  openCursor() {
                    pendingOps += 1;
                    const opReq = { result: null, onsuccess: null, onerror: null };
                    if (hangRead) return opReq;
                    const values = Array.from(store.values()).map((entry) => ({ ...entry }));
                    let idx = 0;
                    const emitNext = () => {
                      queueMicrotask(() => {
                        if (idx < values.length) {
                          const current = values[idx];
                          idx += 1;
                          opReq.result = {
                            value: current,
                            continue: () => emitNext()
                          };
                          opReq.onsuccess?.();
                        } else {
                          opReq.result = null;
                          opReq.onsuccess?.();
                          finishOp();
                        }
                      });
                    };
                    emitNext();
                    return opReq;
                  }
                };
                if (supportGetAll) {
                  objStore.getAll = () => {
                    pendingOps += 1;
                    const opReq = { result: [], onsuccess: null, onerror: null };
                    if (hangRead) return opReq;
                    queueMicrotask(() => {
                      opReq.result = Array.from(store.values()).map((entry) => ({ ...entry }));
                      opReq.onsuccess?.();
                      finishOp();
                    });
                    return opReq;
                  };
                }
                return objStore;
              }
            };
            return tx;
          }
        };
        req.result = db;
        if (needsUpgrade) {
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    }
  };
}

globalThis.localStorage = makeMemoryStorage();
globalThis.indexedDB = makeFakeIndexedDb();

const { LocalStore } = await import("./localStore.js");
const { LocalStoreBackup, isEligibleBackupKey } = await import("./localStoreBackup.js");
const { clearAccountLocalData } = await import("../auth/accountLocalDataReset.js");
const { ThemeStore } = await import("../../data/local/themeStore.js");
const { PlayerSettingsStore } = await import("../../data/local/playerSettingsStore.js");

let fakeIdb;

beforeEach(() => {
  globalThis.localStorage = makeMemoryStorage();
  fakeIdb = makeFakeIndexedDb();
  globalThis.indexedDB = fakeIdb;
  globalThis.window = makeFakeEventTarget();
  globalThis.document = makeFakeEventTarget({ visibilityState: "visible", webkitHidden: false });
  LocalStoreBackup.resetForTests();
});

afterEach(() => {
  LocalStoreBackup.resetForTests();
  globalThis.localStorage = originalLocalStorage;
  globalThis.indexedDB = originalIndexedDb;
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
});

test("isEligibleBackupKey allows user preference keys and blocks auth and volatile cache keys", () => {
  const allowed = [
    "experienceMode",
    "themeSettings",
    "layoutPreferences",
    "playerSettings",
    "streamPreferences",
    "trackPreferences",
    "continueWatchingPreferences",
    "deviceLocalPlayerPreferences",
    "ambientModeSettings",
    "profiles",
    "activeProfileId",
    "rememberLastProfile",
    "hasEverSelectedProfile",
    "hasSeenAuthQrOnFirstLaunch",
    "installedAddonUrls",
    "installedAddonDisplayNames",
    "installedAddonEnabledStates",
    "torrentSettings",
    "libraryPreferences"
  ];
  for (const key of allowed) {
    assert.equal(isEligibleBackupKey(key), true, `expected ${key} to be eligible`);
  }

  const excluded = [
    "",
    null,
    undefined,
    "access_token",
    "refresh_token",
    "is_anonymous_session",
    "traktAuthState",
    "simklAuthState",
    "mdbListAccounts",
    "homeImageCache.v1",
    "homeContinueWatchingDisplaySnapshot",
    "homeContinueWatchingEnrichmentCache",
    "homeContinueWatchingNoNextUpSeeds",
    "addonManifestCacheV2",
    "streamLinkCache",
    "pluginCodeCache",
    "nuvioServerConfigurationV1",
    "nuvio.tvMeasuredTier",
    "nuvio.anythingElse",
    "nuvio_tmdb_negative_v1",
    "memberAccessCache",
    "profileLockStateCache",
    "nuvioSyncBackoffState",
    "webos_last_resume_route",
    "settingsScreenUiState",
    "traktCachedStats:user-123"
  ];
  for (const key of excluded) {
    assert.equal(isEligibleBackupKey(key), false, `expected ${String(key)} to be excluded`);
  }
});

test("write-through batches debounced writes and hydrates missing settings after Tizen localStorage wipe", async () => {
  ThemeStore.set(
    { language: "pl", themeName: "OCEAN", accentColor: "#1e88e5" },
    { silentSync: true }
  );
  PlayerSettingsStore.set({ autoplayNextEpisode: true }, { silentSync: true });
  LocalStore.set("experienceMode", {
    __profileScoped: true,
    version: 1,
    profiles: { 1: { mode: "ESSENTIAL", addonSetupSkipped: true } }
  });

  // LocalStore.get stays 100% synchronous immediately after set.
  assert.equal(ThemeStore.get().language, "pl");
  assert.equal(LocalStore.get("experienceMode").profiles["1"].mode, "ESSENTIAL");
  assert.equal(fakeIdb.getWriteTxCount(), 0, "writes must be debounced rather than immediate");

  // Wait past the 100 ms debounce window; all writes coalesce into one transaction.
  await new Promise((resolve) => setTimeout(resolve, 150));
  await LocalStoreBackup.flush();
  assert.equal(fakeIdb.getWriteTxCount(), 1, "batched writes should use a single IDB transaction");

  // Simulate Samsung Tizen force-close / was_kill wiping localStorage on next cold boot.
  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  assert.equal(LocalStore.get("themeSettings"), null);
  assert.equal(LocalStore.get("experienceMode"), null);
  const revBeforeTheme = LocalStore.revision("themeSettings");
  const revBeforeExp = LocalStore.revision("experienceMode");

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(hydrated.ok, true);
  assert.ok(hydrated.restoredCount >= 3);
  assert.ok(hydrated.restoredKeys.includes("themeSettings"));
  assert.ok(hydrated.restoredKeys.includes("experienceMode"));
  assert.ok(hydrated.restoredKeys.includes("playerSettings"));

  // Restored keys bump LocalStore revisions and are immediately visible synchronously.
  assert.ok(LocalStore.revision("themeSettings") > revBeforeTheme);
  assert.ok(LocalStore.revision("experienceMode") > revBeforeExp);
  assert.equal(ThemeStore.get().language, "pl");
  assert.equal(ThemeStore.get().themeName, "OCEAN");
  assert.equal(PlayerSettingsStore.get().autoplayNextEpisode, true);
  assert.equal(LocalStore.get("experienceMode").profiles["1"].mode, "ESSENTIAL");
});

test("hydrateMissingFromBackup never overwrites existing non-null localStorage keys", async () => {
  LocalStore.set("themeSettings", {
    __profileScoped: true,
    version: 1,
    profiles: { 1: { language: "de" } }
  });
  LocalStore.set("experienceMode", { mode: "ADVANCED" });
  await LocalStoreBackup.flush();

  // Simulate partial loss: experienceMode survived with a newer value, themeSettings was lost.
  globalThis.localStorage = makeMemoryStorage();
  globalThis.localStorage.setItem("experienceMode", JSON.stringify({ mode: "ESSENTIAL" }));
  LocalStoreBackup.resetForTests();

  const revBeforeExp = LocalStore.revision("experienceMode");
  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();

  assert.equal(hydrated.ok, true);
  assert.deepEqual(hydrated.restoredKeys, ["themeSettings"]);
  assert.deepEqual(LocalStore.get("experienceMode"), { mode: "ESSENTIAL" });
  assert.equal(LocalStore.revision("experienceMode"), revBeforeExp);
  assert.equal(LocalStore.get("themeSettings").profiles["1"].language, "de");
});

test("excluded auth and cache keys are never backed up or restored", async () => {
  LocalStore.set("access_token", "secret-jwt");
  LocalStore.set("refresh_token", "secret-refresh");
  LocalStore.set("homeImageCache.v1", { big: "cache" });
  LocalStore.set("homeContinueWatchingDisplaySnapshot", { rows: [1, 2, 3] });
  LocalStore.set("addonManifestCacheV2", { addons: [] });
  LocalStore.set("pluginCodeCache", { code: "legacy" });
  LocalStore.set("nuvioServerConfigurationV1", { isCustom: true });
  LocalStore.set("nuvio.tvMeasuredTier", { tier: "constrained" });
  LocalStore.set("traktCachedStats:me", { movies: 42 });
  LocalStore.set("hasSeenAuthQrOnFirstLaunch", true);

  await LocalStoreBackup.flush();
  await LocalStoreBackup.seedFromLocalStorage();

  const kvStore = fakeIdb._databases.get("nuvio_local_store_backup")?.get("kv");
  assert.ok(kvStore);
  assert.equal(kvStore.has("hasSeenAuthQrOnFirstLaunch"), true);
  assert.equal(kvStore.has("access_token"), false);
  assert.equal(kvStore.has("refresh_token"), false);
  assert.equal(kvStore.has("homeImageCache.v1"), false);
  assert.equal(kvStore.has("homeContinueWatchingDisplaySnapshot"), false);
  assert.equal(kvStore.has("addonManifestCacheV2"), false);
  assert.equal(kvStore.has("pluginCodeCache"), false);
  assert.equal(kvStore.has("nuvioServerConfigurationV1"), false);
  assert.equal(kvStore.has("nuvio.tvMeasuredTier"), false);
  assert.equal(kvStore.has("traktCachedStats:me"), false);

  // Even if an excluded record were somehow injected into IndexedDB, hydration must ignore it.
  kvStore.set("access_token", {
    key: "access_token",
    rawValue: JSON.stringify("injected-token"),
    updatedAt: Date.now()
  });
  kvStore.set("nuvio.tvMeasuredTier", {
    key: "nuvio.tvMeasuredTier",
    rawValue: JSON.stringify({ tier: "constrained" }),
    updatedAt: Date.now()
  });

  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.deepEqual(hydrated.restoredKeys, ["hasSeenAuthQrOnFirstLaunch"]);
  assert.equal(globalThis.localStorage.getItem("access_token"), null);
  assert.equal(globalThis.localStorage.getItem("nuvio.tvMeasuredTier"), null);
  assert.equal(LocalStore.get("hasSeenAuthQrOnFirstLaunch"), true);
});

test("oversized values are not mirrored, do not replace a previous backup, and never hydrate", async () => {
  const largeValue = { items: "x".repeat(70 * 1024) };
  LocalStore.set("watchProgressItems", largeValue);
  await LocalStoreBackup.flush();
  let kvStore = fakeIdb._databases.get("nuvio_local_store_backup")?.get("kv");
  assert.equal(kvStore?.has("watchProgressItems"), false);

  LocalStore.set("watchProgressItems", { items: [] });
  await LocalStoreBackup.flush();
  kvStore = fakeIdb._databases.get("nuvio_local_store_backup")?.get("kv");
  assert.equal(kvStore.has("watchProgressItems"), true);

  LocalStore.set("watchProgressItems", largeValue);
  await LocalStoreBackup.flush();
  assert.equal(
    kvStore.has("watchProgressItems"),
    false,
    "growing past the cap must drop the old backup"
  );

  // An oversized record already in IndexedDB must never overwrite missing storage.
  kvStore.set("watchProgressItems", {
    key: "watchProgressItems",
    rawValue: JSON.stringify(largeValue),
    updatedAt: Date.now()
  });
  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.deepEqual(hydrated.restoredKeys, []);
  assert.equal(globalThis.localStorage.getItem("watchProgressItems"), null);
});

test("seedFromLocalStorage backs up pre-existing eligible keys once and skips unchanged steady-state boot", async () => {
  globalThis.localStorage.setItem("hasSeenAuthQrOnFirstLaunch", "true");
  globalThis.localStorage.setItem("activeProfileId", JSON.stringify("2"));
  globalThis.localStorage.setItem("access_token", "do-not-backup");
  globalThis.localStorage.setItem("streamLinkCache", JSON.stringify({ cached: true }));

  const firstSeed = await LocalStoreBackup.seedFromLocalStorage();
  assert.equal(firstSeed.ok, true);
  assert.equal(firstSeed.seededCount, 2);
  const writesAfterFirstSeed = fakeIdb.getWriteTxCount();
  assert.equal(writesAfterFirstSeed, 1);

  // Simulate normal restart where localStorage is intact: hydrate + seed should do zero IDB writes.
  LocalStoreBackup.resetForTests();
  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.restoredCount, 0);

  const secondSeed = await LocalStoreBackup.seedFromLocalStorage();
  assert.equal(secondSeed.ok, true);
  assert.equal(secondSeed.seededCount, 0);
  assert.equal(fakeIdb.getWriteTxCount(), writesAfterFirstSeed);
});

test("intact local data skips the IndexedDB hydration open on steady-state cold starts", async () => {
  globalThis.localStorage.setItem("hasSeenAuthQrOnFirstLaunch", "true");
  globalThis.localStorage.setItem("activeProfileId", JSON.stringify("2"));
  await LocalStoreBackup.seedFromLocalStorage();
  assert.equal(fakeIdb.getWriteTxCount(), 1);

  // Simulate a normal cold start: local data and the backup index survive.
  LocalStoreBackup.resetForTests();
  const opensBeforeSteadyBoot = fakeIdb.getOpenCount();
  const steadyHydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(steadyHydrated.ok, true);
  assert.equal(steadyHydrated.restoredCount, 0);
  assert.equal(
    fakeIdb.getOpenCount(),
    opensBeforeSteadyBoot,
    "intact local data must not open IndexedDB before routing"
  );
  const steadySeed = await LocalStoreBackup.seedFromLocalStorage();
  assert.equal(steadySeed.seededCount, 0);
  assert.equal(fakeIdb.getWriteTxCount(), 1);

  // Losing a key breaks the intact check and hydrates it from IndexedDB.
  globalThis.localStorage.removeItem("activeProfileId");
  LocalStoreBackup.resetForTests();
  const opensBeforeRecovery = fakeIdb.getOpenCount();
  const recovered = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(recovered.ok, true);
  assert.ok(fakeIdb.getOpenCount() > opensBeforeRecovery);
  assert.deepEqual(recovered.restoredKeys, ["activeProfileId"]);
  assert.equal(LocalStore.get("activeProfileId"), "2");

  // A stale/changed local value is not overwritten and triggers recovery too.
  globalThis.localStorage.setItem("activeProfileId", JSON.stringify("9"));
  LocalStoreBackup.resetForTests();
  const opensBeforeMismatch = fakeIdb.getOpenCount();
  const mismatched = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(mismatched.ok, true);
  assert.deepEqual(mismatched.restoredKeys, []);
  assert.ok(fakeIdb.getOpenCount() > opensBeforeMismatch);
  assert.equal(LocalStore.get("activeProfileId"), "9");
});

test("a backup write reads only the changed values again and keeps the index valid", async () => {
  LocalStore.set("themeSettings", { language: "pl", note: "x".repeat(5000) });
  LocalStore.set("activeProfileId", "2");
  await LocalStoreBackup.flush();

  const charCodeAt = String.prototype.charCodeAt;
  let reads = 0;
  String.prototype.charCodeAt = function countedCharCodeAt(index) {
    reads += 1;
    return charCodeAt.call(this, index);
  };
  try {
    LocalStore.set("activeProfileId", "3");
    await LocalStoreBackup.flush();
  } finally {
    String.prototype.charCodeAt = charCodeAt;
  }
  assert.ok(reads > 0 && reads < 1000, `${reads} characters read`);

  // The next start trusts the index only when every fingerprint matches.
  LocalStoreBackup.resetForTests();
  const opens = fakeIdb.getOpenCount();
  assert.equal((await LocalStoreBackup.hydrateMissingFromBackup()).ok, true);
  assert.equal(fakeIdb.getOpenCount(), opens);
});

test("a failed backup index write is dropped so a later missing key still recovers", async () => {
  const storage = globalThis.localStorage;
  const originalSetItem = storage.setItem;
  storage.setItem("hasSeenAuthQrOnFirstLaunch", "true");
  storage.setItem("themeSettings", JSON.stringify({ language: "it" }));
  await LocalStoreBackup.seedFromLocalStorage();
  const indexKey = "nuvio.localStoreBackupKeys.v1";
  assert.ok(storage.getItem(indexKey));

  storage.setItem = (key, value) => {
    if (key === indexKey) {
      throw new Error("quota exceeded");
    }
    return originalSetItem(key, value);
  };
  LocalStore.set("experienceMode", { mode: "ADVANCED" });
  await LocalStoreBackup.flush();
  storage.setItem = originalSetItem;
  assert.equal(storage.getItem(indexKey), null);

  storage.removeItem("experienceMode");
  LocalStoreBackup.resetForTests();
  const opensBeforeRecovery = fakeIdb.getOpenCount();
  const recovered = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(recovered.ok, true);
  assert.ok(fakeIdb.getOpenCount() > opensBeforeRecovery);
  assert.deepEqual(recovered.restoredKeys, ["experienceMode"]);
  assert.deepEqual(LocalStore.get("experienceMode"), { mode: "ADVANCED" });
});

test("lifecycle events (pagehide, visibilitychange hidden, nuvio:beforeExitApp) flush pending writes immediately", async () => {
  LocalStore.set("hasSeenAuthQrOnFirstLaunch", true);
  assert.equal(fakeIdb.getWriteTxCount(), 0);
  globalThis.window.dispatchEvent("pagehide");
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(fakeIdb.getWriteTxCount(), 1);

  LocalStore.set("activeProfileId", "3");
  globalThis.document.visibilityState = "hidden";
  globalThis.document.dispatchEvent("visibilitychange");
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(fakeIdb.getWriteTxCount(), 2);

  LocalStore.set("rememberLastProfile", true);
  globalThis.document.dispatchEvent("nuvio:beforeExitApp");
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(fakeIdb.getWriteTxCount(), 3);

  const kvStore = fakeIdb._databases.get("nuvio_local_store_backup")?.get("kv");
  assert.equal(kvStore.has("hasSeenAuthQrOnFirstLaunch"), true);
  assert.equal(kvStore.has("activeProfileId"), true);
  assert.equal(kvStore.has("rememberLastProfile"), true);
});

test("LocalStore.remove cancels pending writes and deletes from IndexedDB so sign-out never resurrects cleared keys", async () => {
  // 1. Persisted key + pending (unflushed) key.
  LocalStore.set("profiles", [{ id: "1", name: "Alice" }]);
  LocalStore.set("installedAddonUrls", ["https://addon.example/manifest.json"]);
  LocalStore.set("torrentSettings", {
    __profileScoped: true,
    version: 1,
    profiles: { 1: { maxConnections: 40 } }
  });
  await LocalStoreBackup.flush();

  // Queue another account key that has not flushed yet.
  LocalStore.set("activeProfileId", "1");

  // Sign-out clears account keys via LocalStore.remove(), preserving torrentSettings.
  clearAccountLocalData();
  await LocalStoreBackup.flush();

  // Simulate next cold boot with empty localStorage.
  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(hydrated.ok, true);
  assert.equal(LocalStore.get("profiles"), null);
  assert.equal(LocalStore.get("installedAddonUrls"), null);
  assert.equal(LocalStore.get("activeProfileId"), null);
  assert.equal(LocalStore.get("torrentSettings")?.profiles?.["1"]?.maxConnections, 40);
});

test("LocalStore.clear cancels pending writes and empties IndexedDB backup", async () => {
  LocalStore.set("themeSettings", { language: "fr" });
  await LocalStoreBackup.flush();
  LocalStore.set("experienceMode", { mode: "ADVANCED" });

  LocalStore.clear();
  await LocalStoreBackup.flush();

  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.restoredCount, 0);
  assert.equal(LocalStore.get("themeSettings"), null);
  assert.equal(LocalStore.get("experienceMode"), null);
});

test("LocalStore.remove followed by LocalStore.set in the same tick preserves the new value", async () => {
  LocalStore.set("experienceMode", { mode: "ADVANCED" });
  await LocalStoreBackup.flush();

  LocalStore.remove("experienceMode");
  LocalStore.set("experienceMode", { mode: "ESSENTIAL" });
  await LocalStoreBackup.flush();

  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(hydrated.ok, true);
  assert.deepEqual(LocalStore.get("experienceMode"), { mode: "ESSENTIAL" });
});

test("hydrateMissingFromBackup falls back to openCursor when objectStore.getAll is unavailable", async () => {
  fakeIdb = makeFakeIndexedDb({ supportGetAll: false });
  globalThis.indexedDB = fakeIdb;
  LocalStoreBackup.resetForTests();

  LocalStore.set("experienceMode", { mode: "ESSENTIAL" });
  await LocalStoreBackup.flush();

  globalThis.localStorage = makeMemoryStorage();
  LocalStoreBackup.resetForTests();

  const hydrated = await LocalStoreBackup.hydrateMissingFromBackup();
  assert.equal(hydrated.ok, true);
  assert.deepEqual(hydrated.restoredKeys, ["experienceMode"]);
  assert.deepEqual(LocalStore.get("experienceMode"), { mode: "ESSENTIAL" });
});

test("missing, failing, or hanging IndexedDB degrades gracefully within timeout without breaking LocalStore", async () => {
  // 1. indexedDB unavailable.
  globalThis.indexedDB = undefined;
  LocalStoreBackup.resetForTests();
  LocalStore.set("experienceMode", { mode: "ADVANCED" });
  assert.deepEqual(LocalStore.get("experienceMode"), { mode: "ADVANCED" });
  assert.deepEqual(await LocalStoreBackup.hydrateMissingFromBackup(), {
    ok: false,
    restoredCount: 0,
    restoredKeys: []
  });
  assert.deepEqual(await LocalStoreBackup.seedFromLocalStorage(), { ok: false, seededCount: 0 });

  // 2. indexedDB.open throws synchronously.
  globalThis.indexedDB = {
    open() {
      throw new Error("IDB disabled");
    }
  };
  LocalStoreBackup.resetForTests();
  LocalStore.set("themeSettings", { language: "es" });
  assert.deepEqual(LocalStore.get("themeSettings"), { language: "es" });
  assert.equal((await LocalStoreBackup.hydrateMissingFromBackup()).ok, false);

  // 3. indexedDB.open fires onblocked / onerror.
  globalThis.indexedDB = makeFakeIndexedDb({ blockedOpen: true });
  LocalStoreBackup.resetForTests();
  assert.equal((await LocalStoreBackup.hydrateMissingFromBackup()).ok, false);

  globalThis.indexedDB = makeFakeIndexedDb({ errorOpen: true });
  LocalStoreBackup.resetForTests();
  assert.equal((await LocalStoreBackup.hydrateMissingFromBackup()).ok, false);

  // 4. indexedDB.open hangs forever -> resolves cleanly within timeoutMs.
  globalThis.indexedDB = makeFakeIndexedDb({ hangOpen: true });
  LocalStoreBackup.resetForTests();
  const openStart = Date.now();
  const openTimeoutResult = await LocalStoreBackup.hydrateMissingFromBackup({ timeoutMs: 40 });
  assert.equal(openTimeoutResult.ok, false);
  assert.ok(Date.now() - openStart < 500, "hung open must respect bounded timeout");

  // 5. read transaction hangs forever -> resolves cleanly within timeoutMs.
  globalThis.indexedDB = makeFakeIndexedDb({ hangRead: true });
  LocalStoreBackup.resetForTests();
  const readStart = Date.now();
  const readTimeoutResult = await LocalStoreBackup.hydrateMissingFromBackup({ timeoutMs: 40 });
  assert.equal(readTimeoutResult.ok, false);
  assert.ok(Date.now() - readStart < 500, "hung read must respect bounded timeout");
});
