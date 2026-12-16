import assert from "node:assert/strict";
import test from "node:test";
import {
  LIBRARY_STATUS,
  LIBRARY_STATUS_ORDER,
  LOCAL_LIBRARY_ALL_KEY,
  initialLibraryStatus,
  libraryStatusChanges,
  libraryStatusDefinition,
  localLibraryListTabs,
  localLibraryMembership,
  localLibraryStatusKey,
  localLibraryStatusTabs,
  selectedLocalLibraryStatus
} from "./libraryStatus.js";

function item(id, type, status = null, statusUpdatedAt = 0) {
  return {
    id,
    type,
    status,
    statusUpdatedAt
  };
}

function watched(id, watchedAt, season = null, episode = null) {
  return {
    contentId: id,
    contentType: season == null ? "movie" : "series",
    title: id,
    season,
    episode,
    watchedAt
  };
}

function progress(id, at, percent, season = null, episode = null) {
  return {
    contentId: id,
    contentType: season == null ? "movie" : "series",
    videoId: id,
    season,
    episode,
    positionMs: percent * 10,
    durationMs: 1000,
    updatedAt: at
  };
}

test("library statuses match Android identifiers, order and supported content types", () => {
  assert.deepEqual(LIBRARY_STATUS_ORDER, ["watching", "plantowatch", "hold", "completed", "dropped"]);
  assert.equal(libraryStatusDefinition("plantowatch").label, "Plan to Watch");
  assert.equal(libraryStatusDefinition("hold").wireValue, "hold");
  assert.deepEqual(libraryStatusDefinition("watching").supportedContentTypes, ["series", "anime"]);
  assert.deepEqual(libraryStatusDefinition("hold").supportedContentTypes, ["series", "anime"]);
  assert.deepEqual(libraryStatusDefinition("plantowatch").supportedContentTypes, [
    "movie",
    "series",
    "anime"
  ]);
  assert.deepEqual(localLibraryListTabs.map((tab) => tab.key), [
    LOCAL_LIBRARY_ALL_KEY,
    ...localLibraryStatusTabs.map((tab) => tab.key)
  ]);
  assert.equal(localLibraryStatusTabs[1].type, "watchlist");
  assert.equal(localLibraryListTabs[0].isMembershipDestination, false);
});

test("local status membership round trips and selects one status", () => {
  LIBRARY_STATUS_ORDER.forEach((status) => {
    const membership = localLibraryMembership(status);
    assert.equal(selectedLocalLibraryStatus(membership), status);
    assert.equal(membership[localLibraryStatusKey(status)], true);
  });
  assert.equal(selectedLocalLibraryStatus(localLibraryMembership(null)), null);
  assert.equal(
    selectedLocalLibraryStatus({ "simkl:status:watching": true }),
    null,
    "provider statuses never select a local status"
  );
});

test("finished movie becomes completed at the watch time", () => {
  const changes = libraryStatusChanges({
    items: [item("m", "movie", LIBRARY_STATUS.PLAN_TO_WATCH, 10)],
    watched: [watched("m", 50)],
    progress: []
  });
  assert.deepEqual(changes, [
    { contentId: "m", contentType: "movie", status: LIBRARY_STATUS.COMPLETED, statusUpdatedAt: 50 }
  ]);
});

test("movie that is only playing stays put", () => {
  const changes = libraryStatusChanges({
    items: [item("m", "movie", LIBRARY_STATUS.PLAN_TO_WATCH, 10)],
    progress: [progress("m", 50, 40)],
    watched: []
  });
  assert.deepEqual(changes, []);
});

test("rewatch in progress does not recomplete a movie", () => {
  const changes = libraryStatusChanges({
    items: [item("m", "movie", LIBRARY_STATUS.DROPPED, 10)],
    progress: [progress("m", 80, 30)],
    watched: [watched("m", 50)]
  });
  assert.deepEqual(changes, []);
});

test("playing a series moves it to watching from any other status", () => {
  for (const status of [
    LIBRARY_STATUS.PLAN_TO_WATCH,
    LIBRARY_STATUS.ON_HOLD,
    LIBRARY_STATUS.DROPPED,
    LIBRARY_STATUS.COMPLETED
  ]) {
    const changes = libraryStatusChanges({
      items: [item("s", "series", status, 10)],
      progress: [progress("s", 60, 20, 2, 1)],
      watched: []
    });
    assert.deepEqual(changes, [
      { contentId: "s", contentType: "series", status: LIBRARY_STATUS.WATCHING, statusUpdatedAt: 60 }
    ]);
  }
});

