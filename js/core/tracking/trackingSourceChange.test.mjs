import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
const { changeTrackingSource, followTrackingSources } = await import("./trackingSourceChange.js");
const { ProfileManager } = await import("../profile/profileManager.js");
const { StartupSyncService } = await import("../profile/startupSyncService.js");
const { TraktSettingsStore } = await import("../../data/local/traktSettingsStore.js");
const { TraktAuthStore } = await import("../../data/local/traktAuthStore.js");
const { TraktAuthService } = await import("../../data/repository/traktAuthService.js");
const { watchProgressRepository: repo } =
  await import("../../data/repository/watchProgressRepository.js");
const { libraryRepository } = await import("../../data/repository/libraryRepository.js");
const { TraktProgressSnapshotStore } =
  await import("../../data/local/traktProgressSnapshotStore.js");
const { TraktEpisodeMappingService } =
  await import("../../data/repository/traktEpisodeMappingService.js");

test("changing providers refreshes only the selected surface and leaves local rows in place", async (t) => {
  const calls = [];
  t.mock.method(StartupSyncService, "requestWatchStateSyncNow", async () => calls.push("progress"));
  t.mock.method(StartupSyncService, "requestLibrarySyncNow", async () => calls.push("library"));
  t.mock.method(StartupSyncService, "requestSyncNow", async () => calls.push("full"));
  t.mock.method(repo, "refreshSelectedProvider", async () =>
    calls.push(TraktSettingsStore.get().watchProgressSource)
  );
  t.mock.method(libraryRepository, "refreshNow", async () =>
    calls.push(TraktSettingsStore.get().librarySourceMode)
  );
  TraktSettingsStore.set(
    { watchProgressSource: "nuvio_sync", librarySourceMode: "local" },
    { silentSync: true }
  );
  await repo.saveProgress(
    { contentId: "tt123", positionMs: 20000, durationMs: 120000 },
    { syncRemote: false }
  );
  for (const provider of ["trakt", "simkl", "mdblist"]) {
    assert.ok(await changeTrackingSource("progress", provider));
    assert.ok(await changeTrackingSource("library", provider));
  }
  await changeTrackingSource("progress", "nuvio_sync");
  await changeTrackingSource("library", "local");
  assert.deepEqual(calls, [
    "trakt",
    "trakt",
    "simkl",
    "simkl",
    "mdblist",
    "mdblist",
    "progress",
    "library"
  ]);
  assert.equal(await changeTrackingSource("progress", "nuvio_sync"), true);
  assert.equal(await changeTrackingSource("library", "local"), true);
  assert.equal(calls.length, 8, "choosing the current source again reads nothing");
  assert.equal((await repo.getAll())[0].positionMs, 20000);
  assert.equal(TraktSettingsStore.get().watchProgressSource, "nuvio_sync");
});

test("a deferred pull cannot overwrite another selection or an A-B-A profile switch", async (t) => {
  let pulls = 0;
  t.mock.method(StartupSyncService, "requestWatchStateSyncNow", async () => pulls++);
  t.mock.method(repo, "refreshSelectedProvider", async () => true);
  TraktSettingsStore.set({ watchProgressSource: "trakt" }, { silentSync: true });
  let release;
  StartupSyncService.watchStateInFlightPromise = new Promise((r) => {
    release = r;
  });
  try {
    const first = changeTrackingSource("progress", "nuvio_sync");
    await changeTrackingSource("progress", "simkl");
    const second = changeTrackingSource("progress", "nuvio_sync");
    await ProfileManager.setActiveProfile("2");
    await ProfileManager.setActiveProfile("1");
    release();
    assert.equal(await first, false);
    assert.equal(await second, false);
    assert.equal(pulls, 0);
  } finally {
    StartupSyncService.watchStateInFlightPromise = null;
  }
});

test("an obsolete Trakt episode remap never publishes a snapshot after A-B-A", async (t) => {
  TraktAuthStore.saveToken({ access_token: "test", refresh_token: "fixture", expires_in: 86400 });
  TraktSettingsStore.set({ watchProgressSource: "trakt" }, { silentSync: true });
  for (const name of [
    "fetchWatchHistory",
    "fetchWatchedShows",
    "fetchDroppedShows",
    "fetchPlaybackState"
  ])
    t.mock.method(TraktAuthService, name, async () => []);
  t.mock.method(TraktAuthService, "fetchLastActivities", async () => ({
    movies: {},
    episodes: {}
  }));
  let saved = 0;
  t.mock.method(TraktProgressSnapshotStore, "save", async () => saved++);
  let release, started;
  const pending = new Promise((r) => {
    release = r;
  });
  const ready = new Promise((r) => {
    started = r;
  });
  t.mock.method(TraktEpisodeMappingService, "remapItemsToAddon", async (items) => {
    started();
    await pending;
    return items;
  });
  const obsolete = repo.refreshSelectedProvider();
  await ready;
  await ProfileManager.setActiveProfile("2");
  await ProfileManager.setActiveProfile("1");
  release();
  await assert.rejects(obsolete, /Obsolete/);
  assert.equal(saved, 0);
  await repo.refreshSelectedProvider();
  assert.equal(saved, 1);
});

