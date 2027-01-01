import assert from "node:assert/strict";
import test from "node:test";

globalThis.__NUVIO_ENV__ = {
  NUVIO_SUPABASE_URL: "https://primary.supabase.co",
  NUVIO_SUPABASE_ANON_KEY: "anon-key"
};
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { AuthState } = await import("../auth/authState.js");
const { AuthManager } = await import("../auth/authManager.js");
const { SessionStore } = await import("../storage/sessionStore.js");
const { ProfileManager } = await import("./profileManager.js");
const { TraktAuthStore } = await import("../../data/local/traktAuthStore.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { watchProgressRepository } =
  await import("../../data/repository/watchProgressRepository.js");
const { WatchProgressSyncService } = await import("./watchProgressSyncService.js");

const progress = (contentId, updatedAt, positionMs = 600000) => ({
  contentId,
  contentType: "movie",
  positionMs,
  durationMs: 1200000,
  updatedAt
});

const remoteRow = (item) => ({
  content_id: item.contentId,
  content_type: item.contentType,
  video_id: item.contentId,
  position: item.positionMs,
  duration: item.durationMs,
  updated_at: item.updatedAt,
  progress_key: item.contentId
});

test("watch progress push sends only local changes, so removed remote rows are not recreated", async () => {
  const originalRpc = SupabaseApi.rpc;
  const originalGetAll = watchProgressRepository.getAll;
  const calls = [];
  const a = progress("ttA", 1_700_000_000_000);
  const b = progress("ttB", 1_700_000_001_000);
  const c = progress("ttC", 1_700_000_002_000);
  let localItems = [a, b];
  try {
    AuthManager.setState(AuthState.AUTHENTICATED);
    SessionStore.accessToken = "jwt-test-token";
    await ProfileManager.replaceProfiles([{ id: "1", name: "Profile 1" }]);
    await ProfileManager.setActiveProfile("1");
    TraktAuthStore.clearAuth("1");
    SupabaseApi.rpc = async (name, body) => {
      calls.push({ name, body });
      if (name === "sync_pull_watch_progress") return [remoteRow(a), remoteRow(b)];
      return [];
    };
    watchProgressRepository.getAll = async () => localItems;

    await WatchProgressSyncService.pull(1);
    assert.equal(WatchProgressSyncService.getLastPullStatus(), "ok");

    localItems = [a, b, c];
    calls.length = 0;
    assert.equal(await WatchProgressSyncService.push(1), true);
    const pushed = calls.find((call) => call.name === "sync_push_watch_progress");
    assert.ok(pushed);
    assert.deepEqual(
      pushed.body.p_entries.map((entry) => entry.content_id),
      ["ttC"]
    );
  } finally {
    SupabaseApi.rpc = originalRpc;
    watchProgressRepository.getAll = originalGetAll;
  }
});
