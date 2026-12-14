// Port of Android TraktEpisodeAirDateMappingTest.
import assert from "node:assert/strict";
import test from "node:test";
import {
  parseEpisodeAiredAtMs,
  remapEpisodeByTitleOrIndex,
  reverseRemapEpisodeByTitleOrIndex
} from "./episodeMapping.js";

const hour = 60 * 60 * 1000;
const week = 7 * 24 * hour;
const start = 1365948900000;
const entry = (season, episode, airedAtMs = null) => ({
  season,
  episode,
  title: null,
  videoId: null,
  airedAtMs
});

function weekly(seasons, { absoluteNumbers = false, skip = new Set(), offsetMs = 0 } = {}) {
  let absolute = 0;
  let slot = 0;
  const entries = [];
  seasons.forEach((count, seasonIndex) => {
    let inSeason = 0;
    while (inSeason < count) {
      slot += 1;
      if (skip.has(slot)) continue;
      absolute += 1;
      inSeason += 1;
      entries.push(
        entry(
          seasonIndex + 1,
          absoluteNumbers ? absolute : inSeason,
          start + slot * week + offsetMs
        )
      );
    }
  });
  return entries;
}

test("an episode only the target has no longer shifts the later ones", () => {
  const addon = weekly([8, 12], { skip: new Set([10]), offsetMs: 4 * hour });
  const trakt = weekly([20], { absoluteNumbers: true });
  const mapped = remapEpisodeByTitleOrIndex({
    requestedSeason: 2,
    requestedEpisode: 5,
    addonEpisodes: addon,
    providerEpisodes: trakt
  });
  assert.deepEqual(mapped, entry(1, 14, trakt[13].airedAtMs));
});

test("an episode without a date counts from the nearest dated one", () => {
  const addon = weekly([8, 12], { skip: new Set([10]) }).map((item) =>
    item.season === 2 && item.episode === 7 ? { ...item, airedAtMs: null } : item
  );
  const trakt = weekly([20], { absoluteNumbers: true });
  const mapped = remapEpisodeByTitleOrIndex({
    requestedSeason: 2,
    requestedEpisode: 7,
    addonEpisodes: addon,
    providerEpisodes: trakt
  });
  assert.equal(mapped?.episode, 16);
});

test("reading back maps the same way", () => {
  const addon = weekly([8, 12], { skip: new Set([10]), offsetMs: -30 * hour });
  const trakt = weekly([20], { absoluteNumbers: true });
  const mapped = reverseRemapEpisodeByTitleOrIndex({
    requestedSeason: 1,
    requestedEpisode: 14,
    addonEpisodes: addon,
    providerEpisodes: trakt
  });
  assert.equal(mapped?.season, 2);
  assert.equal(mapped?.episode, 5);
});

test("a lone date that disagrees with its neighbours is ignored", () => {
  const trakt = weekly([10], { absoluteNumbers: true });
  const addon = weekly([10]).map((item, index) =>
    index === 3
      ? { ...item, airedAtMs: trakt[4].airedAtMs }
      : index === 4
        ? { ...item, airedAtMs: null }
        : item
  );
  const mapped = remapEpisodeByTitleOrIndex({
    requestedSeason: 1,
    requestedEpisode: 4,
    addonEpisodes: addon,
    providerEpisodes: trakt
  });
  assert.equal(mapped?.episode, 4);
});

test("daily episodes are too close to tell apart and fall back", () => {
  const day = 24 * hour;
  const range = (count) => Array.from({ length: count }, (_, index) => index + 1);
  const addon = [
    ...range(30).map((n) => entry(1, n, start + n * day)),
    ...range(30).map((n) => entry(2, n, start + (30 + n) * day))
  ];
  const trakt = [
    ...range(28).map((n) => entry(1, n, start + n * day)),
    ...range(30).map((n) => entry(2, n, start + (30 + n) * day))
  ];
  const mapped = remapEpisodeByTitleOrIndex({
    requestedSeason: 2,
    requestedEpisode: 10,
    addonEpisodes: addon,
    providerEpisodes: trakt,
    preferSameNumberOverIndex: true
  });
  assert.equal(mapped?.season, 2);
  assert.equal(mapped?.episode, 10);
});

test("air dates are read from instants and plain dates", () => {
  assert.equal(parseEpisodeAiredAtMs("2013-04-14T14:15:00.000Z"), 1365948900000);
  assert.equal(parseEpisodeAiredAtMs("2013-04-14"), 1365897600000);
  assert.equal(parseEpisodeAiredAtMs("soon"), null);
});
