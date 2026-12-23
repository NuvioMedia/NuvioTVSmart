import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { shouldKeepNextUpForAiringSetting } = await import("./nextUpAiringVisibility.js");
const { isNextUpEpisodeUnaired } =
  await import("./homeScreenHelpers-07-map-absolute-watched-episode-keys.js");

test("an unaired next up episode is hidden when the setting is off", () => {
  const item = { isNextUp: true, hasAired: false };
  assert.equal(shouldKeepNextUpForAiringSetting(item, false), false);
  assert.equal(shouldKeepNextUpForAiringSetting(item, true), true);
});

test("an aired next up episode stays visible either way", () => {
  const item = { isNextUp: true, hasAired: true };
  assert.equal(shouldKeepNextUpForAiringSetting(item, false), true);
  assert.equal(shouldKeepNextUpForAiringSetting(item, true), true);
});

test("in progress items are never filtered by the setting", () => {
  const item = { isNextUp: false, hasAired: false };
  assert.equal(shouldKeepNextUpForAiringSetting(item, false), true);
});

test("a next up episode without a release flag stays visible", () => {
  const item = { isNextUp: true };
  assert.equal(shouldKeepNextUpForAiringSetting(item, false), true);
});

test("with unaired episodes hidden a plain date counts from the viewer's own midnight", () => {
  const previousZone = process.env.TZ;
  try {
    const cases = [
      // zone, now, released, unaired
      ["America/New_York", "2026-12-23T01:00:00Z", "2026-12-23", true],
      ["America/New_York", "2026-12-23T05:00:00Z", "2026-12-23", false],
      ["Asia/Tokyo", "2026-12-22T15:30:00Z", "2026-12-23", false],
      ["Asia/Tokyo", "2026-12-22T14:30:00Z", "2026-12-23", true],
      ["Europe/Rome", "2026-12-23T19:59:00Z", "2026-12-23T20:00:00Z", true],
      ["Europe/Rome", "2026-12-23T20:00:00Z", "2026-12-23T20:00:00.000Z", false],
      ["Europe/Rome", "2026-12-23T20:00:00Z", "2026-12-24T00:00:00.000Z", true],
      ["Europe/Rome", "2026-12-23T20:00:00Z", "", true]
    ];
    for (const [zone, now, released, unaired] of cases) {
      process.env.TZ = zone;
      assert.equal(isNextUpEpisodeUnaired(released, Date.parse(now)), unaired, `${zone} ${now}`);
    }
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test("a restored card is checked again by its date, not by its stored flag", () => {
  const card = { isNextUp: true, hasAired: true, released: "2999-01-01" };
  assert.equal(shouldKeepNextUpForAiringSetting(card, false), false);
  assert.equal(
    shouldKeepNextUpForAiringSetting({ ...card, hasAired: false, released: "2020-01-01" }, false),
    true
  );
});
