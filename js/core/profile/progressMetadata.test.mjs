import test from "node:test";
import assert from "node:assert/strict";
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k)
};
const { mergeProgressItems, WatchProgressSyncService } =
  await import("./watchProgressSyncService.js");
const { WatchProgressStore } = await import("../../data/local/watchProgressStore.js");
const { isWatchProgressCompleted } = await import("../../domain/model/watchProgress.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { AuthManager } = await import("../auth/authManager.js");
const { AuthState } = await import("../auth/authState.js");
const { TraktSettingsStore } = await import("../../data/local/traktSettingsStore.js");
const row = {
  contentId: "tt442",
  contentType: "series",
  season: 2,
  episode: 3,
  videoId: "tt442:2:3",
  positionMs: 85000,
  durationMs: 100000,
  updatedAt: 1700000000000
};
test("local and remote aliases preserve the threshold only for the same cut", () => {
  WatchProgressStore.upsert(
    {
      ...row,
      completion_threshold_override: 0.8,
      trakt_episode_id: 42,
      addon_base_url: "https://addon.test"
    },
    "1"
  );
  const local = WatchProgressStore.listForProfile("1")[0];
  const merge = (extra) =>
    mergeProgressItems([local], [{ ...row, updatedAt: row.updatedAt + 1000, ...extra }])[0];
  assert.ok(isWatchProgressCompleted(merge({})));
  assert.equal(merge({}).traktEpisodeId, 42);
  assert.equal(merge({}).addonBaseUrl, "https://addon.test");
  assert.equal(merge({ durationMs: 120000 }).completionThresholdOverride, undefined);
  assert.equal(merge({ completionThresholdOverride: 0.94 }).completionThresholdOverride, 0.94);
  WatchProgressStore.upsertMany([row], "1");
  assert.equal(WatchProgressStore.listForProfile("1")[0].traktEpisodeId, 42);
});

test("Nuvio pulls preserve checkpoints saved during the request and do not upload private metadata", async (t) => {
  AuthManager.setState(AuthState.AUTHENTICATED);
  TraktSettingsStore.set({ watchProgressSource: "nuvio_sync" }, { silentSync: true });
  const calls = [];
  t.mock.method(SupabaseApi, "rpc", async (name, body) => {
    calls.push([name, body]);
    if (name === "sync_pull_watch_progress") {
      WatchProgressStore.upsert(
        { ...row, positionMs: 87000, updatedAt: row.updatedAt + 3000 },
        "1"
      );
      return [
        { ...row, updated_at: row.updatedAt + 1000 },
        {
          content_id: "tt999",
          content_type: "movie",
          position_ms: 85000,
          duration_ms: 100000,
          last_watched: row.updatedAt,
          completion_threshold_override: 0.8,
          addon_base_url: "https://private.test"
        }
      ];
    }
    return true;
  });
  const result = await WatchProgressSyncService.pull(1);
  assert.equal(result.find((i) => i.contentId === "tt442").positionMs, 87000);
  assert.equal(result.find((i) => i.contentId === "tt999").completionThresholdOverride, 0.8);
  assert.equal(WatchProgressSyncService.getLastPullHadUnsynced(), true);
  await WatchProgressSyncService.push(1);
  assert.ok(calls.some(([name]) => name === "sync_push_watch_progress"));
  assert.doesNotMatch(JSON.stringify(calls), /private\.test|addon\.test/);
});
