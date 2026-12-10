import test from "node:test";
import assert from "node:assert/strict";

const memoryStorage = new Map();
globalThis.localStorage = {
  getItem(key) {
    return memoryStorage.has(key) ? memoryStorage.get(key) : null;
  },
  setItem(key, value) {
    memoryStorage.set(String(key), String(value));
  },
  removeItem(key) {
    memoryStorage.delete(String(key));
  },
  clear() {
    memoryStorage.clear();
  }
};

const { AuthManager } = await import("../auth/authManager.js");
const { ProfileManager } = await import("./profileManager.js");
const { watchProgressRepository } =
  await import("../../data/repository/watchProgressRepository.js");
const { SupabaseApi } = await import("../../data/remote/supabase/supabaseApi.js");
const { WatchProgressSyncService } = await import("./watchProgressSyncService.js");

test("WatchProgressSyncService.push syncs 100/100 completed markers while skipping short unfinished items", async () => {
  memoryStorage.clear();

  const origIsAuthenticatedDesc = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(AuthManager),
    "isAuthenticated"
  );
  const origGetEffectiveUserId = AuthManager.getEffectiveUserId;
  const origGetActiveProfileId = ProfileManager.getActiveProfileId;
  const origGetProfileDataVersion = ProfileManager.getProfileDataVersion;
  const origGetAll = watchProgressRepository.getAll;
  const origRpc = SupabaseApi.rpc;

  const pushedEntries = [];
  Object.defineProperty(AuthManager, "isAuthenticated", {
    configurable: true,
    get: () => true
  });
  AuthManager.getEffectiveUserId = async () => "user-test-1";
  ProfileManager.getActiveProfileId = () => "1";
  ProfileManager.getProfileDataVersion = () => 1;
  watchProgressRepository.getAll = async () => [
    {
      contentId: "tt1111111",
      contentType: "movie",
      positionMs: 100,
      durationMs: 100,
      updatedAt: 1700000000000
    },
    {
      contentId: "tt2222222",
      contentType: "movie",
      positionMs: 5000,
      durationMs: 30000,
      updatedAt: 1700000001000
    }
  ];
  SupabaseApi.rpc = async (rpcName, payload) => {
    if (rpcName === "sync_push_watch_progress") {
      pushedEntries.push(...(payload?.p_entries || []));
      return true;
    }
    return [];
  };

  try {
    const ok = await WatchProgressSyncService.push({ force: true });
    assert.equal(ok, true);
    assert.deepEqual(
      pushedEntries.map((entry) => entry.content_id),
      ["tt1111111"]
    );
    assert.equal(pushedEntries[0].position, 100);
    assert.equal(pushedEntries[0].duration, 100);
  } finally {
    delete AuthManager.isAuthenticated;
    if (origIsAuthenticatedDesc) {
      Object.defineProperty(
        Object.getPrototypeOf(AuthManager),
        "isAuthenticated",
        origIsAuthenticatedDesc
      );
    }
    AuthManager.getEffectiveUserId = origGetEffectiveUserId;
    ProfileManager.getActiveProfileId = origGetActiveProfileId;
    ProfileManager.getProfileDataVersion = origGetProfileDataVersion;
    watchProgressRepository.getAll = origGetAll;
    SupabaseApi.rpc = origRpc;
  }
});
