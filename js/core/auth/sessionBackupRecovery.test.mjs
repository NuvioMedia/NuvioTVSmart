import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const originalLocalStorage = globalThis.localStorage;
const originalSessionStorage = globalThis.sessionStorage;
const originalFetch = globalThis.fetch;
const originalIndexedDb = globalThis.indexedDB;
const originalEnv = globalThis.__NUVIO_ENV__;

function makeMemoryStorage() {
  const store = new Map();
  return {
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

function makeFakeIndexedDb() {
  const databases = new Map();
  return {
    _databases: databases,
    open(name) {
      const req = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null
      };
      queueMicrotask(() => {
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
          transaction(storeName) {
            const store = stores.get(storeName) || new Map();
            stores.set(storeName, store);
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                get(key) {
                  const opReq = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    opReq.result = store.get(key);
                    opReq.onsuccess?.();
                    queueMicrotask(() => tx.oncomplete?.());
                  });
                  return opReq;
                },
                put(value) {
                  const opReq = { onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    store.set(value.key, structuredClone(value));
                    opReq.onsuccess?.();
                    queueMicrotask(() => tx.oncomplete?.());
                  });
                  return opReq;
                },
                delete(key) {
                  const opReq = { onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    store.delete(key);
                    opReq.onsuccess?.();
                    queueMicrotask(() => tx.oncomplete?.());
                  });
                  return opReq;
                }
              })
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

function createJwt({ sub = "user-123", iatOffsetSeconds = 0, expOffsetSeconds = 3600 } = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      iat: nowSec + iatOffsetSeconds,
      exp: nowSec + expOffsetSeconds
    })
  ).toString("base64url");
  return `${header}.${payload}.signature`;
}

function makeResponse(status, body = {}) {
  const textBody = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => textBody,
    json: async () => (typeof body === "string" ? JSON.parse(body) : body)
  };
}

globalThis.__NUVIO_ENV__ = {
  NUVIO_SUPABASE_URL: "https://primary.supabase.co",
  NUVIO_SUPABASE_FALLBACK_URL: "https://primary.supabase.co",
  NUVIO_SUPABASE_ANON_KEY: "anon-key"
};
globalThis.localStorage = makeMemoryStorage();
globalThis.sessionStorage = makeMemoryStorage();
globalThis.indexedDB = makeFakeIndexedDb();

const { AuthManager } = await import("./authManager.js");
const { AuthState } = await import("./authState.js");
const { SessionStore } = await import("../storage/sessionStore.js");
const { SessionBackupStore } = await import("../storage/sessionBackupStore.js");
const { ServerConfigurationStore } = await import("../../data/local/serverConfigurationStore.js");

function resetState() {
  SessionStore.clear();
  SessionBackupStore.resetForTests();
  AuthManager.lastRefreshFailureKind = null;
  AuthManager.refreshPromise = null;
  AuthManager.teardownPromise = null;
  AuthManager.teardownHadAccountSession = false;
  AuthManager.teardownWillClearAccountData = false;
  AuthManager.cachedEffectiveUserId = null;
  AuthManager.cachedEffectiveUserSourceUserId = null;
  AuthManager.sessionGeneration = 0;
  AuthManager.serverSwitchGeneration = 0;
  AuthManager.state = AuthState.LOADING;
}

beforeEach(() => {
  globalThis.__NUVIO_ENV__ = {
    NUVIO_SUPABASE_URL: "https://primary.supabase.co",
    NUVIO_SUPABASE_FALLBACK_URL: "https://primary.supabase.co",
    NUVIO_SUPABASE_ANON_KEY: "anon-key"
  };
  globalThis.localStorage = makeMemoryStorage();
  globalThis.sessionStorage = makeMemoryStorage();
  globalThis.indexedDB = makeFakeIndexedDb();
  ServerConfigurationStore.clearCache();
  resetState();
});

afterEach(async () => {
  if (AuthManager.teardownPromise) {
    await AuthManager.teardownPromise.catch(() => {});
  }
  resetState();
  globalThis.fetch = originalFetch;
  globalThis.localStorage = originalLocalStorage;
  globalThis.sessionStorage = originalSessionStorage;
  globalThis.indexedDB = originalIndexedDb;
  globalThis.__NUVIO_ENV__ = originalEnv;
});

test("bootstrap restores authenticated session from IndexedDB backup when localStorage opens empty", async () => {
  const backupJwt = createJwt({ sub: "user-a", iatOffsetSeconds: -10, expOffsetSeconds: 7200 });
  await SessionBackupStore.save({
    accessToken: backupJwt,
    refreshToken: "backup-refresh-1",
    backendUrl: "https://primary.supabase.co"
  });

  // Simulate Tizen force-close opening an empty ephemeral localStorage.
  assert.equal(SessionStore.accessToken, null);
  assert.equal(SessionStore.refreshToken, null);

  await AuthManager.bootstrap();

  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, backupJwt);
  assert.equal(SessionStore.refreshToken, "backup-refresh-1");
  assert.equal(SessionStore.isAnonymousSession, false);
});

test("bootstrap upgrades stale localStorage tokens when IndexedDB holds a strictly newer JWT for the same sub", async () => {
  const staleJwt = createJwt({ sub: "user-a", iatOffsetSeconds: -1200, expOffsetSeconds: 1800 });
  const newerJwt = createJwt({ sub: "user-a", iatOffsetSeconds: -5, expOffsetSeconds: 7200 });

  SessionStore.accessToken = staleJwt;
  SessionStore.refreshToken = "stale-refresh-1";
  await SessionBackupStore.save({
    accessToken: newerJwt,
    refreshToken: "newer-refresh-2",
    backendUrl: "https://primary.supabase.co"
  });

  await AuthManager.bootstrap();

  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, newerJwt);
  assert.equal(SessionStore.refreshToken, "newer-refresh-2");
});

