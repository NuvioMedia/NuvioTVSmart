import assert from "node:assert/strict";
import test from "node:test";
import {
  fullyWatchedSeriesIdsFrom,
  initialLibraryStatus,
  libraryStatusChanges
} from "./libraryStatusRules.js";

const done = (contentId, updatedAt) => ({ contentId, positionMs: 95, durationMs: 100, updatedAt });
const playing = (contentId, updatedAt) => ({
  contentId,
  positionMs: 20,
  durationMs: 100,
  updatedAt
});

test("movies complete, series watch, finished series complete (Android LibraryStatusRules)", () => {
  const items = [
    { contentId: "tt1", contentType: "movie", status: "plantowatch", statusUpdatedAt: 10 },
    { contentId: "tt2", contentType: "series", status: "plantowatch", statusUpdatedAt: 10 },
    { contentId: "tt3", contentType: "series", status: "watching", statusUpdatedAt: 50 }
  ];
  const watched = [{ contentId: "tt3", contentType: "series", watchedAt: 50 }];
  const changes = libraryStatusChanges(
    items,
    [done("tt1", 20), playing("tt2", 30)],
    watched,
    fullyWatchedSeriesIdsFrom(watched)
  );
  assert.deepEqual(
    changes.map((c) => [c.contentId, c.status, c.statusUpdatedAt]),
    [
      ["tt1", "completed", 20],
      ["tt2", "watching", 30],
      ["tt3", "completed", 51]
    ]
  );
});

test("a manual status newer than the last activity is never overridden", () => {
  const items = [{ contentId: "tt2", contentType: "series", status: "hold", statusUpdatedAt: 100 }];
  assert.deepEqual(libraryStatusChanges(items, [playing("tt2", 30)], [], new Set()), []);
});

test("a new item starts from its watch history, else Plan to Watch", () => {
  assert.equal(
    initialLibraryStatus({ contentId: "a", contentType: "movie" }, [done("a", 5)], [], new Set()),
    "completed"
  );
  assert.equal(
    initialLibraryStatus({ contentId: "b", contentType: "movie" }, [], [], new Set()),
    "plantowatch"
  );
});
