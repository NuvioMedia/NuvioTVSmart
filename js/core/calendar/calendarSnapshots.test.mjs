import assert from "node:assert/strict";
import test from "node:test";
import {
  CALENDAR_STALE_MS,
  CALENDAR_AFTER_AIR_MS,
  CALENDAR_ENDED_RECHECK_MS,
  CALENDAR_IDLE_RECHECK_MS,
  CALENDAR_MISSING_RECHECK_MS,
  calendarRetryAt
} from "./calendarPolicy.js";
import {
  calendarPullSince,
  prunedCalendarSnapshot,
  withCalendarRemote,
  withCalendarResults
} from "./calendarSnapshots.js";

const now = Date.parse("2026-11-30T12:00:00Z");
const target = {
  contentId: "tt1",
  contentType: "series",
  name: "Library Name",
  poster: "library.jpg",
  background: null,
  logo: null
};
const empty = () => ({ series: [], cursor: null, pending: [], retries: {} });
const episode = (released) => ({
  videoId: "tt1:1:1",
  season: 1,
  episode: 1,
  released
});
const row = (id = "tt1", overrides = {}) => ({
  contentId: id,
  contentType: "series",
  name: id,
  episodes: [],
  fetchedAt: now,
  nextRefreshAt: now + 1,
  ...overrides
});
const remote = (id, fetchedAt, updatedAt) => ({
  contentId: id,
  name: id,
  fetchedAt,
  nextRefreshAt: fetchedAt + 1,
  updatedAt
});

test("a schedule whose episodes all aired long ago is checked monthly, one without dates every two weeks", () => {
  const ended = withCalendarResults(
    empty(),
    [
      {
        target,
        result: { status: "found", schedule: { episodes: [episode("2025-01-10T02:00:00Z")] } }
      }
    ],
    now
  ).series[0];
  const undated = withCalendarResults(
    empty(),
    [{ target, result: { status: "found", schedule: { episodes: [] } } }],
    now
  ).series[0];

  assert.deepEqual(ended.episodes, []);
  assert.equal(ended.nextRefreshAt, now + CALENDAR_ENDED_RECHECK_MS);
  assert.equal(undated.nextRefreshAt, now + CALENDAR_IDLE_RECHECK_MS);
});

test("found schedule replaces the row and is queued for push", () => {
  const snapshot = { ...empty(), retries: { tt1: { failures: 2, retryAt: now } } };
  const schedule = {
    name: "Addon Name",
    poster: null,
    background: "bg.jpg",
    logo: null,
    episodes: [episode("2026-12-02T02:00:00Z")]
  };
  const updated = withCalendarResults(
    snapshot,
    [{ target, result: { status: "found", schedule } }],
    now
  );
  const first = updated.series[0];

  assert.equal(first.name, "Addon Name");
  assert.equal(first.poster, "library.jpg");
  assert.equal(first.background, "bg.jpg");
  assert.equal(first.fetchedAt, now);
  assert.equal(first.nextRefreshAt, Date.parse("2026-12-02T02:00:00Z") + CALENDAR_AFTER_AIR_MS);
  assert.deepEqual(updated.pending, ["tt1"]);
  assert.deepEqual(updated.retries, {});
});

test("missing keeps known episodes and waits a week", () => {
  const existing = row("tt1", {
    episodes: [episode("2026-12-02T02:00:00Z")],
    fetchedAt: now - 1000
  });
  const updated = withCalendarResults(
    { ...empty(), series: [existing] },
    [{ target, result: { status: "missing" } }],
    now
  );
  assert.equal(updated.series[0].episodes.length, 1);
  assert.equal(updated.series[0].nextRefreshAt, now + CALENDAR_MISSING_RECHECK_MS);
  assert.deepEqual(updated.pending, ["tt1"]);
});

test("failure keeps the row and backs off locally", () => {
  const existing = row("tt1", { fetchedAt: now - 1000 });
  const first = withCalendarResults(
    { ...empty(), series: [existing] },
    [{ target, result: { status: "failed" } }],
    now
  );
  const second = withCalendarResults(first, [{ target, result: { status: "failed" } }], now);
  assert.equal(second.series[0], existing);
  assert.deepEqual(second.pending, []);
  assert.deepEqual(second.retries.tt1, { failures: 2, retryAt: calendarRetryAt(2, now) });
});

test("remote rows win only when fetched later", () => {
  const snapshot = {
    ...empty(),
    series: [row("tt1", { fetchedAt: 200 }), row("tt2", { fetchedAt: 500 })],
    pending: ["tt1", "tt2"]
  };
  const merged = withCalendarRemote(snapshot, [
    remote("tt1", 300, "2026-11-30T10:00:00.123456+00:00"),
    remote("tt2", 400, "2026-11-30T11:00:00+00:00"),
    remote("tt3", 100, "2026-11-30T09:00:00+00:00")
  ]);
  assert.deepEqual(
    Object.fromEntries(merged.series.map((entry) => [entry.contentId, entry.fetchedAt])),
    { tt1: 300, tt2: 500, tt3: 100 }
  );
  assert.deepEqual(merged.pending, ["tt2"]);
  assert.equal(merged.cursor, "2026-11-30T11:00:00+00:00");
});

test("cursor never moves backwards", () => {
  const merged = withCalendarRemote({ ...empty(), cursor: "2026-11-30T12:00:00+00:00" }, [
    remote("tt1", 1, "2026-11-29T12:00:00+00:00")
  ]);
  assert.equal(merged.cursor, "2026-11-30T12:00:00+00:00");
});

test("prune drops stale untracked rows and their retries", () => {
  const snapshot = {
    ...empty(),
    series: [
      row("tracked", { fetchedAt: now - CALENDAR_STALE_MS - 1 }),
      row("fresh", { fetchedAt: now }),
      row("stale", { fetchedAt: now - CALENDAR_STALE_MS - 1 })
    ],
    pending: ["stale", "fresh"],
    retries: { gone: { failures: 1, retryAt: now } }
  };
  const pruned = prunedCalendarSnapshot(snapshot, new Set(["tracked"]), now);
  assert.deepEqual(
    pruned.series.map((entry) => entry.contentId),
    ["tracked", "fresh"]
  );
  assert.deepEqual(pruned.pending, ["fresh"]);
  assert.deepEqual(pruned.retries, {});
});

test("prune returns the same snapshot when nothing changes", () => {
  const snapshot = { ...empty(), series: [row("tt1", { fetchedAt: now })] };
  assert.equal(prunedCalendarSnapshot(snapshot, new Set(["tt1"]), now), snapshot);
});

test("pull since overlaps the cursor", () => {
  assert.equal(calendarPullSince("2026-11-30T10:00:00+00:00"), "2026-11-30T09:58:00Z");
  assert.equal(calendarPullSince(null), null);
  assert.equal(calendarPullSince("garbage"), null);
});
