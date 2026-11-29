import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};

const { SavedLibraryStore } = await import("./savedLibraryStore.js");

const CHANNEL = {
  contentId: "pp-live:svt1",
  contentType: "tv",
  title: "SVT1",
  poster: "https://example.test/svt1.png"
};
const MOVIE = {
  contentId: "tt0111161",
  contentType: "movie",
  title: "The Shawshank Redemption",
  updatedAt: 1000
};

function reset() {
  storage.clear();
  SavedLibraryStore.replaceAll([]);
}

test.beforeEach(reset);

test("a snapshot keeps a local bookmark whose push has not landed", () => {
  SavedLibraryStore.upsert(CHANNEL, "1");
  assert.equal(SavedLibraryStore.listForProfile("1").length, 1);

  // The cloud snapshot predates the save.
  SavedLibraryStore.replaceForProfile("1", [MOVIE]);

  const ids = SavedLibraryStore.listForProfile("1")
    .map((item) => item.contentId)
    .sort();
  assert.deepEqual(ids, [MOVIE.contentId, CHANNEL.contentId].sort());
  assert.equal(
    SavedLibraryStore.listForProfile("1").find((item) => item.contentId === CHANNEL.contentId)
      ?.pendingUpsert,
    true
  );
});

test("a bookmark is removed by a later snapshot once its push is acknowledged", () => {
  SavedLibraryStore.upsert(CHANNEL, "1");
  const revision = SavedLibraryStore.getSyncState("1").revision;
  assert.equal(SavedLibraryStore.acknowledgePush("1", revision), true);
  assert.equal(SavedLibraryStore.hasPendingChanges("1"), false);

  SavedLibraryStore.replaceForProfile("1", [MOVIE]);
  assert.deepEqual(
    SavedLibraryStore.listForProfile("1").map((item) => item.contentId),
    [MOVIE.contentId]
  );
});

test("a local removal is not resurrected by a snapshot", () => {
  SavedLibraryStore.upsert(CHANNEL, "1");
  SavedLibraryStore.acknowledgePush("1", SavedLibraryStore.getSyncState("1").revision);
  SavedLibraryStore.remove(CHANNEL.contentId, "1");
  assert.equal(SavedLibraryStore.listForProfile("1").length, 0);

  SavedLibraryStore.replaceForProfile("1", [CHANNEL, MOVIE]);
  assert.deepEqual(
    SavedLibraryStore.listForProfile("1").map((item) => item.contentId),
    [MOVIE.contentId]
  );
});

test("an acknowledgement from an older revision keeps newer pending changes", () => {
  SavedLibraryStore.upsert(CHANNEL, "1");
  const staleRevision = SavedLibraryStore.getSyncState("1").revision;
  SavedLibraryStore.upsert(MOVIE, "1");

  assert.equal(SavedLibraryStore.acknowledgePush("1", staleRevision), false);
  assert.equal(SavedLibraryStore.hasPendingChanges("1"), true);

  SavedLibraryStore.replaceForProfile("1", []);
  assert.deepEqual(
    SavedLibraryStore.listForProfile("1")
      .map((item) => item.contentId)
      .sort(),
    [MOVIE.contentId, CHANNEL.contentId].sort()
  );
});

test("pending changes stay scoped to their profile", () => {
  SavedLibraryStore.upsert(CHANNEL, "2");
  SavedLibraryStore.replaceForProfile("2", []);
  assert.equal(SavedLibraryStore.listForProfile("1").length, 0);
  assert.equal(SavedLibraryStore.listForProfile("2").length, 1);
  assert.equal(SavedLibraryStore.hasPendingChanges("1"), false);
  assert.equal(SavedLibraryStore.hasPendingChanges("2"), true);
});

// --- SavedLibrarySyncService integration ---------------------------------
const { AuthManager } = await import("../../core/auth/authManager.js");
const { SupabaseApi } = await import("../remote/supabase/supabaseApi.js");
const { ProfileManager } = await import("../../core/profile/profileManager.js");

Object.defineProperty(AuthManager, "isAuthenticated", { value: true, configurable: true });
ProfileManager.getActiveProfileId = () => "1";

let remoteRows = [];
const rpcCalls = [];
SupabaseApi.rpc = async (name, body) => {
  rpcCalls.push({ name, body });
  if (name === "sync_pull_library") {
    return Number(body.p_offset) === 0 ? remoteRows : [];
  }
  return null;
};

const { SavedLibrarySyncService } = await import("../../core/profile/savedLibrarySyncService.js");

function remoteRow(item) {
  return {
    content_id: item.contentId,
    content_type: item.contentType,
    name: item.title,
    updatedAt: item.updatedAt
  };
}

test("pull keeps and pushes a bookmark the cloud snapshot does not contain", async () => {
  reset();
  SavedLibraryStore.upsert(CHANNEL, "1");
  remoteRows = [remoteRow(MOVIE)];
  rpcCalls.length = 0;

  const result = await SavedLibrarySyncService.pull();
  const pushCall = rpcCalls.find((call) => call.name === "sync_push_library");

  assert.ok(pushCall, "the preserved bookmark must be pushed again");
  assert.ok(pushCall.body.p_items.some((item) => item.content_id === CHANNEL.contentId));
  assert.deepEqual(
    result.map((item) => item.contentId).sort(),
    [MOVIE.contentId, CHANNEL.contentId].sort()
  );
  assert.equal(SavedLibraryStore.hasPendingChanges("1"), false);
});

test("pull does not resurrect a bookmark removed after its push was acknowledged", async () => {
  reset();
  SavedLibraryStore.upsert(CHANNEL, "1");
  SavedLibraryStore.acknowledgePush("1", SavedLibraryStore.getSyncState("1").revision);
  SavedLibraryStore.remove(CHANNEL.contentId, "1");
  remoteRows = [remoteRow(CHANNEL), remoteRow(MOVIE)];
  rpcCalls.length = 0;

  const result = await SavedLibrarySyncService.pull();
  const pushCall = rpcCalls.find((call) => call.name === "sync_push_library");

  assert.ok(pushCall, "the removal must reach the server");
  assert.ok(!pushCall.body.p_items.some((item) => item.content_id === CHANNEL.contentId));
  assert.deepEqual(
    result.map((item) => item.contentId),
    [MOVIE.contentId]
  );
});
