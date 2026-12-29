import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

const { SavedLibraryStore } = await import("../../data/local/savedLibraryStore.js");
const { WatchedItemsStore } = await import("../../data/local/watchedItemsStore.js");
const { watchedTitleStateRepository } =
  await import("../../data/repository/watchedTitleStateRepository.js");
const { savedLibraryRepository } = await import("../../data/repository/savedLibraryRepository.js");
const { resolveFullyWatchedSeriesIds } = await import("./libraryStatusAutomation.js");
const { membershipHasSavedItemForSource, toggleMembershipSelection } =
  await import("../tracking/trackingLibraryMembership.js");
const { LibraryRepository } =
  await import("../../data/repository/libraryRepositoryHelpers-04-library-repository.js");
const { SimklSyncService } = await import("../../data/repository/simklSyncService.js");

test("fully watched series come from the watched-title projection", async () => {
  const projector = {
    getTitleWatchedItems: async (items) =>
      items.map((item) => ({
        contentId: item.id,
        contentType: item.type,
        title: item.name,
        watchedAt: 70
      }))
  };
  const watched = [
    {
      contentId: "ttShow",
      contentType: "series",
      season: 1,
      episode: 8,
      watchedAt: 70
    }
  ];
  const ids = await resolveFullyWatchedSeriesIds(
    [{ contentId: "ttShow", contentType: "series", title: "Show" }],
    watched,
    { projector }
  );
  assert.equal(ids.has("ttShow"), true);
});

test("each fully watched root is read once and matches alternate IDs", async () => {
  let reads = 0;
  const root = (contentId, extra = {}) => ({
    contentType: "series",
    ...extra,
    get contentId() {
      reads += 1;
      return contentId;
    }
  });
  const roots = [
    root("ttDark"),
    root("ttWire"),
    root("trakt:1", { tmdbId: 1396 }),
    root("tmdb:7", { contentType: "movie" })
  ];
  const ids = await resolveFullyWatchedSeriesIds(
    [
      { contentId: "ttLost", contentType: "series" },
      { contentId: "tmdb:1396", contentType: "series" },
      { contentId: "tmdb:7", contentType: "series" },
      { contentId: "TTDARK", contentType: "anime" },
      { contentId: "ttWire", contentType: "movie" }
    ],
    [],
    { projector: { getTitleWatchedItems: async () => roots } }
  );
  assert.deepEqual([...ids], ["tmdb:1396", "TTDARK"]);
  assert.equal(reads, 3);
});

test("a new local series starts Completed from a fully watched projection", async () => {
  storage.clear();
  SavedLibraryStore.replaceAll([]);
  WatchedItemsStore.replaceForProfile("1", []);
  const original = watchedTitleStateRepository.getTitleWatchedItems;
  watchedTitleStateRepository.getTitleWatchedItems = async (items) =>
    items.map((item) => ({
      contentId: item.id,
      contentType: "series",
      title: item.name,
      watchedAt: 80
    }));
  try {
    WatchedItemsStore.upsert(
      { contentId: "ttFinished", contentType: "series", season: 1, episode: 8, watchedAt: 80 },
      "1"
    );
    const saved = await savedLibraryRepository.toggle({
      contentId: "ttFinished",
      contentType: "series",
      title: "Finished Show"
    });
    assert.equal(saved, true);
    assert.equal(SavedLibraryStore.findByContentId("ttFinished", "1").status, "completed");
  } finally {
    watchedTitleStateRepository.getTitleWatchedItems = original;
  }
});

test("source membership ignores local statuses in provider mode and vice versa", () => {
  const membership = {
    "local:status:watching": true,
    "simkl:status:plantowatch": false
  };
  assert.equal(membershipHasSavedItemForSource(membership, "local"), true);
  assert.equal(membershipHasSavedItemForSource(membership, "simkl"), false);
  const provider = {
    "local:status:watching": false,
    "simkl:status:plantowatch": true
  };
  assert.equal(membershipHasSavedItemForSource(provider, "local"), false);
  assert.equal(membershipHasSavedItemForSource(provider, "simkl"), true);
});

test("selecting a local status clears its siblings only", () => {
  const tabs = [
    { key: "local:status:watching", selectionGroup: "local:status" },
    { key: "local:status:completed", selectionGroup: "local:status" },
    { key: "simkl:status:watching", selectionGroup: "simkl:status" }
  ];
  const result = toggleMembershipSelection(
    tabs,
    { "local:status:watching": true, "simkl:status:watching": true },
    "local:status:completed"
  );
  assert.equal(result.membership["local:status:watching"], false);
  assert.equal(result.membership["local:status:completed"], true);
  assert.equal(result.membership["simkl:status:watching"], true);
});

test("provider list chooser keeps the local statuses beside the provider tabs", async () => {
  const repo = new LibraryRepository();
  repo.getListTabs = async () => [
    { key: "simkl:status:watching", title: "Watching", trackingProviderId: "simkl" }
  ];
  const tabs = await repo.getMembershipListTabs({ sourceMode: "simkl" });
  assert.equal(tabs[0].key, "local:status:watching");
  assert.equal(tabs.length, 6);
  assert.equal(tabs[tabs.length - 1].key, "simkl:status:watching");
});

test("saving the chooser applies the local status and passes only provider keys to Simkl", async () => {
  storage.clear();
  SavedLibraryStore.replaceAll([]);
  SavedLibraryStore.upsert(
    {
      contentId: "ttProvider",
      contentType: "series",
      title: "Provider Show",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "1"
  );
  let captured = null;
  const original = SimklSyncService.applyMembershipChanges;
  SimklSyncService.applyMembershipChanges = async (_item, changes) => {
    captured = changes.desiredMembership;
  };
  try {
    const repo = new LibraryRepository();
    await repo.applyMembershipChanges(
      { itemId: "ttProvider", itemType: "series", title: "Provider Show" },
      {
        desiredMembership: {
          "local:status:watching": true,
          "simkl:status:watching": true
        }
      },
      { sourceMode: "simkl" }
    );
    assert.equal(SavedLibraryStore.findByContentId("ttProvider", "1").status, "watching");
    assert.deepEqual(captured, { "simkl:status:watching": true });
  } finally {
    SimklSyncService.applyMembershipChanges = original;
  }
});

test("automatic status changes match the item content type", () => {
  storage.clear();
  SavedLibraryStore.replaceAll([]);
  SavedLibraryStore.upsert(
    {
      contentId: "ttSame",
      contentType: "movie",
      title: "Film",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "1"
  );
  SavedLibraryStore.upsert(
    {
      contentId: "ttSame",
      contentType: "series",
      title: "Show",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "1"
  );
  const changed = SavedLibraryStore.applyStatusChanges(
    [{ contentId: "ttSame", contentType: "series", status: "watching", statusUpdatedAt: 50 }],
    "1"
  );
  assert.equal(changed, true);
  assert.equal(
    SavedLibraryStore.listForProfile("1").find((item) => item.contentType === "movie").status,
    "plantowatch"
  );
  const series = SavedLibraryStore.listForProfile("1").find(
    (item) => item.contentType === "series"
  );
  assert.equal(series.status, "watching");
});