test("bootstrap ignores IndexedDB backup when backendUrl does not match or JWT sub differs", async () => {
  const otherServerJwt = createJwt({ sub: "user-a", expOffsetSeconds: 7200 });
  await SessionBackupStore.save({
    accessToken: otherServerJwt,
    refreshToken: "other-server-refresh",
    backendUrl: "https://other.supabase.co"
  });

  await AuthManager.bootstrap();
  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
  assert.equal(SessionStore.accessToken, null);

  // Now same backendUrl, but localStorage holds user-b while backup holds newer iat for user-a.
  const localUserB = createJwt({ sub: "user-b", iatOffsetSeconds: -1000, expOffsetSeconds: 3600 });
  const backupUserA = createJwt({ sub: "user-a", iatOffsetSeconds: -5, expOffsetSeconds: 7200 });
  SessionStore.accessToken = localUserB;
  SessionStore.refreshToken = "refresh-b";
  await SessionBackupStore.save({
    accessToken: backupUserA,
    refreshToken: "refresh-a",
    backendUrl: "https://primary.supabase.co"
  });

  await AuthManager.bootstrap();
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, localUserB);
  assert.equal(SessionStore.refreshToken, "refresh-b");
});

test("explicit signOut clears IndexedDB session backup so subsequent bootstrap stays SIGNED_OUT", async () => {
  const jwt = createJwt({ sub: "user-a", expOffsetSeconds: 7200 });
  await AuthManager.commitAuthenticatedSession({
    accessToken: jwt,
    refreshToken: "refresh-1"
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(await SessionBackupStore.load());

  await AuthManager.signOut();
  assert.equal(await SessionBackupStore.load(), null);

  await AuthManager.bootstrap();
  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
  assert.equal(SessionStore.accessToken, null);
});

test("signOut clears the IndexedDB backup before teardown listeners finish", async () => {
  const jwt = createJwt({ sub: "user-a", expOffsetSeconds: 7200 });
  await AuthManager.commitAuthenticatedSession({
    accessToken: jwt,
    refreshToken: "refresh-1"
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(await SessionBackupStore.load());

  let releaseListener;
  const listenerGate = new Promise((resolve) => {
    releaseListener = resolve;
  });
  const unregister = AuthManager.registerSessionTeardownListener(() => listenerGate);

  const signOutPromise = AuthManager.signOut();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await SessionBackupStore.load(), null);

  releaseListener(true);
  unregister();
  await signOutPromise;
});

test("in-flight save racing with clear or immediate signOut cannot resurrect cleared backup tokens", async () => {
  const jwt = createJwt({ sub: "user-a", expOffsetSeconds: 7200 });

  const savePromise = SessionBackupStore.save({
    accessToken: jwt,
    refreshToken: "racing-refresh-1",
    backendUrl: "https://primary.supabase.co"
  });
  const clearPromise = SessionBackupStore.clear();
  const [saveResult, clearResult] = await Promise.all([savePromise, clearPromise]);
  assert.equal(saveResult, false);
  assert.equal(clearResult, true);
  assert.equal(await SessionBackupStore.load(), null);

  // Also verify immediate signOut right after commitAuthenticatedSession without waiting.
  await AuthManager.commitAuthenticatedSession({
    accessToken: jwt,
    refreshToken: "racing-refresh-2"
  });
  await AuthManager.signOut();
  assert.equal(await SessionBackupStore.load(), null);
});

test("refreshSessionIfNeeded and commitAuthenticatedSession mirror non-anonymous tokens to IndexedDB", async () => {
  const initialJwt = createJwt({ sub: "user-a", iatOffsetSeconds: -30, expOffsetSeconds: 3600 });
  const rotatedJwt = createJwt({ sub: "user-a", iatOffsetSeconds: 0, expOffsetSeconds: 7200 });

  globalThis.fetch = async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(200, {
        access_token: rotatedJwt,
        refresh_token: "rotated-refresh-2"
      });
    }
    return makeResponse(200, {});
  };

  await AuthManager.commitAuthenticatedSession({
    accessToken: initialJwt,
    refreshToken: "initial-refresh-1"
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  let stored = await SessionBackupStore.load();
  assert.equal(stored?.accessToken, initialJwt);
  assert.equal(stored?.refreshToken, "initial-refresh-1");

  const ok = await AuthManager.refreshSessionIfNeeded({ force: true });
  assert.equal(ok, true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  stored = await SessionBackupStore.load();
  assert.equal(stored?.accessToken, rotatedJwt);
  assert.equal(stored?.refreshToken, "rotated-refresh-2");

  // Anonymous sessions must never be persisted to IndexedDB backup.
  await SessionBackupStore.clear();
  SessionStore.accessToken = createJwt({ sub: "anon-1", expOffsetSeconds: 3600 });
  SessionStore.refreshToken = "anon-refresh";
  SessionStore.isAnonymousSession = true;
  AuthManager._mirrorSessionToBackup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await SessionBackupStore.load(), null);
});

test("missing or failing IndexedDB degrades gracefully without blocking bootstrap", async () => {
  globalThis.indexedDB = undefined;
  SessionBackupStore.resetForTests();

  await AuthManager.bootstrap();
  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);

  globalThis.indexedDB = {
    open() {
      throw new Error("IndexedDB unavailable");
    }
  };
  SessionBackupStore.resetForTests();

  const validJwt = createJwt({ sub: "user-a", expOffsetSeconds: 7200 });
  SessionStore.accessToken = validJwt;
  SessionStore.refreshToken = "refresh-ok";
  await AuthManager.bootstrap();
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, validJwt);
});
