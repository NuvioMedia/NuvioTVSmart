import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

const { SavedLibraryStore } = await import("../local/savedLibraryStore.js");
const { WatchProgressStore } = await import("../local/watchProgressStore.js");
const { WatchedItemsStore } = await import("../local/watchedItemsStore.js");
const { savedLibraryRepository } = await import("./savedLibraryRepository.js");
const {
  initialLocalLibraryStatus,
  resolveFullyWatchedSeriesIds,
  runLibraryStatusAutomation
} = await import("./libraryStatusAutomation.js");
const {
  scheduleLibraryStatusAutomation,
  stopLibraryStatusAutomation
} = await import("../../core/tracking/libraryStatusScheduler.js");

function reset() {
  storage.clear();
  SavedLibraryStore.replaceAll([]);
  WatchProgressStore.replaceForProfile("1", []);
  WatchedItemsStore.replaceForProfile("1", []);
}

function seedItem(item, profileId = "1") {
  SavedLibraryStore.upsert(item, profileId);
}

const noProjector = { getTitleWatchedItems: async () => [] };

test.beforeEach(reset);
test.afterEach(() => stopLibraryStatusAutomation());

test("automation moves an in-progress series from plan to watch to watching", async () => {
  seedItem(
    {
      contentId: "tt10",
      contentType: "series",
      title: "Show",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "1"
  );
  WatchProgressStore.upsert(
    {
      contentId: "tt10",
      contentType: "series",
      videoId: "tt10:1:2",
      season: 1,
      episode: 2,
      positionMs: 500,
      durationMs: 1000,
      updatedAt: 60
    },
    "1"
  );
  const result = await runLibraryStatusAutomation({
    profileId: "1",
    watched: [],
    projector: noProjector
  });
  assert.equal(result.changed, true);
  assert.deepEqual(result.changes, [
    {
      contentId: "tt10",
      contentType: "series",
      status: "watching",
      statusUpdatedAt: 60
    }
  ]);
  const stored = SavedLibraryStore.findByContentId("tt10", "1");
  assert.equal(stored.status, "watching");
  assert.equal(stored.statusUpdatedAt, 60);
  assert.equal(stored.pendingUpsert, true);
  assert.equal((await savedLibraryRepository.getAll(10, "1"))[0].status, "watching");
});

test("automation completes a movie from its watch history", async () => {
  seedItem(
    {
      contentId: "tt11",
      contentType: "movie",
      title: "Film",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "1"
  );
  WatchedItemsStore.upsert(
    { contentId: "tt11", contentType: "movie", title: "Film", watchedAt: 50 },
    "1"
  );
  const result = await runLibraryStatusAutomation({
    profileId: "1",
    progress: [],
    projector: noProjector
  });
  assert.equal(result.changed, true);
  assert.equal(result.changes[0].status, "completed");
  assert.equal(result.changes[0].statusUpdatedAt, 50);
  assert.equal(SavedLibraryStore.findByContentId("tt11", "1").status, "completed");
});

test("automation keeps a status picked after the last watch", async () => {
  seedItem(
    {
      contentId: "tt12",
      contentType: "movie",
      title: "Film",
      status: "dropped",
      statusUpdatedAt: 90
    },
    "1"
  );
  WatchedItemsStore.upsert(
    { contentId: "tt12", contentType: "movie", title: "Film", watchedAt: 50 },
    "1"
  );
  const result = await runLibraryStatusAutomation({
    profileId: "1",
    progress: [],
    projector: noProjector
  });
  assert.equal(result.changed, false);
  assert.deepEqual(result.changes, []);
  assert.equal(SavedLibraryStore.findByContentId("tt12", "1").status, "dropped");
});

test("automation completes a fully watched series from its root watched marker", async () => {
  seedItem(
    {
      contentId: "tt13",
      contentType: "series",
      title: "Show",
      status: "watching",
      statusUpdatedAt: 10
    },
    "1"
  );
  WatchedItemsStore.upsert(
    { contentId: "tt13", contentType: "series", title: "Show", watchedAt: 70 },
    "1"
  );
  const fullyWatched = await resolveFullyWatchedSeriesIds(
    SavedLibraryStore.listForProfile("1"),
    WatchedItemsStore.listForProfile("1"),
    { projector: noProjector }
  );
  assert.equal(fullyWatched.has("tt13"), true);
  const result = await runLibraryStatusAutomation({
    profileId: "1",
    progress: [],
    fullyWatchedSeriesIds: fullyWatched
  });
  assert.equal(result.changed, true);
  assert.equal(SavedLibraryStore.findByContentId("tt13", "1").status, "completed");
  assert.equal(SavedLibraryStore.findByContentId("tt13", "1").statusUpdatedAt, 70);
});

test("initial local status uses progress and watched stores", async () => {
  WatchProgressStore.upsert(
    {
      contentId: "tt14",
      contentType: "series",
      videoId: "tt14:1:1",
      season: 1,
      episode: 1,
      positionMs: 400,
      durationMs: 1000,
      updatedAt: 40
    },
    "1"
  );
  WatchedItemsStore.upsert(
    { contentId: "tt15", contentType: "movie", title: "Film", watchedAt: 30 },
    "1"
  );
  assert.equal(
    await initialLocalLibraryStatus(
      { itemId: "tt14", itemType: "series", title: "Show" },
      { profileId: "1", watched: [], projector: noProjector }
    ),
    "watching"
  );
  assert.equal(
    await initialLocalLibraryStatus(
      { itemId: "tt15", itemType: "movie", title: "Film" },
      { profileId: "1", progress: [], projector: noProjector }
    ),
    "completed"
  );
  assert.equal(
    await initialLocalLibraryStatus(
      { itemId: "tt16", itemType: "movie", title: "Fresh" },
      { profileId: "1", progress: [], watched: [], projector: noProjector }
    ),
    "plantowatch"
  );
});

test("profile data stays isolated during status automation", async () => {
  seedItem(
    {
      contentId: "tt17",
      contentType: "movie",
      title: "Film",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "2"
  );
  WatchProgressStore.upsert(
    {
      contentId: "tt17",
      contentType: "movie",
      positionMs: 500,
      durationMs: 1000,
      updatedAt: 60
    },
    "1"
  );
  const otherProfile = await runLibraryStatusAutomation({
    profileId: "2",
    progress: WatchProgressStore.listForProfile("2"),
    watched: WatchedItemsStore.listForProfile("2"),
    projector: noProjector
  });
  assert.equal(otherProfile.changed, false);
  assert.equal(SavedLibraryStore.findByContentId("tt17", "2").status, "plantowatch");
});

test("scheduled automation applies after a watch progress write", async () => {
  seedItem(
    {
      contentId: "tt18",
      contentType: "series",
      title: "Show",
      status: "plantowatch",
      statusUpdatedAt: 10
    },
    "1"
  );
  WatchProgressStore.upsert(
    {
      contentId: "tt18",
      contentType: "series",
      videoId: "tt18:1:1",
      season: 1,
      episode: 1,
      positionMs: 500,
      durationMs: 1000,
      updatedAt: 60
    },
    "1"
  );
  scheduleLibraryStatusAutomation("1", { delayMs: 5 });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(SavedLibraryStore.findByContentId("tt18", "1").status, "watching");
  assert.equal(SavedLibraryStore.findByContentId("tt18", "1").statusUpdatedAt, 60);
});

test("savedLibraryRepository.toggle uses the initial watch history status", async () => {
  WatchProgressStore.upsert(
    {
      contentId: "tt19",
      contentType: "series",
      videoId: "tt19:1:1",
      season: 1,
      episode: 1,
      positionMs: 400,
      durationMs: 1000,
      updatedAt: 40
    },
    "1"
  );
  const saved = await savedLibraryRepository.toggle(
    { contentId: "tt19", contentType: "series", title: "Show" },
    "1"
  );
  assert.equal(saved, true);
  assert.equal(SavedLibraryStore.findByContentId("tt19", "1").status, "watching");
});
