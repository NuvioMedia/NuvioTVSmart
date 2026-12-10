import assert from "node:assert/strict";
import test from "node:test";
import {
  CALENDAR_FUTURE_DAYS,
  CALENDAR_GRID_CELLS,
  CALENDAR_PAST_DAYS,
  buildCalendarDays,
  buildMonthGrid,
  calendarFocusDayIndex,
  calendarItemKey,
  calendarWatchedKeys,
  firstDayOfWeekForLocale
} from "./calendarDays.js";
import { addLocalDays, localDateKey } from "../util/episodeReleaseDate.js";

const now = Date.parse("2026-11-30T12:00:00Z");
const today = new Date(2026, 10, 30);
const from = addLocalDays(today, -CALENDAR_PAST_DAYS);
const to = addLocalDays(today, CALENDAR_FUTURE_DAYS);
const format = (date) => localDateKey(date);
const episode = (number, released, overrides = {}) => ({
  videoId: `tt1:1:${number}`,
  season: 1,
  episode: number,
  released,
  ...overrides
});
const series = (id, name, episodes, overrides = {}) => ({
  contentId: id,
  contentType: "series",
  name,
  episodes,
  fetchedAt: now,
  nextRefreshAt: now,
  ...overrides
});
const daysOf = (entries, options = {}) =>
  buildCalendarDays({ series: entries, now, from, to, formatAirDate: format, ...options });

test("episodes are grouped by local day and sorted by air time", () => {
  const days = daysOf([
    series("tt-b", "Bravo", [
      episode(1, "2026-12-01T20:00:00Z"),
      { ...episode(2, "2026-12-02T20:00:00Z"), videoId: "tt-b:1:2" }
    ]),
    series("tt-a", "Alpha", [{ ...episode(5, "2026-12-01T18:00:00Z"), videoId: "tt-a:1:5" }])
  ]);
  assert.deepEqual(
    days.map((day) => localDateKey(day.date)),
    ["2026-12-01", "2026-12-02"]
  );
  assert.deepEqual(
    days[0].items.map((item) => item.name),
    ["Alpha", "Bravo"]
  );
});

test("date only releases keep their calendar date", () => {
  const days = daysOf([series("tt1", "Show", [episode(1, "2026-12-03")])]);
  assert.equal(localDateKey(days[0].date), "2026-12-03");
});

test("offset and zoneless timestamps keep the shared parser rules", () => {
  const days = daysOf([
    series("tt1", "Show", [
      episode(1, "2026-12-01T23:30:00-05:00"),
      { ...episode(2, "2026-12-05T20:00:00"), videoId: "tt1:1:2" },
      { ...episode(3, "Premieres 2026-12-08"), videoId: "tt1:1:3" }
    ])
  ]);
  const expected = [
    localDateKey(new Date("2026-12-01T23:30:00-05:00")),
    localDateKey(new Date(2026, 11, 5, 20, 0)),
    "2026-12-08"
  ];
  assert.deepEqual(
    days.map((day) => localDateKey(day.date)),
    expected
  );
});

test("days outside the visible window are left out", () => {
  const days = daysOf([
    series("tt1", "Show", [
      episode(1, "2026-11-22T12:00:00Z"),
      { ...episode(2, "2026-11-23T12:00:00Z"), videoId: "tt1:1:2" },
      { ...episode(3, "2027-03-30T12:00:00Z"), videoId: "tt1:1:3" },
      { ...episode(4, "2027-03-31T12:00:00Z"), videoId: "tt1:1:4" }
    ])
  ]);
  assert.deepEqual(
    days.flatMap((day) => day.items).map((item) => item.episode),
    [2, 3]
  );
});

test("aired episodes carry no air date label", () => {
  const days = daysOf([
    series("tt1", "Show", [
      episode(1, "2026-11-29T12:00:00Z"),
      { ...episode(2, "2026-12-10T12:00:00Z"), videoId: "tt1:1:2" }
    ])
  ]);
  const aired = days[0].items[0];
  const upcoming = days[1].items[0];
  assert.equal(aired.hasAired, true);
  assert.equal(aired.airDateLabel, null);
  assert.equal(upcoming.hasAired, false);
  assert.equal(upcoming.airDateLabel, "2026-12-10");
  assert.equal(upcoming.videoId, "tt1:1:2");
  assert.equal(upcoming.releaseTimestamp, Date.parse("2026-12-10T12:00:00Z"));
});

test("the first episode of a series is a premiere and of a later season a new season", () => {
  const days = daysOf([
    series("tt1", "Show", [
      episode(1, "2026-12-01T12:00:00Z"),
      { ...episode(2, "2026-12-08T12:00:00Z"), videoId: "tt1:1:2" }
    ]),
    series("tt2", "Returning", [
      { videoId: "tt2:3:1", season: 3, episode: 1, released: "2026-11-29T12:00:00Z" },
      { videoId: "tt2:4:1", season: 4, episode: 1, released: "2026-12-20T12:00:00Z" }
    ])
  ]);
  const byVideo = Object.fromEntries(
    days.flatMap((day) => day.items).map((item) => [item.videoId, item])
  );
  assert.equal(byVideo["tt1:1:1"].isPremiere, true);
  assert.equal(byVideo["tt1:1:2"].isPremiere, false);
  assert.equal(byVideo["tt1:1:2"].isNewSeasonRelease, false);
  const airedSeason = byVideo["tt2:3:1"];
  assert.equal(airedSeason.isNewSeasonRelease, true);
  assert.equal(airedSeason.isReleaseAlert, true);
  assert.equal(airedSeason.isPremiere, false);
  const upcomingSeason = byVideo["tt2:4:1"];
  assert.equal(upcomingSeason.isNewSeasonRelease, true);
  assert.equal(upcomingSeason.isReleaseAlert, false);
});

