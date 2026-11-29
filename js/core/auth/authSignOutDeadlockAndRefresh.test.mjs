import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const originalLocalStorage = globalThis.localStorage;
const originalSessionStorage = globalThis.sessionStorage;
const originalFetch = globalThis.fetch;
const originalAbortController = globalThis.AbortController;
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

function createJwt(expOffsetSeconds = 3600, sub = "user-123") {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expOffsetSeconds;
  const payload = Buffer.from(JSON.stringify({ sub, exp })).toString("base64url");
  return `${header}.${payload}.signature`;
}

function makeResponse(status, body = {}, headers = {}) {
  const headerMap = new Map(
    Object.entries(headers).map(([k, v]) => [String(k).toLowerCase(), String(v)])
  );
  const textBody = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headerMap.get(String(name || "").toLowerCase()) ?? null
    },
    text: async () => textBody,
    json: async () => (typeof body === "string" ? JSON.parse(body) : body)
  };
}

function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label} (${ms}ms)`)), ms);
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

globalThis.__NUVIO_ENV__ = {
  NUVIO_SUPABASE_URL: "https://primary.supabase.co",
  NUVIO_SUPABASE_FALLBACK_URL: "https://primary.supabase.co",
  NUVIO_SUPABASE_ANON_KEY: "anon-key"
};
globalThis.localStorage = makeMemoryStorage();
globalThis.sessionStorage = makeMemoryStorage();

const { AuthManager } = await import("./authManager.js");
const { AuthState } = await import("./authState.js");
const { SessionStore } = await import("../storage/sessionStore.js");
const { registerSessionTeardownHandler } = await import("./sessionLifecycle.js");
const { httpRequest, resetHttpClientBackendCooldownForTests } =
  await import("../network/httpClient.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { resetSyncBackoff } = await import("../sync/syncBackoffPolicy.js");

function resetAuthManagerState() {
  AuthManager.lastRefreshFailureKind = null;
  AuthManager.refreshPromise = null;
  AuthManager.teardownPromise = null;
  AuthManager.teardownHadAccountSession = false;
  AuthManager.teardownWillClearAccountData = false;
  AuthManager.cachedEffectiveUserId = null;
  AuthManager.cachedEffectiveUserSourceUserId = null;
  AuthManager.sessionGeneration = 0;
  AuthManager.sessionAbortController =
    typeof globalThis.AbortController === "function" ? new globalThis.AbortController() : null;
  AuthManager.state = AuthState.AUTHENTICATED;
}

beforeEach(() => {
  globalThis.AbortController = originalAbortController;
  globalThis.__NUVIO_ENV__ = {
    NUVIO_SUPABASE_URL: "https://primary.supabase.co",
    NUVIO_SUPABASE_FALLBACK_URL: "https://primary.supabase.co",
    NUVIO_SUPABASE_ANON_KEY: "anon-key"
  };
  globalThis.localStorage = makeMemoryStorage();
  globalThis.sessionStorage = makeMemoryStorage();
  resetHttpClientBackendCooldownForTests();
  resetSyncBackoff();
  SessionStore.clear();
  SessionStore.accessToken = createJwt(3600);
  SessionStore.refreshToken = "refresh-token-1";
  SessionStore.isAnonymousSession = false;
  resetAuthManagerState();
});

afterEach(async () => {
  if (AuthManager.teardownPromise) {
    await AuthManager.teardownPromise.catch(() => {});
  }
  globalThis.AbortController = originalAbortController;
  resetAuthManagerState();
  globalThis.fetch = originalFetch;
  globalThis.localStorage = originalLocalStorage;
  globalThis.sessionStorage = originalSessionStorage;
  globalThis.__NUVIO_ENV__ = originalEnv;
});

test("SupabaseApi 401 with invalid_grant completes signOut without self-deadlocking on pending requests or teardown handlers", async () => {
  localStorage.setItem("traktCachedStats:user-a", JSON.stringify({ cachedAt: 1000 }));
  localStorage.setItem("mdbListAccounts", JSON.stringify({ 1: { generation: "old" } }));
  localStorage.setItem("profiles", JSON.stringify([{ id: "1", name: "User" }]));

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(400, {
        error: "invalid_grant",
        error_description: "Invalid Refresh Token: Already Used"
      });
    }
    return makeResponse(401, { message: "JWT expired" });
  };

  let inFlightSync = null;
  const unregister = registerSessionTeardownHandler(({ waitForInFlight = true } = {}) => {
    if (waitForInFlight && inFlightSync) {
      return Promise.allSettled([inFlightSync]).then(() => true);
    }
    return true;
  });

  const observedStates = [];
  const unsubscribe = AuthManager.subscribe((state) => observedStates.push(state));

  try {
    inFlightSync = SupabaseApi.rpc("sync_pull_profiles", {});
    await withTimeout(
      assert.rejects(inFlightSync, (error) => error?.status === 401),
      1000,
      "SupabaseApi.rpc rejection"
    );

    if (AuthManager.teardownPromise) {
      await withTimeout(AuthManager.teardownPromise, 1000, "signOut teardown completion");
    }

    assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
    assert.ok(observedStates.includes(AuthState.SIGNED_OUT));
    assert.equal(SessionStore.accessToken, null);
    assert.equal(SessionStore.refreshToken, null);
    assert.equal(localStorage.getItem("traktCachedStats:user-a"), null);
    assert.equal(localStorage.getItem("mdbListAccounts"), null);
    assert.equal(localStorage.getItem("profiles"), null);
    assert.equal(
      AuthManager.getSessionSignal()?.aborted,
      false,
      "Fresh AbortController must be restored after signOut completes"
    );
  } finally {
    unregister();
    unsubscribe();
  }
});

test("SupabaseApi persistent 401 after refresh succeeds completes signOut without deadlocking", async () => {
  const refreshedJwt = createJwt(7200);
  localStorage.setItem("traktCachedStats:user-a", JSON.stringify({ cachedAt: 1000 }));
  localStorage.setItem("mdbListAccounts", JSON.stringify({ 1: { generation: "old" } }));

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(200, {
        access_token: refreshedJwt,
        refresh_token: "refresh-token-2"
      });
    }
    return makeResponse(401, { message: "session revoked" });
  };

  await withTimeout(
    assert.rejects(SupabaseApi.rpc("sync_pull_library", {}), (error) => error?.status === 401),
    1000,
    "persistent 401 rejection"
  );

  if (AuthManager.teardownPromise) {
    await withTimeout(AuthManager.teardownPromise, 1000, "direct httpClient signOut teardown");
  }

  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
  assert.equal(SessionStore.accessToken, null);
  assert.equal(SessionStore.refreshToken, null);
  assert.equal(localStorage.getItem("traktCachedStats:user-a"), null);
  assert.equal(localStorage.getItem("mdbListAccounts"), null);
  assert.equal(AuthManager.getSessionSignal()?.aborted, false);
});

test("staggered 401 responses reuse an already-rotated access token without redundant forced refresh calls", async () => {
  const initialJwt = createJwt(3600, "u-initial");
  const rotatedJwt = createJwt(7200, "u-rotated");
  SessionStore.accessToken = initialJwt;

  let releaseSecondFirstResponse;
  const secondResponseGate = new Promise((resolve) => {
    releaseSecondFirstResponse = resolve;
  });

  let refreshCalls = 0;
  let resourceCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      refreshCalls += 1;
      return makeResponse(200, {
        access_token: rotatedJwt,
        refresh_token: "refresh-token-2"
      });
    }
    resourceCalls += 1;
    const authHeader = String(init?.headers?.Authorization || "");
    if (u.includes("/rest/v1/second") && authHeader === `Bearer ${initialJwt}`) {
      await secondResponseGate;
      return makeResponse(401, { message: "stale token" });
    }
    if (authHeader === `Bearer ${rotatedJwt}`) {
      return makeResponse(200, { ok: true, url: u });
    }
    return makeResponse(401, { message: "stale token" });
  };

  const firstPromise = httpRequest("https://primary.supabase.co/rest/v1/first", { timeoutMs: 0 });
  const secondPromise = httpRequest("https://primary.supabase.co/rest/v1/second", { timeoutMs: 0 });

  const firstResult = await firstPromise;
  assert.deepEqual(firstResult, { ok: true, url: "https://primary.supabase.co/rest/v1/first" });
  assert.equal(refreshCalls, 1);

  releaseSecondFirstResponse();
  const secondResult = await secondPromise;
  assert.deepEqual(secondResult, { ok: true, url: "https://primary.supabase.co/rest/v1/second" });
  assert.equal(
    refreshCalls,
    1,
    "Second staggered 401 must reuse the already-rotated token instead of rotating again"
  );
  assert.equal(resourceCalls, 4);
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
});

test("in-flight forced refresh preserves prior transient failure status until the new attempt settles", async () => {
  const updatedJwt = createJwt(7200);
  let releaseSecondRefresh;
  const secondRefreshGate = new Promise((resolve) => {
    releaseSecondRefresh = resolve;
  });

  let refreshAttempt = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
      refreshAttempt += 1;
      if (refreshAttempt === 1) {
        return makeResponse(503, { message: "upstream unavailable" });
      }
      await secondRefreshGate;
      return makeResponse(200, {
        access_token: updatedJwt,
        refresh_token: "refresh-token-2"
      });
    }
    return makeResponse(200, {});
  };

  await AuthManager.refreshSessionIfNeeded({ force: true });
  assert.equal(AuthManager.wasLastSessionRefreshTransientFailure(), true);

  const inFlightRefresh = AuthManager.refreshSessionIfNeeded({ force: true });
  assert.equal(
    AuthManager.wasLastSessionRefreshTransientFailure(),
    true,
    "Starting a new refresh must not clear transient failure state before the response arrives"
  );

  releaseSecondRefresh();
  const ok = await inFlightRefresh;
  assert.equal(ok, true);
  assert.equal(AuthManager.wasLastSessionRefreshTransientFailure(), false);
  assert.equal(SessionStore.accessToken, updatedJwt);
});

test("getEffectiveUserId does not retry or sign out on transient refresh failure and does not deadlock on invalid_grant", async () => {
  let ownerCalls = 0;
  let refreshMode = "transient";
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      if (refreshMode === "transient") {
        return makeResponse(503, { message: "service unavailable" });
      }
      return makeResponse(400, {
        error: "invalid_grant",
        error_description: "Invalid Refresh Token: Already Used"
      });
    }
    ownerCalls += 1;
    return makeResponse(401, { message: "JWT rejected" });
  };

  await assert.rejects(AuthManager.getEffectiveUserId());
  assert.equal(
    ownerCalls,
    1,
    "Transient refresh failure must not redundantly retry get_sync_owner"
  );
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.ok(SessionStore.accessToken, "Transient refresh failure must keep session tokens");

  refreshMode = "invalid";
  let pendingOwnerCall = null;
  const unregister = registerSessionTeardownHandler(({ waitForInFlight = true } = {}) => {
    if (waitForInFlight && pendingOwnerCall) {
      return Promise.allSettled([pendingOwnerCall]).then(() => true);
    }
    return true;
  });

  try {
    pendingOwnerCall = AuthManager.getEffectiveUserId();
    await withTimeout(assert.rejects(pendingOwnerCall), 1000, "getEffectiveUserId rejection");
    if (AuthManager.teardownPromise) {
      await withTimeout(AuthManager.teardownPromise, 1000, "getEffectiveUserId signOut teardown");
    }
    assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
    assert.equal(SessionStore.accessToken, null);
  } finally {
    unregister();
  }
});

test("SIGNED_OUT subscribers immediately see a live (non-aborted) session signal so QR login can start without AbortError", async () => {
  globalThis.fetch = async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(400, {
        error: "invalid_grant",
        error_description: "Invalid Refresh Token: Already Used"
      });
    }
    return makeResponse(401, { message: "JWT expired" });
  };

  let signalAbortedAtSignedOut = null;
  const unsubscribe = AuthManager.subscribe((state) => {
    if (state === AuthState.SIGNED_OUT) {
      signalAbortedAtSignedOut = AuthManager.getSessionSignal()?.aborted ?? null;
    }
  });

  try {
    await assert.rejects(
      SupabaseApi.rpc("sync_pull_profiles", {}),
      (error) => error?.status === 401
    );
    if (AuthManager.teardownPromise) {
      await withTimeout(AuthManager.teardownPromise, 1000, "teardown after SIGNED_OUT");
    }
    assert.equal(
      signalAbortedAtSignedOut,
      false,
      "Session AbortController must already be fresh when SIGNED_OUT fires"
    );
  } finally {
    unsubscribe();
  }
});

test("stale 401 from a prior session generation cannot retry with or sign out a newer session", async () => {
  const oldJwt = createJwt(3600, "user-old");
  const newJwt = createJwt(7200, "user-new");
  SessionStore.accessToken = oldJwt;
  SessionStore.refreshToken = "refresh-old";

  let releaseOldResponse;
  const oldResponseGate = new Promise((resolve) => {
    releaseOldResponse = resolve;
  });

  const seenAuthHeaders = [];
  globalThis.fetch = async (url, init = {}) => {
    seenAuthHeaders.push(String(init?.headers?.Authorization || ""));
    if (String(url).includes("/rest/v1/stale-op")) {
      await oldResponseGate;
      return makeResponse(401, { message: "old session expired" });
    }
    return makeResponse(200, { ok: true });
  };

  const staleRequest = httpRequest("https://primary.supabase.co/rest/v1/stale-op", {
    timeoutMs: 0
  });

  // Simulate session change to a brand-new account before the old 401 returns.
  AuthManager.sessionGeneration += 1;
  SessionStore.accessToken = newJwt;
  SessionStore.refreshToken = "refresh-new";
  AuthManager.state = AuthState.AUTHENTICATED;

  releaseOldResponse();
  await assert.rejects(staleRequest, (error) => error?.status === 401);

  assert.deepEqual(
    seenAuthHeaders,
    [`Bearer ${oldJwt}`],
    "Stale 401 must not retry with the new session token"
  );
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, newJwt);
  assert.equal(SessionStore.refreshToken, "refresh-new");
});

test("proactive expired-token refresh failure aborts immediately without sending an unauthenticated fetch", async () => {
  SessionStore.accessToken = createJwt(-120, "user-expired");
  SessionStore.refreshToken = "refresh-expired";

  let resourceFetchCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(400, {
        error: "invalid_grant",
        error_description: "Invalid Refresh Token: Already Used"
      });
    }
    resourceFetchCalls += 1;
    return makeResponse(401, { message: "unauthorized" });
  };

  await assert.rejects(
    httpRequest("https://primary.supabase.co/rest/v1/profiles", { timeoutMs: 0 }),
    (error) => error?.name === "AbortError"
  );
  if (AuthManager.teardownPromise) {
    await withTimeout(AuthManager.teardownPromise, 1000, "proactive refresh signOut teardown");
  }

  assert.equal(
    resourceFetchCalls,
    0,
    "Must not issue a doomed unauthenticated fetch after proactive refresh triggered signOut"
  );
  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
});

test("prepareForServerSwitch queued behind an in-flight signOut still clears and verifies lingering account-local data", async () => {
  localStorage.setItem("profiles", JSON.stringify([{ id: "1", name: "User A" }]));

  let releaseFirstTeardown;
  const gate = new Promise((resolve) => {
    releaseFirstTeardown = resolve;
  });
  let teardownCallCount = 0;
  const unregister = registerSessionTeardownHandler(async () => {
    teardownCallCount += 1;
    if (teardownCallCount === 1) {
      await gate;
    }
    return true;
  });

  // Simulate lingering local data written between first signOut clear and follow-up serverSwitch pass.
  const unsubscribe = AuthManager.subscribe((state) => {
    if (state === AuthState.SIGNED_OUT && teardownCallCount === 1) {
      localStorage.setItem("profiles", JSON.stringify([{ id: "1", name: "Lingering User A" }]));
    }
  });

  try {
    const firstSignOut = AuthManager.signOut();
    const serverSwitch = AuthManager.prepareForServerSwitch();
    releaseFirstTeardown();

    const [firstOk, switchOk] = await withTimeout(
      Promise.all([firstSignOut, serverSwitch]),
      1000,
      "chained signOut and prepareForServerSwitch"
    );
    assert.equal(firstOk, true);
    assert.equal(switchOk, true);
    assert.equal(teardownCallCount, 2);
    assert.equal(localStorage.getItem("profiles"), null);
    assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
    assert.equal(AuthManager.getSessionSignal()?.aborted, false);
  } finally {
    unregister();
    unsubscribe();
  }
});

test("signOut queued behind an anonymous prepareForServerSwitch still clears account-local data", async () => {
  SessionStore.isAnonymousSession = true;
  SessionStore.accessToken = createJwt(3600, "anon-user");
  SessionStore.refreshToken = "anon-refresh";
  AuthManager.state = AuthState.SIGNED_OUT;
  localStorage.setItem("profiles", JSON.stringify([{ id: "1", name: "Stale Local Profile" }]));

  let releaseServerSwitch;
  const gate = new Promise((resolve) => {
    releaseServerSwitch = resolve;
  });
  let handlerCalls = 0;
  const unregister = registerSessionTeardownHandler(async () => {
    handlerCalls += 1;
    if (handlerCalls === 1) {
      await gate;
    }
    return true;
  });

  try {
    const serverSwitchPromise = AuthManager.prepareForServerSwitch();
    const signOutPromise = AuthManager.signOut();
    releaseServerSwitch();

    await withTimeout(
      Promise.all([serverSwitchPromise, signOutPromise]),
      1000,
      "anonymous prepareForServerSwitch followed by signOut"
    );

    assert.equal(
      localStorage.getItem("profiles"),
      null,
      "Queued signOut must not coalesce into an anonymous prepareForServerSwitch that skips account clear"
    );
    assert.equal(handlerCalls, 2);
  } finally {
    unregister();
  }
});

test("signOut and clearAnonymousSession clear in-flight refreshPromise and isolate lastRefreshFailureKind from stale completions", async () => {
  const refreshedNewJwt = createJwt(10800, "user-new-refreshed");

  let releaseOldRefresh;
  const oldRefreshGate = new Promise((resolve) => {
    releaseOldRefresh = resolve;
  });

  let refreshCall = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
      refreshCall += 1;
      if (refreshCall === 1) {
        await oldRefreshGate;
        return makeResponse(503, { message: "old session transient failure" });
      }
      return makeResponse(200, {
        access_token: refreshedNewJwt,
        refresh_token: "refresh-new-2"
      });
    }
    return makeResponse(200, {});
  };

  // Part A: synchronous clearAnonymousSession() must clear refreshPromise & lastRefreshFailureKind.
  SessionStore.isAnonymousSession = true;
  AuthManager.lastRefreshFailureKind = "transient";
  const oldRefresh = AuthManager.refreshSessionIfNeeded({ force: true });
  assert.ok(
    AuthManager.refreshPromise,
    "Expected refreshPromise to be set while refresh is active"
  );
  assert.equal(AuthManager.clearAnonymousSession(), true);
  assert.equal(AuthManager.refreshPromise, null);
  assert.equal(AuthManager.lastRefreshFailureKind, null);

  SessionStore.accessToken = createJwt(7200, "user-new");
  SessionStore.refreshToken = "refresh-new-1";
  SessionStore.isAnonymousSession = false;
  AuthManager.state = AuthState.AUTHENTICATED;

  const newRefreshOk = await AuthManager.refreshSessionIfNeeded({ force: true });
  assert.equal(newRefreshOk, true);
  assert.equal(SessionStore.accessToken, refreshedNewJwt);
  assert.equal(AuthManager.wasLastSessionRefreshTransientFailure(), false);

  releaseOldRefresh();
  assert.equal(await oldRefresh, false);
  assert.equal(
    AuthManager.wasLastSessionRefreshTransientFailure(),
    false,
    "Stale refresh failure from prior session must not pollute current session failure kind"
  );

  // Part B: signOut() immediately clears refreshPromise before async teardown finishes.
  let releaseSignOutRefresh;
  const signOutRefreshGate = new Promise((resolve) => {
    releaseSignOutRefresh = resolve;
  });
  globalThis.fetch = async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
      await signOutRefreshGate;
      return makeResponse(503, { message: "stale signout refresh" });
    }
    return makeResponse(200, {});
  };

  const preSignOutRefresh = AuthManager.refreshSessionIfNeeded({ force: true });
  assert.ok(AuthManager.refreshPromise);
  const signOutPromise = AuthManager.signOut();
  assert.equal(AuthManager.refreshPromise, null);
  releaseSignOutRefresh();
  await withTimeout(
    Promise.all([preSignOutRefresh, signOutPromise]),
    1000,
    "signOut refresh drain"
  );
  assert.equal(AuthManager.wasLastSessionRefreshTransientFailure(), false);
});

test("getEffectiveUserId with missing accessToken and transient 503 refresh preserves session without signing out", async () => {
  SessionStore.accessToken = null;
  SessionStore.refreshToken = "refresh-still-valid";

  globalThis.fetch = async (url) => {
    if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(503, { message: "temporary gateway error" });
    }
    return makeResponse(200, {});
  };

  await assert.rejects(AuthManager.getEffectiveUserId());
  assert.equal(AuthManager.wasLastSessionRefreshTransientFailure(), true);
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.refreshToken, "refresh-still-valid");
  assert.equal(AuthManager.teardownPromise, null);
});

test("getEffectiveUserId does not cache owner id when signOut occurs while reading response JSON", async () => {
  let markJsonEntered;
  const jsonEntered = new Promise((resolve) => {
    markJsonEntered = resolve;
  });
  let releaseJson;
  const jsonGate = new Promise((resolve) => {
    releaseJson = resolve;
  });

  globalThis.fetch = async (url) => {
    if (String(url).includes("/rest/v1/rpc/get_sync_owner")) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify("owner-user-123"),
        json: async () => {
          markJsonEntered();
          await jsonGate;
          return "owner-user-123";
        }
      };
    }
    return makeResponse(200, {});
  };

  const ownerPromise = AuthManager.getEffectiveUserId();
  await jsonEntered;
  await AuthManager.signOut();
  releaseJson();

  await assert.rejects(ownerPromise, /Session changed while resolving sync owner/);
  assert.equal(AuthManager.cachedEffectiveUserId, null);
  assert.equal(AuthManager.cachedEffectiveUserSourceUserId, null);
});

test("getEffectiveUserId staggered 401 reuses already-rotated token and httpRequest double-rotation retry 401 does not sign out", async () => {
  const token1 = createJwt(3600, "user-rot");
  const token2 = createJwt(7200, "user-rot");
  const token3 = createJwt(10800, "user-rot");
  SessionStore.accessToken = token1;

  // Part A: getEffectiveUserId staggered 401s reuse token2 without a 2nd refresh.
  let releaseSecondOwner;
  const secondOwnerGate = new Promise((resolve) => {
    releaseSecondOwner = resolve;
  });
  let refreshCount = 0;
  let firstOwnerSeen = false;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      refreshCount += 1;
      return makeResponse(200, {
        access_token: token2,
        refresh_token: "refresh-rot-2"
      });
    }
    if (u.includes("/rest/v1/rpc/get_sync_owner")) {
      const auth = String(init?.headers?.Authorization || "");
      if (auth === `Bearer ${token1}`) {
        if (!firstOwnerSeen) {
          firstOwnerSeen = true;
          return makeResponse(401, { message: "expired" });
        }
        await secondOwnerGate;
        return makeResponse(401, { message: "stale" });
      }
      if (auth === `Bearer ${token2}`) {
        return makeResponse(200, JSON.stringify("owner-rot"));
      }
    }
    return makeResponse(200, {});
  };

  const owner1 = AuthManager.getEffectiveUserId();
  const owner2 = AuthManager.getEffectiveUserId();
  try {
    assert.equal(await owner1, "owner-rot");
    assert.equal(refreshCount, 1);
  } finally {
    releaseSecondOwner();
  }
  assert.equal(await owner2, "owner-rot");
  assert.equal(
    refreshCount,
    1,
    "Second staggered getEffectiveUserId 401 must reuse token2 instead of refreshing again"
  );

  // Part B: httpRequest retry gets 401 while another request already rotated token2 -> token3; must NOT signOut.
  let releaseRetry401;
  const retry401Gate = new Promise((resolve) => {
    releaseRetry401 = resolve;
  });
  let httpAttempts = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(200, {
        access_token: token2,
        refresh_token: "refresh-rot-2"
      });
    }
    if (u.includes("/rest/v1/double-rotate")) {
      httpAttempts += 1;
      if (httpAttempts === 1) {
        return makeResponse(401, { message: "first 401" });
      }
      // Retry sent with token2; while in flight, another caller rotates to token3.
      assert.equal(String(init?.headers?.Authorization || ""), `Bearer ${token2}`);
      await retry401Gate;
      return makeResponse(401, { message: "token2 superseded by token3" });
    }
    return makeResponse(200, {});
  };

  SessionStore.accessToken = token1;
  const reqPromise = httpRequest("https://primary.supabase.co/rest/v1/double-rotate", {
    timeoutMs: 0
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  SessionStore.accessToken = token3;
  releaseRetry401();

  await assert.rejects(reqPromise, (error) => error?.status === 401);
  assert.equal(
    AuthManager.getAuthState(),
    AuthState.AUTHENTICATED,
    "Retry 401 on a superseded access token must not sign out the active session"
  );
  assert.equal(SessionStore.accessToken, token3);
});

test("legacy runtimes without AbortController complete signOut and clearAnonymousSession cleanly", async () => {
  globalThis.AbortController = undefined;
  AuthManager.sessionAbortController = null;

  await withTimeout(AuthManager.signOut(), 1000, "legacy signOut without AbortController");
  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
  assert.equal(AuthManager.getSessionSignal(), null);

  SessionStore.accessToken = createJwt(3600, "anon-legacy");
  SessionStore.refreshToken = "anon-legacy-refresh";
  SessionStore.isAnonymousSession = true;
  assert.equal(AuthManager.clearAnonymousSession(), true);
  assert.equal(SessionStore.accessToken, null);
  assert.equal(SessionStore.refreshToken, null);
});
