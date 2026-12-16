import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

const { SavedLibraryStore } = await import("./savedLibraryStore.js");
const { savedLibraryRepository } = await import("../repository/savedLibraryRepository.js");
const { stopLibraryStatusAutomation } = await import("../../core/tracking/libraryStatusScheduler.js");

const CHANNEL = {
  contentId: "pp-live:svt1",
  contentType: "tv",
  title: "SVT1"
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
test.afterEach(() => stopLibraryStatusAutomation());

test("adding an item starts as plan to watch stamped now", () => {
  SavedLibraryStore.upsert(MOVIE, "1");
  const stored = SavedLibraryStore.listForProfile("1")[0];
  assert.equal(stored.status, "plantowatch");
  assert.ok(stored.statusUpdatedAt > 0);
});

test("adding with a chosen status keeps it", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "completed", statusUpdatedAt: 50 },
    "1"
  );
  const stored = SavedLibraryStore.listForProfile("1")[0];
  assert.equal(stored.status, "completed");
  assert.equal(stored.statusUpdatedAt, 50);
});

test("updating an item without a status keeps the saved one", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "completed", statusUpdatedAt: 10 },
    "1"
  );
  SavedLibraryStore.upsert({ ...MOVIE, title: "Updated title" }, "1");
  const stored = SavedLibraryStore.listForProfile("1")[0];
  assert.equal(stored.title, "Updated title");
  assert.equal(stored.status, "completed");
  assert.equal(stored.statusUpdatedAt, 10);
});

test("newer status changes are stored and queued", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "watching", statusUpdatedAt: 10 },
    "1"
  );
  const revisionBefore = SavedLibraryStore.getSyncState("1").revision;
  const changed = SavedLibraryStore.updateStatus("tt0111161", "dropped", {
    contentType: "movie",
    statusUpdatedAt: 20,
    profileId: "1"
  });
  assert.equal(changed, true);
  const stored = SavedLibraryStore.findByContentId("tt0111161", "1");
  assert.equal(stored.status, "dropped");
  assert.equal(stored.statusUpdatedAt, 20);
  assert.equal(stored.pendingUpsert, true);
  assert.equal(SavedLibraryStore.getSyncState("1").revision, revisionBefore + 1);
});

test("older, same or missing status changes are ignored", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "watching", statusUpdatedAt: 10 },
    "1"
  );
  assert.equal(
    SavedLibraryStore.updateStatus("tt0111161", "dropped", {
      contentType: "movie",
      statusUpdatedAt: 10,
      profileId: "1"
    }),
    false
  );
  assert.equal(
    SavedLibraryStore.updateStatus("tt0111161", "watching", {
      contentType: "movie",
      statusUpdatedAt: 30,
      profileId: "1"
    }),
    false
  );
  assert.equal(
    SavedLibraryStore.updateStatus("missing", "dropped", {
      contentType: "movie",
      statusUpdatedAt: 30,
      profileId: "1"
    }),
    false
  );
  assert.equal(SavedLibraryStore.findByContentId("tt0111161", "1").status, "watching");
});

test("status updates persist per profile and apply in one batch", async () => {
  SavedLibraryStore.upsert({ ...MOVIE, status: "plantowatch", statusUpdatedAt: 1 }, "1");
  SavedLibraryStore.upsert({ ...MOVIE, status: "plantowatch", statusUpdatedAt: 1 }, "2");
  const changed = await savedLibraryRepository.applyStatusChanges(
    [{ contentId: "tt0111161", contentType: "movie", status: "completed", statusUpdatedAt: 40 }],
    "2"
  );
  assert.equal(changed, true);
  assert.equal(SavedLibraryStore.findByContentId("tt0111161", "2").status, "completed");
  assert.equal(SavedLibraryStore.findByContentId("tt0111161", "2").statusUpdatedAt, 40);
  assert.equal(SavedLibraryStore.findByContentId("tt0111161", "1").status, "plantowatch");
  assert.equal(SavedLibraryStore.findByContentId("tt0111161", "1").statusUpdatedAt, 1);
});

test("snapshot preserves a local status when the remote row has none", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "watching", statusUpdatedAt: 10 },
    "1"
  );
  SavedLibraryStore.replaceForProfile("1", [{ ...MOVIE }]);
  const stored = SavedLibraryStore.findByContentId("tt0111161", "1");
  assert.equal(stored.status, "watching");
  assert.equal(stored.statusUpdatedAt, 10);
});

