import assert from "node:assert/strict";
import test from "node:test";

globalThis.__NUVIO_ENV__ = {
  NUVIO_SUPABASE_URL: "https://primary.supabase.co",
  NUVIO_SUPABASE_ANON_KEY: "anon-key"
};
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(String(k)) ? storage.get(String(k)) : null),
  setItem: (k, v) => storage.set(String(k), String(v)),
  removeItem: (k) => storage.delete(String(k))
};

const { TizenCapabilities } = await import("../../platform/tizen/tizenCapabilities.js");
const { AuthState } = await import("../auth/authState.js");
const { AuthManager } = await import("../auth/authManager.js");
const { SessionStore } = await import("../storage/sessionStore.js");
const { ProfileManager } = await import("./profileManager.js");
const { TraktAuthStore } = await import("../../data/local/traktAuthStore.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { watchProgressRepository } =
  await import("../../data/repository/watchProgressRepository.js");
const { WatchProgressSyncService } = await import("./watchProgressSyncService.js");

test("a movie stored as season 0 / episode 0 is pushed without the episode pair", async () => {
  const originalCapabilities = TizenCapabilities.get;
  const originalRpc = SupabaseApi.rpc;
  const originalGetAll = watchProgressRepository.getAll;
  const calls = [];
  try {
    AuthManager.setState(AuthState.AUTHENTICATED);
    SessionStore.accessToken = "jwt-test-token";
    await ProfileManager.replaceProfiles([{ id: "1", name: "Profile 1" }]);
    await ProfileManager.setActiveProfile("1");
    TraktAuthStore.clearAuth("1");
    SupabaseApi.rpc = async (fn, body, useSession, options) => {
      calls.push({ fn, body, options });
      return [];
    };
    const movie = {
      contentId: "tt1",
      contentType: "movie",
      season: 0,
      episode: 0,
      positionMs: 600000,
      durationMs: 7200000,
      updatedAt: 2
    };
    const episode = {
      contentId: "tt2",
      contentType: "series",
      season: 1,
      episode: 5,
      positionMs: 1169000,
      durationMs: 3381000,
      updatedAt: 3
    };
    watchProgressRepository.getAll = async () => [movie, episode];

    await WatchProgressSyncService.push(1);
    const rows = calls.find((c) => c.fn === "sync_push_watch_progress").body.p_entries;
    const movieRow = rows.find((r) => r.content_id === "tt1");
    assert.equal(movieRow.season, null);
    assert.equal(movieRow.episode, null);
    assert.equal(movieRow.video_id, "tt1");
    assert.equal(movieRow.progress_key, "tt1");
    const episodeRow = rows.find((r) => r.content_id === "tt2");
    assert.equal(episodeRow.season, 1);
    assert.equal(episodeRow.episode, 5);
    assert.equal(episodeRow.progress_key, "tt2_s1e5");

    calls.length = 0;
    assert.equal(await WatchProgressSyncService.pushLatest(1, { keepalive: true }), true);
    assert.equal(calls.length, 1);
    assert.deepEqual(
      calls[0].body.p_entries.map((r) => r.progress_key),
      ["tt2_s1e5"]
    );
    assert.deepEqual(calls[0].options, { keepalive: true });

    const expectedEntries = calls[0].body.p_entries;
    for (const major of [5, 6]) {
      TizenCapabilities.get = () => ({ isTizen: true, tizenMajorVersion: major });
      calls.length = 0;
      assert.equal(await WatchProgressSyncService.pushLatest(1, { keepalive: true }), true);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].options, major === 5 ? {} : { keepalive: true });
      assert.deepEqual(calls[0].body.p_entries, expectedEntries);
    }
  } finally {
    TizenCapabilities.get = originalCapabilities;
    SupabaseApi.rpc = originalRpc;
    watchProgressRepository.getAll = originalGetAll;
  }
});
