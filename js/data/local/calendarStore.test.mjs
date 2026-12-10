import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};

const { CalendarStore, CALENDAR_STORE_KEY } = await import("./calendarStore.js");

const snapshot = () => ({
  series: [
    {
      contentId: "tt1",
      contentType: "series",
      name: "Show",
      poster: "p.jpg",
      episodes: [
        {
          videoId: "tt1:1:1",
          season: 1,
          episode: 1,
          title: "Pilot",
          released: "2026-12-01T20:00:00Z",
          thumbnail: "t.jpg"
        }
      ],
      fetchedAt: 100,
      nextRefreshAt: 200
    }
  ],
  cursor: "2026-11-30T10:00:00+00:00",
  pending: ["tt1"],
  retries: { tt2: { failures: 2, retryAt: 300 } }
});

test("an empty scope reads as an empty snapshot", () => {
  storage.clear();
  assert.deepEqual(CalendarStore.read("local_p1"), {
    series: [],
    cursor: null,
    pending: [],
    retries: {}
  });
});

test("snapshots round trip per account and profile", () => {
  storage.clear();
  CalendarStore.write("user-a_p1", snapshot());
  CalendarStore.write("user-a_p2", { series: [], cursor: null, pending: [], retries: {} });

  const read = CalendarStore.read("user-a_p1");
  assert.equal(read.series[0].contentId, "tt1");
  assert.equal(read.series[0].episodes[0].title, "Pilot");
  assert.equal(read.cursor, "2026-11-30T10:00:00+00:00");
  assert.deepEqual(read.pending, ["tt1"]);
  assert.deepEqual(read.retries, { tt2: { failures: 2, retryAt: 300 } });
  assert.deepEqual(CalendarStore.read("user-a_p2").series, []);
});

test("expireAll asks for every row again and clears retries", () => {
  storage.clear();
  CalendarStore.write("local_p1", snapshot());
  CalendarStore.expireAll("local_p1");
  const read = CalendarStore.read("local_p1");
  assert.equal(read.series[0].nextRefreshAt, 0);
  assert.deepEqual(read.retries, {});
  assert.deepEqual(read.pending, ["tt1"]);
});

test("removing a profile leaves the other scopes intact", () => {
  storage.clear();
  CalendarStore.write("user-a_p1", snapshot());
  CalendarStore.write("user-a_p2", snapshot());
  CalendarStore.removeProfile("2");
  assert.equal(CalendarStore.read("user-a_p1").series.length, 1);
  assert.equal(CalendarStore.read("user-a_p2").series.length, 0);
});

test("corrupt storage is ignored and rewritten on the next save", () => {
  storage.clear();
  storage.set(CALENDAR_STORE_KEY, "{not json");
  assert.deepEqual(CalendarStore.read("local_p1").series, []);
  CalendarStore.write("local_p1", snapshot());
  assert.equal(CalendarStore.read("local_p1").series.length, 1);
});

test("the oldest scopes are trimmed", () => {
  storage.clear();
  const realNow = Date.now;
  let tick = 1000;
  Date.now = () => (tick += 1);
  try {
    for (let index = 0; index < 25; index += 1) {
      CalendarStore.write(`scope${index}_p1`, {
        series: [],
        cursor: null,
        pending: [],
        retries: {}
      });
    }
  } finally {
    Date.now = realNow;
  }
  assert.equal(CalendarStore.read("scope0_p1").series.length, 0);
  const raw = JSON.parse(storage.get(CALENDAR_STORE_KEY));
  assert.equal(Object.keys(raw.scopes).length, 20);
  assert.ok(raw.scopes["scope24_p1"]);
  assert.equal(raw.scopes["scope0_p1"], undefined);
});
