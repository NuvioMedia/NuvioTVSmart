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
  const pushCall = rpcCalls.find((call) => call.name === "sync_push_library_items");

  assert.ok(pushCall, "the preserved bookmark must be pushed again");
  assert.ok(pushCall.body.p_items.some((item) => item.content_id === CHANNEL.contentId));
  assert.ok(
    !rpcCalls.some((call) => call.name === "sync_push_library"),
    "never replace the whole cloud library"
  );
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
  const deleteCall = rpcCalls.find((call) => call.name === "sync_delete_library_items");

  assert.ok(deleteCall, "the removal must reach the server");
  assert.ok(deleteCall.body.p_keys.some((key) => key.content_id === CHANNEL.contentId));
  assert.deepEqual(
    result.map((item) => item.contentId),
    [MOVIE.contentId]
  );
});

test("statuses: Plan to Watch on save, kept by a status-less snapshot, newer remote status wins", async () => {
  reset();
  SavedLibraryStore.upsert(CHANNEL, "1");
  const saved = SavedLibraryStore.findByContentId(CHANNEL.contentId, "1");
  assert.equal(saved.status, "plantowatch");
  assert.ok(saved.statusUpdatedAt > 0);
  SavedLibraryStore.acknowledgePush("1", SavedLibraryStore.getSyncState("1").revision);

  assert.equal(
    SavedLibraryStore.setStatus(CHANNEL.contentId, "hold", saved.statusUpdatedAt + 5, "1"),
    true
  );
  assert.equal(
    SavedLibraryStore.setStatus(CHANNEL.contentId, "dropped", saved.statusUpdatedAt + 1, "1"),
    false
  );
  SavedLibraryStore.acknowledgePush("1", SavedLibraryStore.getSyncState("1").revision);

  // A row from an older client without a status keeps the local one.
  SavedLibraryStore.replaceForProfile("1", [{ ...CHANNEL, status: null }]);
  assert.equal(SavedLibraryStore.findByContentId(CHANNEL.contentId, "1").status, "hold");

  // A pending local item adopts a newer status set on another device.
  SavedLibraryStore.setStatus(CHANNEL.contentId, "watching", saved.statusUpdatedAt + 10, "1");
  SavedLibraryStore.replaceForProfile("1", [
    { ...CHANNEL, status: "completed", statusUpdatedAt: saved.statusUpdatedAt + 20 }
  ]);
  assert.equal(SavedLibraryStore.findByContentId(CHANNEL.contentId, "1").status, "completed");
});

test("a cloud snapshot keeps the logo saved on this TV", () => {
  SavedLibraryStore.upsert({ ...MOVIE, logo: "https://example.test/logo.png" }, "1");
  SavedLibraryStore.acknowledgePush("1", SavedLibraryStore.getSyncState("1").revision);
  SavedLibraryStore.replaceForProfile("1", [MOVIE]);
  assert.equal(
    SavedLibraryStore.findByContentId(MOVIE.contentId, "1").logo,
    "https://example.test/logo.png"
  );
});
