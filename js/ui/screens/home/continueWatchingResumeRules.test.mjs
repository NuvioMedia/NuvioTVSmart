import assert from "node:assert/strict";
import test from "node:test";
import {
  collectCompletedEpisodeSeeds,
  isActiveSeriesResume
} from "./continueWatchingResumeRules.js";

const resume = {
  contentId: "tt1",
  contentType: "series",
  season: 1,
  episode: 5,
  positionMs: 600000,
  durationMs: 2400000,
  updatedAt: 1000
};
const watched = (season, episode, watchedAt) => ({
  contentId: "tt1",
  contentType: "series",
  season,
  episode,
  watchedAt
});

test("a resume completed later is stale", () => {
  const seeds = collectCompletedEpisodeSeeds([], [watched(1, 5, 2000)]);
  assert.equal(isActiveSeriesResume(resume, seeds, true), false);
  assert.equal(isActiveSeriesResume(resume, seeds, false), false);
});

test("rewatching an earlier episode keeps the resume only with next up from furthest on", () => {
  const seeds = collectCompletedEpisodeSeeds([], [watched(1, 2, 2000)]);
  assert.equal(isActiveSeriesResume(resume, seeds, true), true);
  assert.equal(isActiveSeriesResume(resume, seeds, false), false);
});

test("completions before the resume and rows without a watch time do not count", () => {
  const seeds = collectCompletedEpisodeSeeds([], [watched(1, 6, 500), watched(1, 7, 0)]);
  assert.equal(isActiveSeriesResume(resume, seeds, false), true);
  assert.equal(isActiveSeriesResume({ ...resume, contentType: "movie" }, seeds, false), true);
});