test("month grid starts on the locale's first weekday and always has six weeks", () => {
  const mondayFirst = buildMonthGrid({
    monthKey: "2026-12",
    firstDayOfWeek: 1,
    today,
    daysByDate: new Map()
  });
  const sundayFirst = buildMonthGrid({
    monthKey: "2026-12",
    firstDayOfWeek: 0,
    today,
    daysByDate: new Map()
  });
  assert.equal(mondayFirst.length, CALENDAR_GRID_CELLS);
  assert.equal(localDateKey(mondayFirst[0].date), "2026-11-30");
  assert.equal(localDateKey(mondayFirst[CALENDAR_GRID_CELLS - 1].date), "2027-01-10");
  assert.equal(localDateKey(sundayFirst[0].date), "2026-11-29");
  assert.equal(mondayFirst[0].inMonth, false);
  assert.equal(mondayFirst[0].isToday, true);
  assert.equal(mondayFirst.filter((cell) => cell.inMonth).length, 31);
});

test("month grid cells show up to three shows and count the rest", () => {
  const dateKey = "2026-12-02";
  const day = { date: new Date(2026, 11, 2), items: [] };
  for (const id of ["tt-a", "tt-b", "tt-c", "tt-d", "tt-e"]) {
    day.items.push({
      contentId: id,
      videoId: `${id}:1:1`,
      poster: `${id}.jpg`,
      season: 1,
      episode: 1
    });
  }
  day.items.push({
    contentId: "tt-a",
    videoId: "tt-a:1:2",
    poster: "tt-a.jpg",
    season: 1,
    episode: 2
  });
  const grid = buildMonthGrid({
    monthKey: "2026-12",
    firstDayOfWeek: 1,
    today,
    daysByDate: new Map([[dateKey, day]])
  });
  const cell = grid.find((entry) => localDateKey(entry.date) === dateKey);
  assert.equal(cell.day.items.length, 6);
  assert.deepEqual(cell.artwork, ["tt-a.jpg", "tt-b.jpg", "tt-c.jpg"]);
  assert.equal(cell.overflow, 2);
});

test("focus goes to today or the next day with episodes", () => {
  const days = [
    { date: new Date(2026, 10, 28), items: [] },
    { date: new Date(2026, 11, 2), items: [] }
  ];
  assert.equal(calendarFocusDayIndex(days, today), 1);
  assert.equal(calendarFocusDayIndex(days, new Date(2026, 11, 9)), 1);
  assert.equal(calendarFocusDayIndex([], today), 0);
});

test("the same episode from sibling entries is shown once", () => {
  const days = daysOf([
    series("mal:2", "Show", [{ ...episode(5, "2026-12-01T18:00:00Z"), videoId: "mal:2:1:5" }]),
    series("mal:1", "Show", [{ ...episode(5, "2026-12-01T18:00:00Z"), videoId: "mal:1:1:5" }]),
    series("mal:3", "Other", [{ ...episode(5, "2026-12-01T18:00:00Z"), videoId: "mal:3:1:5" }])
  ]);
  assert.deepEqual(
    days.flatMap((day) => day.items).map((item) => item.contentId),
    ["mal:3", "mal:2"]
  );
});

test("watched episodes are found through sibling ids", () => {
  const days = [
    {
      date: new Date(2026, 10, 25),
      items: [daysOf([series("tt1", "Show", [episode(1, "2026-11-25T18:00:00Z")])])[0].items[0]]
    },
    {
      date: new Date(2026, 10, 27),
      items: [
        daysOf([
          series("kitsu:9", "Anime", [
            { videoId: "tt1:1:3", season: 1, episode: 3, released: "2026-11-27T18:00:00Z" }
          ])
        ])[0].items[0]
      ]
    }
  ];
  const watched = calendarWatchedKeys(
    days,
    { tt1: new Set(["1:1"]), tt9: new Set(["1:3"]) },
    { "kitsu:9": ["tt9"] }
  );
  assert.deepEqual(
    [...watched].sort(),
    [
      calendarItemKey({ contentId: "kitsu:9", videoId: "tt1:1:3" }),
      calendarItemKey({ contentId: "tt1", videoId: "tt1:1:1" })
    ].sort()
  );
  assert.equal(calendarWatchedKeys(days, {}, {}).size, 0);
});

test("week start falls back to common CLDR regions", () => {
  assert.equal(firstDayOfWeekForLocale("en-US"), 0);
  assert.equal(firstDayOfWeekForLocale("it-IT"), 1);
  assert.equal(firstDayOfWeekForLocale("ar-SA"), 6);
});
