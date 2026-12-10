import assert from "node:assert/strict";
import test from "node:test";
import { decodeCalendarSeries, encodeCalendarSeries } from "./calendarSyncService.js";

const series = {
  contentId: "tt1",
  contentType: "series",
  name: "Show",
  poster: "p.jpg",
  background: null,
  logo: null,
  episodes: [
    {
      videoId: "tt1:1:1",
      season: 1,
      episode: 1,
      title: "Pilot",
      released: "2026-12-01T20:00:00Z",
      thumbnail: "t.jpg"
    },
    { videoId: "tt1:0:1", season: 0, episode: 1, released: "2026-01-01" }
  ],
  fetchedAt: 100,
  nextRefreshAt: 200
};

test("calendar rows use the Android snake_case wire shape", () => {
  const row = encodeCalendarSeries(series);
  assert.deepEqual(row, {
    content_id: "tt1",
    content_type: "series",
    name: "Show",
    poster: "p.jpg",
    episodes: [
      {
        video_id: "tt1:1:1",
        season: 1,
        episode: 1,
        released: "2026-12-01T20:00:00Z",
        title: "Pilot",
        thumbnail: "t.jpg"
      }
    ],
    fetched_at: 100,
    next_refresh_at: 200
  });
});

test("remote rows decode into the calendar snapshot shape", () => {
  const decoded = decodeCalendarSeries({
    content_id: "tt1",
    content_type: "series",
    name: "Show",
    episodes: [{ video_id: "tt1:1:1", season: 1, episode: 1, released: "2026-12-01" }],
    fetched_at: 100,
    next_refresh_at: 200,
    updated_at: "2026-11-30T10:00:00+00:00"
  });
  assert.equal(decoded.contentId, "tt1");
  assert.equal(decoded.episodes[0].videoId, "tt1:1:1");
  assert.equal(decoded.updatedAt, "2026-11-30T10:00:00+00:00");
});
