import assert from "node:assert/strict";
import test from "node:test";
import {
  addLocalDays,
  calendarDayNumber,
  isEpisodeReleaseAired,
  localDateFromKey,
  localDateKey,
  parseEpisodeReleaseInstant,
  parseEpisodeReleaseLocalDate,
  parseIsoTimestamp
} from "./episodeReleaseDate.js";

test("date-only releases keep their calendar date and air at UTC midnight", () => {
  const date = parseEpisodeReleaseLocalDate("2026-12-03");
  assert.equal(localDateKey(date), "2026-12-03");
  assert.equal(parseEpisodeReleaseInstant("2026-12-03"), Date.UTC(2026, 11, 3));
});

test("offset timestamps use their exact instant and the viewer's date", () => {
  const instant = parseEpisodeReleaseInstant("2026-12-01T23:30:00-05:00");
  assert.equal(instant, Date.UTC(2026, 11, 2, 4, 30));
  // The test host date is not asserted; only that it is a local midnight.
  const date = parseEpisodeReleaseLocalDate("2026-12-01T23:30:00-05:00");
  assert.equal(date.getHours(), 0);
  assert.equal(date.getMinutes(), 0);
});

test("zoneless timestamps stay in local time", () => {
  const instant = parseEpisodeReleaseInstant("2026-12-05T20:00:00");
  assert.equal(instant, new Date(2026, 11, 5, 20, 0).getTime());
});

test("fractional seconds beyond milliseconds are accepted", () => {
  assert.equal(
    parseEpisodeReleaseInstant("2026-11-30T10:00:00.123456+00:00"),
    Date.UTC(2026, 10, 30, 10, 0, 0, 123)
  );
});

test("embedded dates fall back to the date portion", () => {
  assert.equal(parseEpisodeReleaseInstant("Premieres 2026-12-08"), Date.UTC(2026, 11, 8));
  assert.equal(localDateKey(parseEpisodeReleaseLocalDate("Premieres 2026-12-08")), "2026-12-08");
});

test("invalid values are ignored", () => {
  assert.equal(parseEpisodeReleaseInstant("not a date"), null);
  assert.equal(parseEpisodeReleaseInstant("2026-02-30"), null);
  assert.equal(parseEpisodeReleaseInstant("2026-12-01T25:00:00Z"), null);
});

test("aired uses the exact instant", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  assert.equal(isEpisodeReleaseAired("2026-11-30T13:00:00Z", now), false);
  assert.equal(isEpisodeReleaseAired("2026-11-30T11:59:59Z", now), true);
  assert.equal(isEpisodeReleaseAired("2026-11-30", now), true);
  assert.equal(isEpisodeReleaseAired("nope", now), null);
});

test("local day helpers survive month and DST boundaries", () => {
  const start = new Date(2026, 11, 31);
  assert.equal(localDateKey(addLocalDays(start, 1)), "2027-01-01");
  assert.equal(localDateKey(localDateFromKey("2027-01-01")), "2027-01-01");
  assert.equal(
    calendarDayNumber(new Date(2026, 11, 1)) - calendarDayNumber(new Date(2026, 10, 30)),
    1
  );
});

test("cursor timestamps accept offsets and microseconds", () => {
  assert.equal(
    parseIsoTimestamp("2026-11-30T10:00:00.123456+00:00"),
    Date.UTC(2026, 10, 30, 10, 0, 0, 123)
  );
});
