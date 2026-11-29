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
  NUVIO_SUPABASE_ANON_KEY: "anon-key",
  TV_LOGIN_WEB_BASE_URL: "https://login.example.test"
};
globalThis.localStorage = makeMemoryStorage();
globalThis.sessionStorage = makeMemoryStorage();

const { AuthManager } = await import("./authManager.js");
const { AuthState } = await import("./authState.js");
const { QrLoginService } = await import("./qrLoginService.js");
const { SessionStore } = await import("../storage/sessionStore.js");
const { registerSessionTeardownHandler } = await import("./sessionLifecycle.js");
const { httpRequest, resetHttpClientBackendCooldownForTests } =
  await import("../network/httpClient.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { resetSyncBackoff } = await import("../sync/syncBackoffPolicy.js");
const { PluginCodeStore } = await import("../../data/local/pluginCodeStore.js");
const { HomeCatalogSnapshotStore } = await import("../../data/local/homeCatalogSnapshotStore.js");

function resetAuthManagerState() {
  AuthManager.lastRefreshFailureKind = null;
  AuthManager.refreshPromise = null;
  AuthManager.teardownPromise = null;
  AuthManager.teardownHadAccountSession = false;
  AuthManager.teardownWillClearAccountData = false;
  AuthManager.cachedEffectiveUserId = null;
  AuthManager.cachedEffectiveUserSourceUserId = null;
  AuthManager.sessionGeneration = 0;
  AuthManager.serverSwitchGeneration = 0;
  AuthManager.sessionAbortController =
    typeof globalThis.AbortController === "function" ? new globalThis.AbortController() : null;
  AuthManager.state = AuthState.AUTHENTICATED;
}

beforeEach(() => {
  globalThis.AbortController = originalAbortController;
  globalThis.__NUVIO_ENV__ = {
    NUVIO_SUPABASE_URL: "https://primary.supabase.co",
    NUVIO_SUPABASE_FALLBACK_URL: "https://primary.supabase.co",
    NUVIO_SUPABASE_ANON_KEY: "anon-key",
    TV_LOGIN_WEB_BASE_URL: "https://login.example.test"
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

test("signInWithEmail and QrLoginService.exchange bump sessionGeneration so stale 401s cannot retry with or sign out the new session", async () => {
  const oldJwt = createJwt(3600, "user-old");
  const emailJwt = createJwt(7200, "user-email");
  const qrJwt = createJwt(7200, "user-qr");
  SessionStore.accessToken = oldJwt;
  SessionStore.refreshToken = "refresh-old";

  let releaseStaleForEmail;
  const emailStaleGate = new Promise((resolve) => {
    releaseStaleForEmail = resolve;
  });

  let releaseStaleForQr;
  const qrStaleGate = new Promise((resolve) => {
    releaseStaleForQr = resolve;
  });

  const staleAuthHeaders = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/rest/v1/stale-email-op")) {
      staleAuthHeaders.push(String(init?.headers?.Authorization || ""));
      await emailStaleGate;
      return makeResponse(401, { message: "old session expired" });
    }
    if (u.includes("/auth/v1/token?grant_type=password")) {
      return makeResponse(200, {
        access_token: emailJwt,
        refresh_token: "refresh-email"
      });
    }
    if (u.includes("/rest/v1/stale-qr-op")) {
      staleAuthHeaders.push(String(init?.headers?.Authorization || ""));
      await qrStaleGate;
      return makeResponse(401, { message: "previous session expired" });
    }
    if (u.includes("/functions/v1/tv-logins-exchange")) {
      return makeResponse(200, {
        access_token: qrJwt,
        refresh_token: "refresh-qr"
      });
    }
    return makeResponse(200, { ok: true });
  };

  const staleBeforeEmail = httpRequest("https://primary.supabase.co/rest/v1/stale-email-op", {
    timeoutMs: 0
  });
  const genBeforeEmail = AuthManager.sessionGeneration;
  await AuthManager.signInWithEmail("user@example.test", "secret");
  assert.ok(AuthManager.sessionGeneration > genBeforeEmail);

  releaseStaleForEmail();
  await assert.rejects(staleBeforeEmail, (error) => error?.status === 401);
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, emailJwt);

  const staleBeforeQr = httpRequest("https://primary.supabase.co/rest/v1/stale-qr-op", {
    timeoutMs: 0
  });
  const genBeforeQr = AuthManager.sessionGeneration;
  const exchanged = await QrLoginService.exchange("CODE123", "nonce-1");
  assert.ok(exchanged);
  assert.ok(AuthManager.sessionGeneration > genBeforeQr);

  releaseStaleForQr();
  await assert.rejects(staleBeforeQr, (error) => error?.status === 401);
  assert.deepEqual(
    staleAuthHeaders,
    [`Bearer ${oldJwt}`, `Bearer ${emailJwt}`],
    "Stale 401s from prior sessions must not retry with newly committed tokens"
  );
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, qrJwt);
  assert.equal(SessionStore.refreshToken, "refresh-qr");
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

test("signOut and clearAnonymousSession clear in-flight refreshPromise and isolate lastRefreshFailureKind from stale completions", async () => {
  const newSessionJwt = createJwt(7200, "user-new");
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

  // Start a refresh in an anonymous session, then clearAnonymousSession() while it is in flight.
  SessionStore.isAnonymousSession = true;
  const oldRefresh = AuthManager.refreshSessionIfNeeded({ force: true });
  assert.ok(
    AuthManager.refreshPromise,
    "Expected refreshPromise to be set while refresh is active"
  );

  assert.equal(AuthManager.clearAnonymousSession(), true);
  assert.equal(AuthManager.refreshPromise, null);
  assert.equal(AuthManager.lastRefreshFailureKind, null);

  await AuthManager.commitAuthenticatedSession({
    accessToken: newSessionJwt,
    refreshToken: "refresh-new-1"
  });

  const newRefreshOk = await AuthManager.refreshSessionIfNeeded({ force: true });
  assert.equal(newRefreshOk, true);
  assert.equal(SessionStore.accessToken, refreshedNewJwt);
  assert.equal(AuthManager.wasLastSessionRefreshTransientFailure(), false);

  // Release the old session's failed refresh and verify it does not overwrite new session state.
  releaseOldRefresh();
  assert.equal(await oldRefresh, false);
  assert.equal(
    AuthManager.wasLastSessionRefreshTransientFailure(),
    false,
    "Stale refresh failure from prior session must not pollute current session failure kind"
  );

  // Also verify signOut() immediately clears refreshPromise and stale refresh 503 does not set transient flag.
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

test("bootstrap awaits active teardown and does not overwrite a concurrent login with SIGNED_OUT", async () => {
  const newJwt = createJwt(7200, "user-fresh");

  let releaseTeardown;
  const teardownGate = new Promise((resolve) => {
    releaseTeardown = resolve;
  });
  const unregister = registerSessionTeardownHandler(() => teardownGate.then(() => true));

  const observedStates = [];
  const unsubscribe = AuthManager.subscribe((state) => observedStates.push(state));

  try {
    const signOutPromise = AuthManager.signOut();
    const bootstrapPromise = AuthManager.bootstrap();

    // Release teardown, then immediately log in via email while bootstrap resumes.
    globalThis.fetch = async (url) => {
      if (String(url).includes("/auth/v1/token?grant_type=password")) {
        return makeResponse(200, {
          access_token: newJwt,
          refresh_token: "refresh-fresh"
        });
      }
      return makeResponse(200, {});
    };

    const loginPromise = signOutPromise.then(() =>
      AuthManager.signInWithEmail("fresh@example.test", "secret")
    );
    releaseTeardown();

    await Promise.all([signOutPromise, loginPromise, bootstrapPromise]);

    assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
    assert.equal(SessionStore.accessToken, newJwt);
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

test("throwing auth state subscriber does not abort teardown and rapid re-login blocks stale post-SIGNED_OUT store clears", async () => {
  const reLoginJwt = createJwt(7200, "user-relogin");
  let pluginClearCalls = 0;
  let homeSnapshotClearCalls = 0;
  const origPluginClearAll = PluginCodeStore.clearAll;
  const origHomeClearAll = HomeCatalogSnapshotStore.clearAll;
  PluginCodeStore.clearAll = async () => {
    pluginClearCalls += 1;
    return true;
  };
  HomeCatalogSnapshotStore.clearAll = async () => {
    homeSnapshotClearCalls += 1;
    return true;
  };

  let healthyListenerSawSignedOut = false;
  let reLoginPromise = null;
  const unsubThrowing = AuthManager.subscribe((state) => {
    if (state === AuthState.SIGNED_OUT) {
      throw new Error("boom in subscriber");
    }
  });
  const unsubHealthy = AuthManager.subscribe((state) => {
    if (state === AuthState.SIGNED_OUT) {
      healthyListenerSawSignedOut = true;
      // Synchronously bump sessionGeneration via re-login before async post-SIGNED_OUT store clears.
      AuthManager.sessionGeneration += 1;
      SessionStore.accessToken = reLoginJwt;
      SessionStore.refreshToken = "refresh-relogin";
      SessionStore.isAnonymousSession = false;
      AuthManager.state = AuthState.AUTHENTICATED;
      reLoginPromise = Promise.resolve();
    }
  });

  try {
    await withTimeout(AuthManager.signOut(), 1000, "signOut with throwing listener");
    if (reLoginPromise) {
      await reLoginPromise;
    }

    assert.equal(healthyListenerSawSignedOut, true);
    assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
    assert.equal(SessionStore.accessToken, reLoginJwt);
    assert.equal(
      pluginClearCalls,
      0,
      "Stale teardown must not clear PluginCodeStore after a new session generation took over"
    );
    assert.equal(
      homeSnapshotClearCalls,
      0,
      "Stale teardown must not clear HomeCatalogSnapshotStore after a new session generation took over"
    );
  } finally {
    unsubThrowing();
    unsubHealthy();
    PluginCodeStore.clearAll = origPluginClearAll;
    HomeCatalogSnapshotStore.clearAll = origHomeClearAll;
  }
});

test("QrLoginService.start falls back to anonymous auth after expired non-anonymous token refresh triggers signOut", async () => {
  SessionStore.accessToken = createJwt(-120, "expired-user");
  SessionStore.refreshToken = "expired-refresh";
  SessionStore.isAnonymousSession = false;

  const anonJwt = createJwt(3600, "anon-qr-user");
  let signupCalls = 0;
  let startRpcCalls = 0;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
      return makeResponse(400, {
        error: "invalid_grant",
        error_description: "Invalid Refresh Token: Already Used"
      });
    }
    if (u.includes("/auth/v1/signup")) {
      signupCalls += 1;
      return makeResponse(200, {
        access_token: anonJwt,
        refresh_token: "anon-qr-refresh"
      });
    }
    if (u.includes("/rest/v1/rpc/start_device_login_session")) {
      startRpcCalls += 1;
      return makeResponse(200, [
        {
          device_code: "QR-CODE-1",
          user_code: "ABCD-1234",
          verification_uri: "https://login.example.test/tv",
          verification_uri_complete: "https://login.example.test/tv?code=QR-CODE-1",
          expires_at: new Date(Date.now() + 300000).toISOString(),
          poll_interval_seconds: 3
        }
      ]);
    }
    return makeResponse(200, {});
  };

  const started = await withTimeout(QrLoginService.start(), 1500, "QrLoginService.start fallback");
  assert.ok(started, `Expected QR start to succeed, got error: ${QrLoginService.getLastError()}`);
  assert.equal(started.code, "QR-CODE-1");
  assert.equal(started.displayCode, "ABCD-1234");
  assert.equal(signupCalls, 1);
  assert.equal(startRpcCalls, 1);
  assert.equal(SessionStore.isAnonymousSession, true);
  assert.equal(SessionStore.accessToken, anonJwt);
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
  // Yield until retry is waiting at retry401Gate.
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

test("legacy runtimes without AbortController complete signOut, clearAnonymousSession, and commitAuthenticatedSession cleanly", async () => {
  globalThis.AbortController = undefined;
  AuthManager.sessionAbortController = null;

  await withTimeout(AuthManager.signOut(), 1000, "legacy signOut without AbortController");
  assert.equal(AuthManager.getAuthState(), AuthState.SIGNED_OUT);
  assert.equal(AuthManager.getSessionSignal(), null);

  SessionStore.accessToken = createJwt(3600, "anon-legacy");
  SessionStore.refreshToken = "anon-legacy-refresh";
  SessionStore.isAnonymousSession = true;
  assert.equal(AuthManager.clearAnonymousSession(), true);

  const legacyJwt = createJwt(7200, "user-legacy");
  await AuthManager.commitAuthenticatedSession({
    accessToken: legacyJwt,
    refreshToken: "refresh-legacy"
  });
  assert.equal(AuthManager.getAuthState(), AuthState.AUTHENTICATED);
  assert.equal(SessionStore.accessToken, legacyJwt);
});
