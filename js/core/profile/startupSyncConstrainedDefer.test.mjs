import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModuleSyntax = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const source = stripModuleSyntax(
  await readFile(
    new URL("./startupSyncServiceMethods-02-request-sync-now.js", import.meta.url),
    "utf8"
  )
);
const source01 = stripModuleSyntax(
  await readFile(
    new URL("./startupSyncServiceMethods-01-is-current-run.js", import.meta.url),
    "utf8"
  )
);

function build({ constrained = true } = {}) {
  const calls = [];
  const timers = [];
  const notified = [];
  const clearedTimers = [];
  const track =
    (name, result = false) =>
    async () => {
      calls.push(name);
      return result;
    };
  const internals = {
    AuthManager: { isAuthenticated: true },
    ProfileManager: {
      getActiveProfileId: () => 1,
      getProfiles: async () => [{ id: 1 }]
    },
    ProfileSyncService: {
      pull: track("profiles"),
      getLastPullStatus: () => "ok"
    },
    addonRepository: { getInstalledAddonUrls: () => ["a"] },
    LibrarySyncService: {
      pull: track("addons", true),
      getLastPullStatus: () => ({ state: "ok" })
    },
    WatchProgressSyncService: {
      resetLastPullChangedHomeInputs() {},
      pull: track("watch progress"),
      getLastPullChangedHomeInputs: () => true,
      getLastPullHadUnsynced: () => false,
      push: track("watch progress push", true)
    },
    SavedLibrarySyncService: { pull: track("saved library") },
    WatchedItemsSyncService: {
      resetLastPullChangedHomeInputs() {},
      pull: track("watched items"),
      getLastPullChangedHomeInputs: () => true,
      getLastPullHadUnsynced: () => false
    },
    PluginSyncService: { pull: track("plugins") },
    ProfileSettingsSyncService: {
      pull: track("profile settings"),
      getHomeInputSignature: () => "same",
      push: track("profile settings push")
    },
    ProviderCredentialSyncService: { syncFromRemote: track("provider credentials") },
    MediaServerSyncService: { syncFromRemote: track("media servers") },
    SimklSyncService: { refresh: track("Simkl refresh") },
    CollectionSyncService: { pull: track("collections") },
    HomeCatalogSettingsSyncService: {
      pull: track("home catalog settings"),
      getLastPullFailed: () => false
    },
    ThemeManager: { apply() {} },
    MemberAccessRepository: { getAccess: async () => null, getCurrentAccess: () => null },
    I18n: { init: async () => {}, apply() {} },
    MdbListTracking: { refresh: track("MDBList refresh") },
    hasProfileSettingsCloudSyncPending: () => false,
    isSyncBackoffActive: () => false,
    resetSyncBackoff() {},
    MAX_PULL_ATTEMPTS: 3,
    FORCE_RESYNC_MIN_INTERVAL_MS: 30000,
    sleep: async () => {},
    normalizeProfileId: (id) => id,
    currentSyncKey: () => "user:1",
    canUsePersistedWarmSync: () => false,
    runSurface: (label, task) =>
      Promise.resolve()
        .then(task)
        .then((value) => ({ ok: true, value }))
        .catch((error) => ({ ok: false, error })),
    notifySyncPullCompleted: (event) => notified.push(event),
    FOREGROUND_ACTIVITY_PULL_DELAY_MS: 2500,
    FOREGROUND_PANEL_PULL_MIN_INTERVAL_MS: 15 * 60 * 1000
  };
  const context = vm.createContext({
    internals,
    console,
    MdbListTracking: internals.MdbListTracking,
    getTvRuntimePerformanceProfile: () => ({ isPerformanceConstrained: constrained }),
    document: { body: { classList: { contains: () => false } } },
    setTimeout: (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return timers.length;
    },
    clearTimeout: (id) => clearedTimers.push(id)
  });
  vm.runInContext(
    `${source}\nthis.methods = createStartupSyncServiceMethods02();\n${source01}\nthis.methods01 = createStartupSyncServiceMethods01();`,
    context
  );
  const service = Object.assign(Object.create(context.methods), {
    started: true,
    profileScopedSyncEnabled: true,
    runGeneration: 1,
    deferredSyncTimer: null,
    deferredSyncPromise: null,
    isCurrentRun: () => true,
    isCurrentProfile: () => true
  });
  return { service, methods01: context.methods01, calls, timers, notified, clearedTimers };
}

test("constrained startup sync defers provider credentials, saved library and plugins until after foreground surfaces", async () => {
  const { service, calls, timers, notified } = build({ constrained: true });
  const pulled = await service.syncPull({ generation: 1, profileId: 1, key: "user:1" });
  assert.equal(pulled, true);
  assert.deepEqual(
    calls,
    [
      "profiles",
      "profile settings",
      "media servers",
      "MDBList refresh",
      "Simkl refresh",
      "collections",
      "home catalog settings",
      "addons",
      "watched items",
      "watch progress"
    ],
    "Home- and playback-critical surfaces still complete before syncPull resolves"
  );
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 2000, "secondary surfaces wait for the startup burst to settle");
  const timer = timers.shift();

  timer.fn();
  await service.deferredSyncPromise;
  assert.deepEqual(
    calls.slice(-3),
    ["provider credentials", "saved library", "plugins"],
    "deferred surfaces run sequentially after the delay"
  );
  assert.equal(notified.length, 1);
  assert.equal(notified[0].source, "deferred-startup");
  assert.equal(notified[0].changedHomeInputs, false);
});

test("non-constrained startup sync keeps every surface in the foreground pull", async () => {
  const { service, calls, timers } = build({ constrained: false });
  assert.equal(await service.syncPull({ generation: 1, profileId: 1, key: "user:1" }), true);
  assert.equal(timers.length, 0, "no deferred timer off the constrained profile");
  for (const label of ["provider credentials", "saved library", "plugins"]) {
    assert.ok(calls.includes(label), `${label} must still run inline`);
  }
  assert.ok(
    calls.indexOf("provider credentials") < calls.indexOf("collections"),
    "provider credentials keeps its original foreground position"
  );
});

test("a stale deferred timer does not pull after the session or profile changed", async () => {
  const { service, calls, timers } = build({ constrained: true });
  await service.syncPull({ generation: 1, profileId: 1, key: "user:1" });
  const timer = timers.shift();
  service.isCurrentRun = () => false;
  timer.fn();
  await Promise.resolve();
  assert.equal(service.deferredSyncPromise, null);
  assert.equal(calls.includes("plugins"), false);
  assert.equal(calls.includes("provider credentials"), false);
});

test("service stop clears the deferred timer and waits for an in-flight deferred pull", async () => {
  const { methods01, clearedTimers } = build({ constrained: true });
  let releaseDeferred;
  const deferred = new Promise((resolve) => {
    releaseDeferred = resolve;
  });
  const service = Object.assign(Object.create(methods01), {
    started: true,
    profileScopedSyncEnabled: true,
    runGeneration: 1,
    deferredSyncTimer: 42,
    deferredSyncPromise: deferred
  });
  let settled = false;
  const stopped = service.stop({ waitForInFlight: true }).then(() => {
    settled = true;
    return true;
  });
  assert.deepEqual(clearedTimers, [42]);
  await Promise.resolve();
  assert.equal(settled, false, "stop waits for the deferred pull to drain");
  releaseDeferred();
  assert.equal(await stopped, true);
  assert.equal(service.deferredSyncTimer, null);
  assert.equal(service.deferredSyncPromise, null);
});