test("a watch action during a Trakt refresh returns the newer read", async (t) => {
  for (const name of ["fetchWatchHistory", "fetchWatchedShows", "fetchDroppedShows"])
    t.mock.method(TraktAuthService, name, async () => []);
  t.mock.method(TraktAuthService, "fetchLastActivities", async () => ({
    movies: {},
    episodes: {}
  }));
  t.mock.method(TraktEpisodeMappingService, "remapItemsToAddon", async (items) => items);
  let saved = 0;
  t.mock.method(TraktProgressSnapshotStore, "save", async () => saved++);
  let release,
    started,
    reads = 0;
  const pending = new Promise((r) => {
    release = r;
  });
  const ready = new Promise((r) => {
    started = r;
  });
  t.mock.method(TraktAuthService, "fetchPlaybackState", async () => {
    if (++reads === 1) {
      started();
      await pending;
    }
    return [];
  });
  const older = repo.refreshSelectedProvider();
  await ready;
  const newer = repo.refreshSelectedProvider();
  release();
  assert.equal(await older, await newer);
  assert.equal(reads, 2);
  assert.equal(saved, 1);
});

test("disconnecting a provider loads Nuvio data, connecting it again loads the provider", async (t) => {
  const calls = [];
  t.mock.method(StartupSyncService, "requestWatchStateSyncNow", async () => calls.push("progress"));
  t.mock.method(StartupSyncService, "requestLibrarySyncNow", async () => calls.push("library"));
  t.mock.method(repo, "refreshSelectedProvider", async () => calls.push("trakt progress"));
  t.mock.method(libraryRepository, "refreshNow", async () => calls.push("trakt library"));
  TraktSettingsStore.set(
    { watchProgressSource: "trakt", librarySourceMode: "trakt" },
    { silentSync: true }
  );
  await followTrackingSources(async () => TraktAuthStore.clearAuth());
  assert.equal(TraktSettingsStore.get().watchProgressSource, "nuvio_sync");
  assert.deepEqual(calls.splice(0), ["progress", "library"]);
  await followTrackingSources(async () =>
    TraktAuthStore.saveToken({ access_token: "test", refresh_token: "fixture", expires_in: 86400 })
  );
  assert.deepEqual(calls.splice(0), ["trakt progress", "trakt library"]);
  await followTrackingSources(async () => "pending");
  assert.deepEqual(calls, []);
});

test("disconnecting MDBList loads Nuvio data before the server answers, and remembers its sources", async (t) => {
  const { MdbListAccount } = await import("../../data/repository/mdbListAccount.js");
  const calls = [];
  t.mock.method(StartupSyncService, "requestWatchStateSyncNow", async () => calls.push("progress"));
  t.mock.method(StartupSyncService, "requestLibrarySyncNow", async () => calls.push("library"));
  const account = { generation: "a", tokens: { refreshToken: "fixture" } };
  localStorage.setItem("mdbListAccounts", JSON.stringify({ 1: account }));
  let revoke;
  t.mock.method(
    MdbListAccount,
    "request",
    () => new Promise((resolve) => (revoke = () => resolve({ status: 200 })))
  );
  TraktSettingsStore.set(
    { watchProgressSource: "mdblist", librarySourceMode: "mdblist" },
    { silentSync: true }
  );
  let revoking;
  await followTrackingSources(() => {
    revoking = MdbListAccount.disconnect();
  });
  const settings = TraktSettingsStore.get();
  assert.deepEqual(
    [settings.watchProgressSource, settings.librarySourceMode],
    ["nuvio_sync", "local"]
  );
  assert.equal(settings.rememberedWatchProgressSource, "mdblist");
  assert.deepEqual(calls, ["progress", "library"]);
  revoke();
  assert.equal(await revoking, true);

  TraktSettingsStore.providerConnected("mdblist", "1");
  assert.equal(TraktSettingsStore.get().watchProgressSource, "mdblist");
  assert.equal(TraktSettingsStore.get().librarySourceMode, "mdblist");
});
