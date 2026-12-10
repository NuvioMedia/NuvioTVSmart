import assert from "node:assert/strict";
import test from "node:test";
import {
  CALENDAR_AFTER_AIR_MS,
  CALENDAR_AIRING_RECHECK_MS,
  CALENDAR_ENDED_RECHECK_MS,
  CALENDAR_IDLE_RECHECK_MS,
  CALENDAR_MAX_EPISODES,
  CALENDAR_MAX_WAIT_MS,
  CALENDAR_STALE_MS,
  calendarRetryAt,
  isCalendarDue,
  isCalendarStale,
  nextCalendarRefreshAt,
  trimCalendarEpisodes
} from "./calendarPolicy.js";

const now = Date.parse("2026-11-30T12:00:00Z");
const hour = 3_600_000;
const day = 24 * hour;
const iso = (value) => new Date(value).toISOString();
const episode = (number, released, videoId = `tt1:1:${number}`) => ({
  videoId,
  season: 1,
  episode: number,
  released
});
const series = (overrides = {}) => ({
  contentId: "tt1",
  contentType: "series",
  name: "Show",
  fetchedAt: now,
  nextRefreshAt: now,
  ...overrides
});

test("trim keeps the recent window sorted and drops older episodes", () => {
  const trimmed = trimCalendarEpisodes(
    [
      episode(3, "2026-12-10T02:00:00Z"),
      episode(1, "2026-09-01T02:00:00Z"),
      episode(2, "2026-11-20T02:00:00Z"),
      episode(4, "not a date")
    ],
    now
  );
  assert.deepEqual(
    trimmed.map((entry) => entry.episode),
    [2, 3]
  );
});

test("trim removes duplicate season and episode numbers", () => {
  const trimmed = trimCalendarEpisodes(
    [episode(1, "2026-12-02T02:00:00Z", "late"), episode(1, "2026-12-01T02:00:00Z", "early")],
    now
  );
  assert.deepEqual(
    trimmed.map((entry) => entry.videoId),
    ["early"]
  );
});

test("trim caps the episode count", () => {
  const many = Array.from({ length: 200 }, (_, index) =>
    episode(index + 1, iso(now + (index + 1) * hour))
  );
  const trimmed = trimCalendarEpisodes(many, now);
  assert.equal(trimmed.length, CALENDAR_MAX_EPISODES);
  assert.equal(trimmed[0].episode, 1);
});

test("trim keeps episodes from the start of last month", () => {
  assert.deepEqual(
    trimCalendarEpisodes([episode(1, "2026-10-01T02:00:00Z")], now).map((entry) => entry.episode),
    [1]
  );
});

test("trim judges the window edge by the exact instant", () => {
  const trimmed = trimCalendarEpisodes(
    [
      episode(1, "2026-09-28T23:00:00Z"),
      episode(2, "2026-09-29T03:00:00-10:00"),
      episode(3, "2026-09-27")
    ],
    now
  );
  assert.deepEqual(
    trimmed.map((entry) => entry.episode),
    [2]
  );
});

test("trim splits the cap between aired and upcoming episodes", () => {
  const aired = Array.from({ length: 80 }, (_, index) =>
    episode(index + 1, iso(now - (80 - index) * hour))
  );
  const upcoming = Array.from({ length: 80 }, (_, index) =>
    episode(81 + index, iso(now + (index + 1) * hour))
  );
  const trimmed = trimCalendarEpisodes([...aired, ...upcoming], now);
  assert.deepEqual(
    trimmed.map((entry) => entry.episode),
    Array.from({ length: 60 }, (_, index) => 51 + index)
  );
});

test("trim gives unused room to the busier side", () => {
  const aired = (count) =>
    Array.from({ length: count }, (_, index) =>
      episode(index + 1, iso(now - (count - index) * hour))
    );
  const upcoming = (count, from) =>
    Array.from({ length: count }, (_, index) =>
      episode(from + index, iso(now + (index + 1) * hour))
    );

  const mostlyUpcoming = trimCalendarEpisodes([...aired(5), ...upcoming(100, 6)], now);
  const mostlyAired = trimCalendarEpisodes([...aired(100), ...upcoming(2, 101)], now);

  assert.deepEqual(
    mostlyUpcoming.map((entry) => entry.episode),
    Array.from({ length: 60 }, (_, index) => 1 + index)
  );
  assert.deepEqual(
    mostlyAired.map((entry) => entry.episode),
    Array.from({ length: 60 }, (_, index) => 43 + index)
  );
});

test("date only releases are kept", () => {
  assert.equal(trimCalendarEpisodes([episode(1, "2026-12-03")], now).length, 1);
});

test("next refresh is shortly after the next episode airs", () => {
  const airsAt = now + 2 * day;
  assert.equal(
    nextCalendarRefreshAt([episode(1, iso(airsAt))], now),
    airsAt + CALENDAR_AFTER_AIR_MS
  );
});

test("a far upcoming episode is rechecked within a week", () => {
  assert.equal(
    nextCalendarRefreshAt([episode(1, "2027-03-01T02:00:00Z")], now),
    now + CALENDAR_MAX_WAIT_MS
  );
});

test("a show that just aired with nothing announced is rechecked soon", () => {
  assert.equal(
    nextCalendarRefreshAt([episode(1, iso(now - 3 * day))], now),
    now + CALENDAR_AIRING_RECHECK_MS
  );
});

test("a show that aired weeks ago is rechecked weekly", () => {
  assert.equal(
    nextCalendarRefreshAt([episode(1, iso(now - 30 * day))], now),
    now + CALENDAR_MAX_WAIT_MS
  );
});

test("a show with no recent episodes waits longest", () => {
  assert.equal(nextCalendarRefreshAt([], now), now + CALENDAR_IDLE_RECHECK_MS);
});

test("an ended show is rechecked monthly", () => {
  assert.equal(nextCalendarRefreshAt([], now, true), now + CALENDAR_ENDED_RECHECK_MS);
});

test("retries back off and cap at a day", () => {
  assert.equal(calendarRetryAt(1, now), now + 30 * 60_000);
  assert.equal(calendarRetryAt(2, now), now + 60 * 60_000);
  assert.equal(calendarRetryAt(4, now), now + 4 * hour);
  assert.equal(calendarRetryAt(20, now), now + day);
});

test("due rules respect refresh time and retry time", () => {
  const fresh = series({ nextRefreshAt: now + hour });
  const expired = series({ nextRefreshAt: now - 1 });

  assert.equal(isCalendarDue(null, null, now), true);
  assert.equal(isCalendarDue(fresh, null, now), false);
  assert.equal(isCalendarDue(expired, null, now), true);
  assert.equal(isCalendarDue(expired, now + hour, now), false);
  assert.equal(isCalendarDue(expired, now - 1, now), true);
  assert.equal(isCalendarDue(null, now + hour, now), false);
});

test("rows are stale after sixty days without a fetch", () => {
  assert.equal(isCalendarStale(series({ fetchedAt: now - CALENDAR_STALE_MS - 1 }), now), true);
  assert.equal(isCalendarStale(series({ fetchedAt: now - day }), now), false);
});
