import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
let getItemCalls = 0;
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => [...storage.keys()][index] ?? null,
  getItem: (key) => {
    getItemCalls += 1;
    return storage.get(key) ?? null;
  },
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};

const baseNow = 1_700_000_000_000;
storage.set(
  "watchProgressItems",
  JSON.stringify([
    {
      contentId: "movie-a",
      contentType: "movie",
      profileId: "1",
      positionMs: 1000,
      durationMs: 100000,
      updatedAt: baseNow,
      source: "trakt_local"
    },
    {
      contentId: "movie-b",
      contentType: "movie",
      profileId: "1",
      positionMs: 2000,
      durationMs: 100000,
      updatedAt: baseNow - 1000,
      source: "trakt_local"
    },
    {
      contentId: "episode-a",
      contentType: "series",
      profileId: "1",
      season: 1,
      episode: 1,
      positionMs: 3000,
      durationMs: 100000,
      updatedAt: baseNow - 2000,
      source: "trakt_local"
    },
    {
      contentId: "movie-c",
      contentType: "movie",
      profileId: "2",
      positionMs: 4000,
      durationMs: 100000,
      updatedAt: baseNow - 3000,
      source: "nuvio_sync"
    }
  ])
);

const { WatchProgressStore } = await import("./watchProgressStore.js");

test("upsert reuses untouched rows instead of normalizing the whole store", () => {
  const before = WatchProgressStore.listAll();
  const untouched = before.find((item) => item.contentId === "movie-b");
  assert.ok(untouched);

  WatchProgressStore.upsert(
    {
      contentId: "movie-d",
      contentType: "movie",
      profileId: "1",
      positionMs: 5000,
      durationMs: 100000,
      updatedAt: baseNow + 10,
      source: "trakt_local"
    },
    "1"
  );

  const after = WatchProgressStore.listAll();
  assert.equal(
    after.find((item) => item.contentId === "movie-b"),
    untouched,
    "an unrelated row must keep its object identity"
  );
  assert.deepEqual(
    after.map((item) => item.contentId),
    ["movie-d", "movie-a", "movie-b", "episode-a", "movie-c"]
  );
  assert.equal(WatchProgressStore.listForProfile("1").length, 4);
  assert.equal(WatchProgressStore.listForProfile("2").length, 1);
  assert.equal(storage.get("watchProgressItems")?.includes("movie-d"), true);
});

test("upsert does not read the stored list back after writing", () => {
  WatchProgressStore.listAll();
  getItemCalls = 0;

  WatchProgressStore.upsert(
    {
      contentId: "movie-e",
      contentType: "movie",
      profileId: "1",
      positionMs: 6000,
      durationMs: 100000,
      updatedAt: baseNow + 20,
      source: "trakt_local"
    },
    "1"
  );

  assert.equal(
    getItemCalls,
    1,
    "only the pre-write listAll read; the persisted string must populate the memo directly"
  );
});

test("upsert replaces the row for the same key and keeps the rest untouched", () => {
  const current = WatchProgressStore.listForProfile("1").find(
    (item) => item.contentId === "movie-a"
  );
  const untouched = WatchProgressStore.listAll().find((item) => item.contentId === "movie-b");
  assert.ok(current);
  assert.ok(untouched);

  WatchProgressStore.upsert(
    {
      ...current,
      positionMs: 4321
    },
    "1"
  );

  const after = WatchProgressStore.listForProfile("1").find((item) => item.contentId === "movie-a");
  assert.notEqual(after, current);
  assert.equal(after.positionMs, 4321);
  assert.equal(
    WatchProgressStore.listAll().find((item) => item.contentId === "movie-b"),
    untouched
  );
  assert.equal(
    WatchProgressStore.listForProfile("1").filter((item) => item.contentId === "movie-a").length,
    1
  );
});

test("upsertMany merges only the changed rows and keeps the rest untouched", () => {
  const before = WatchProgressStore.listAll();
  const untouched = before.find((item) => item.contentId === "movie-b");
  assert.ok(untouched);

  WatchProgressStore.upsertMany(
    [
      {
        contentId: "episode-a",
        contentType: "series",
        profileId: "1",
        season: 1,
        episode: 1,
        positionMs: 5000,
        durationMs: 100000,
        updatedAt: baseNow + 20,
        source: "trakt_local"
      },
      {
        contentId: "movie-e",
        contentType: "movie",
        profileId: "1",
        positionMs: 6000,
        durationMs: 100000,
        updatedAt: baseNow + 30,
        source: "trakt_local"
      }
    ],
    "1"
  );

  const after = WatchProgressStore.listAll();
  assert.equal(
    after.find((item) => item.contentId === "movie-b"),
    untouched
  );
  assert.equal(after.filter((item) => item.contentId === "episode-a").length, 1);
  assert.equal(after.find((item) => item.contentId === "episode-a")?.positionMs, 5000);
  assert.deepEqual(
    after.map((item) => item.contentId),
    ["movie-e", "episode-a", "movie-d", "movie-a", "movie-b", "movie-c"]
  );
});

test("replaceForProfile only rebuilds the selected profile", () => {
  const otherProfile = WatchProgressStore.listForProfile("2")[0];
  const untouchedProfileOne = WatchProgressStore.listForProfile("1")[0];
  assert.ok(otherProfile);
  assert.ok(untouchedProfileOne);

  WatchProgressStore.replaceForProfile("2", [
    {
      contentId: "movie-c",
      contentType: "movie",
      profileId: "2",
      positionMs: 7000,
      durationMs: 100000,
      updatedAt: baseNow + 40,
      source: "nuvio_sync"
    }
  ]);

  assert.equal(WatchProgressStore.listForProfile("1")[0], untouchedProfileOne);
  const replaced = WatchProgressStore.listForProfile("2");
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].positionMs, 7000);
});

test("checkpoints stay last-write-wins like Android", () => {
  const current = WatchProgressStore.listForProfile("2")[0];
  assert.ok(current);

  WatchProgressStore.upsert(
    {
      ...current,
      positionMs: 1,
      updatedAt: current.updatedAt - 60_000
    },
    "2"
  );

  const after = WatchProgressStore.listForProfile("2");
  assert.equal(after.length, 1);
  assert.equal(after[0].positionMs, 1);
  assert.equal(after[0].updatedAt, current.updatedAt - 60_000);
});
