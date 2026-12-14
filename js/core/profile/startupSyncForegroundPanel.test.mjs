import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (
  await readFile(
    new URL("./startupSyncServiceMethods-02-request-sync-now.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

function build({ addonState = "ok", homeApplied = false, addonUrls = [["a"], ["a"]] } = {}) {
  const timers = [];
  const notified = [];
  let addonCall = 0;
  const internals = {
    AuthManager: { isAuthenticated: true },
    ProfileManager: { getActiveProfileId: () => 1 },
    addonRepository: {
      getInstalledAddonUrls: () => addonUrls[Math.min(addonCall++, addonUrls.length - 1)]
    },
    LibrarySyncService: {
      pull: async () => true,
      getLastPullStatus: () => ({ state: addonState })
    },
    ProfileSettingsSyncService: { pull: async () => false, getHomeInputSignature: () => "same" },
    HomeCatalogSettingsSyncService: {
      pull: async () => homeApplied,
      getLastPullFailed: () => false
    },
    runSurface: (label, task) =>
      Promise.resolve()
        .then(task)
        .then((value) => ({ ok: true, value })),
    notifySyncPullCompleted: (event) => notified.push(event),
    normalizeProfileId: (id) => id,
    currentSyncKey: () => "user:1",
    FOREGROUND_ACTIVITY_PULL_DELAY_MS: 2500,
    FOREGROUND_PANEL_PULL_MIN_INTERVAL_MS: 15 * 60 * 1000
  };
  const context = vm.createContext({
    internals,
    console,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout() {}
  });
  vm.runInContext(`${source}\nthis.methods = createStartupSyncServiceMethods02();`, context);
  const service = Object.assign(Object.create(context.methods), {
    started: true,
    profileScopedSyncEnabled: true,
    runGeneration: 1,
    isCurrentRun: () => true,
    isCurrentProfile: () => true
  });
  const fire = async () => {
    const timer = timers.shift();
    timer.fn();
    await service.foregroundPanelPullPromise;
  };
  return { service, timers, notified, fire };
}

test("the panel is pulled after the foreground delay and throttled for 15 minutes after success", async () => {
  const { service, timers, notified, fire } = build();
  assert.equal(service.requestForegroundPanelSync(), true);
  assert.equal(timers[0].ms, 2500);
  await fire();
  assert.equal(notified.length, 0, "no change, no catalog nudge");
  assert.equal(service.requestForegroundPanelSync(), false);
});

test("a failed pull is retried on the next return and a change asks Home to rebuild", async () => {
  const failed = build({ addonState: "error" });
  failed.service.requestForegroundPanelSync();
  await failed.fire();
  assert.equal(failed.service.requestForegroundPanelSync(), true);

  const changed = build({ addonUrls: [["a"], ["a", "b"]] });
  changed.service.requestForegroundPanelSync();
  await changed.fire();
  assert.equal(changed.notified[0]?.changedHomeInputs, true);
});