test("fully watched series becomes completed", () => {
  const changes = libraryStatusChanges({
    items: [item("s", "anime", LIBRARY_STATUS.WATCHING, 10)],
    watched: [watched("s", 70, 1, 12)],
    progress: [],
    fullyWatchedSeriesIds: new Set(["s"])
  });
  assert.deepEqual(changes, [
    { contentId: "s", contentType: "anime", status: LIBRARY_STATUS.COMPLETED, statusUpdatedAt: 70 }
  ]);
});

test("status picked after the last watch is kept", () => {
  const changes = libraryStatusChanges({
    items: [
      item("s", "series", LIBRARY_STATUS.ON_HOLD, 90),
      item("m", "movie", LIBRARY_STATUS.PLAN_TO_WATCH, 90)
    ],
    progress: [progress("s", 60, 20, 1, 3)],
    watched: [watched("m", 50)],
    fullyWatchedSeriesIds: new Set()
  });
  assert.deepEqual(changes, []);
});

test("automatic watching is upgraded once the series is known to be done", () => {
  const automatic = item("s", "series", LIBRARY_STATUS.WATCHING, 70);
  const manual = item("t", "series", LIBRARY_STATUS.WATCHING, 71);
  const changes = libraryStatusChanges({
    items: [automatic, manual],
    progress: [],
    watched: [watched("s", 70, 1, 8), watched("t", 70, 1, 8)],
    fullyWatchedSeriesIds: new Set(["s", "t"])
  });
  assert.deepEqual(changes, [
    { contentId: "s", contentType: "series", status: LIBRARY_STATUS.COMPLETED, statusUpdatedAt: 71 }
  ]);
});

test("items without history or of other types are ignored", () => {
  const changes = libraryStatusChanges({
    items: [
      item("quiet", "series", LIBRARY_STATUS.PLAN_TO_WATCH, 0),
      item("channel", "youtube", LIBRARY_STATUS.PLAN_TO_WATCH, 0)
    ],
    progress: [progress("channel", 60, 20)],
    watched: [watched("channel", 60)],
    fullyWatchedSeriesIds: new Set()
  });
  assert.deepEqual(changes, []);
});

test("items without a stored status are treated as plan to watch", () => {
  const changes = libraryStatusChanges({
    items: [item("m", "movie", null, 0), item("n", "movie", null, 0)],
    watched: [watched("m", 5)],
    progress: [],
    fullyWatchedSeriesIds: new Set()
  });
  assert.deepEqual(changes, [
    { contentId: "m", contentType: "movie", status: LIBRARY_STATUS.COMPLETED, statusUpdatedAt: 5 }
  ]);
});

test("new item without history starts as plan to watch", () => {
  assert.equal(
    initialLibraryStatus({
      item: item("m", "movie", null, 0),
      progress: [],
      watched: [],
      fullyWatchedSeriesIds: new Set()
    }),
    LIBRARY_STATUS.PLAN_TO_WATCH
  );
});

test("new item takes its status from watch history", () => {
  const progressItems = [
    progress("started", 40, 50, 1, 2),
    progress("playing", 30, 40)
  ];
  const watchedItems = [watched("seen", 30), watched("finished", 20, 1, 1)];
  const initial = (id, type) =>
    initialLibraryStatus({
      item: item(id, type, null, 0),
      progress: progressItems,
      watched: watchedItems,
      fullyWatchedSeriesIds: new Set(["finished"])
    });
  assert.equal(initial("seen", "movie"), LIBRARY_STATUS.COMPLETED);
  assert.equal(initial("playing", "movie"), LIBRARY_STATUS.PLAN_TO_WATCH);
  assert.equal(initial("started", "series"), LIBRARY_STATUS.WATCHING);
  assert.equal(initial("finished", "series"), LIBRARY_STATUS.COMPLETED);
});

test("initial status ignores the current status", () => {
  assert.equal(
    initialLibraryStatus({
      item: item("s", "series", LIBRARY_STATUS.WATCHING, 999),
      progress: [progress("s", 40, 50, 1, 1)],
      watched: [],
      fullyWatchedSeriesIds: new Set()
    }),
    LIBRARY_STATUS.WATCHING
  );
});