test("remote status is taken when the local item has no pending change", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "hold", statusUpdatedAt: 5 },
    "1"
  );
  const revision = SavedLibraryStore.getSyncState("1").revision;
  SavedLibraryStore.acknowledgePush("1", revision);
  SavedLibraryStore.replaceForProfile("1", [
    { ...MOVIE, status: "completed", status_updated_at: 3 }
  ]);
  const stored = SavedLibraryStore.findByContentId("tt0111161", "1");
  assert.equal(stored.status, "completed");
  assert.equal(stored.statusUpdatedAt, 3);
});

test("pending local items take only a newer remote status", () => {
  SavedLibraryStore.upsert(
    { ...MOVIE, contentId: "a", status: "dropped", statusUpdatedAt: 100 },
    "1"
  );
  SavedLibraryStore.upsert(
    { ...MOVIE, contentId: "b", status: "dropped", statusUpdatedAt: 300 },
    "1"
  );
  SavedLibraryStore.replaceForProfile("1", [
    { ...MOVIE, contentId: "a", status: "completed", status_updated_at: 200 },
    { ...MOVIE, contentId: "b", status: "completed", status_updated_at: 200 }
  ]);
  const a = SavedLibraryStore.findByContentId("a", "1");
  const b = SavedLibraryStore.findByContentId("b", "1");
  assert.equal(a.status, "completed");
  assert.equal(a.statusUpdatedAt, 200);
  assert.equal(b.status, "dropped");
  assert.equal(b.statusUpdatedAt, 300);
  assert.equal(SavedLibraryStore.hasPendingChanges("1"), true);
});

// --- SavedLibrarySyncService integration ---------------------------------
const { AuthManager } = await import("../../core/auth/authManager.js");
const { SupabaseApi } = await import("../remote/supabase/supabaseApi.js");
const { ProfileManager } = await import("../../core/profile/profileManager.js");
const { SavedLibrarySyncService } = await import("../../core/profile/savedLibrarySyncService.js");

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

test("pull maps status fields from cloud rows", async () => {
  reset();
  SavedLibraryStore.upsert({ ...CHANNEL, status: "watching", statusUpdatedAt: 5 }, "1");
  const revision = SavedLibraryStore.getSyncState("1").revision;
  SavedLibraryStore.acknowledgePush("1", revision);
  remoteRows = [
    {
      content_id: CHANNEL.contentId,
      content_type: CHANNEL.contentType,
      name: CHANNEL.title,
      status: "completed",
      status_updated_at: 700
    }
  ];
  rpcCalls.length = 0;
  const items = await SavedLibrarySyncService.pull();
  const stored = items.find((item) => item.contentId === CHANNEL.contentId);
  assert.equal(stored.status, "completed");
  assert.equal(stored.statusUpdatedAt, 700);
});

test("pull keeps a local status when the server row has no status column yet", async () => {
  reset();
  SavedLibraryStore.upsert({ ...CHANNEL, status: "hold", statusUpdatedAt: 50 }, "1");
  const revision = SavedLibraryStore.getSyncState("1").revision;
  SavedLibraryStore.acknowledgePush("1", revision);
  remoteRows = [
    {
      content_id: CHANNEL.contentId,
      content_type: CHANNEL.contentType,
      name: CHANNEL.title,
      updatedAt: 1000
    }
  ];
  rpcCalls.length = 0;
  const items = await SavedLibrarySyncService.pull();
  const stored = items.find((item) => item.contentId === CHANNEL.contentId);
  assert.equal(stored.status, "hold");
  assert.equal(stored.statusUpdatedAt, 50);
});

test("push sends status wire value and timestamp", async () => {
  reset();
  SavedLibraryStore.upsert(
    { ...MOVIE, status: "dropped", statusUpdatedAt: 90, updatedAt: 1000 },
    "1"
  );
  rpcCalls.length = 0;
  assert.equal(await SavedLibrarySyncService.push(), true);
  const pushCall = rpcCalls.find((call) => call.name === "sync_push_library");
  assert.ok(pushCall);
  const pushed = pushCall.body.p_items.find(
    (item) => item.content_id === MOVIE.contentId
  );
  assert.equal(pushed.status, "dropped");
  assert.equal(pushed.status_updated_at, 90);
});
