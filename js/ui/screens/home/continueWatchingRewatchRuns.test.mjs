import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRewatchRunPositions,
  optimisticRewatchRunForContinueWatchingItem
} from "./continueWatchingRewatchRuns.js";
import { shouldAskToStartSimklRewatch } from "../../../data/repository/simklRewatchMode.js";

const run = (overrides = {}) => ({
  contentId: "tt100",
  matchKeys: ["tt100", "tmdb:100"],
  seasonNumber: 1,
  episodeNumber: 2,
  markedAtEpochMs: 5000,
  ...overrides
});
const seed = (overrides = {}) => ({
  contentId: "tt100",
  contentType: "series",
  season: 1,
  episode: 10,
  videoId: "tt100:1:10",
  positionMs: 100,
  durationMs: 100,
  updatedAt: 1000,
  ...overrides
});

test("rewatch run moves a newer series seed onto the run position", () => {
  const moved = applyRewatchRunPositions([seed()], [run()]);
  assert.equal(moved.length, 1);
  assert.equal(moved[0].season, 1);
  assert.equal(moved[0].episode, 2);
  assert.equal(moved[0].updatedAt, 5000);
  assert.equal(moved[0].videoId, "");
  assert.equal(moved[0].simklRewatchRun, true);
});

test("rewatch run does not move a newer canonical watch", () => {
  const moved = applyRewatchRunPositions(
    [seed({ updatedAt: 9000, episode: 4 })],
    [run({ markedAtEpochMs: 5000 })]
  );
  assert.equal(moved[0].episode, 4);
  assert.notEqual(moved[0].simklRewatchRun, true);
});

test("rewatch run adds a seed when the account owns the history", () => {
  const seeds = applyRewatchRunPositions(
    [],
    [run({ contentId: "tt200", matchKeys: ["tt200"], markedAtEpochMs: 6000 })]
  );
  assert.equal(seeds.length, 1);
  assert.equal(seeds[0].contentId, "tt200");
  assert.equal(seeds[0].season, 1);
  assert.equal(seeds[0].episode, 2);
  assert.equal(seeds[0].updatedAt, 6000);
  assert.equal(seeds[0].simklRewatchRun, true);
});

test("rewatch matches seeds by alternate ids and respects the days cutoff", () => {
  const moved = applyRewatchRunPositions([seed({ contentId: "tmdb:100" })], [run()]);
  assert.equal(moved[0].episode, 2);
  const skipped = applyRewatchRunPositions(
    [],
    [run({ contentId: "tt300", matchKeys: [], markedAtEpochMs: 100 })],
    {
      cutoffMs: 200
    }
  );
  assert.equal(skipped.length, 0);
});

test("semi-automatic rewatch question skips playback above the completion bar", () => {
  const priorWatch = { wasWatched: true, watchedAtEpochMs: Date.now() - 72 * 3600 * 1000 };
  const base = {
    mode: "SEMI_AUTOMATIC",
    accountType: "pro",
    priorWatch,
    nowEpochMs: Date.now()
  };
  assert.equal(shouldAskToStartSimklRewatch({ ...base, progressPercent: 79 }), true);
  assert.equal(shouldAskToStartSimklRewatch({ ...base, progressPercent: 80 }), false);
});

test("Continue Watching mark advances the run card optimistically", () => {
  const accountRun = {
    contentId: "tt100",
    matchKeys: ["tt100", "tmdb:100"],
    seasonNumber: 1,
    episodeNumber: 2,
    markedAtEpochMs: 3000
  };
  const nextUpCard = {
    contentId: "tt100",
    contentType: "series",
    isNextUp: true,
    seedSeason: 1,
    seedEpisode: 2,
    season: 1,
    episode: 3
  };
  const advanced = optimisticRewatchRunForContinueWatchingItem(nextUpCard, [accountRun], [], 9000);
  assert.equal(advanced.seasonNumber, 1);
  assert.equal(advanced.episodeNumber, 3);
  assert.equal(advanced.markedAtEpochMs, 9000);

  const notRunCard = optimisticRewatchRunForContinueWatchingItem(
    { ...nextUpCard, seedEpisode: 1 },
    [accountRun],
    [],
    9000
  );
  assert.equal(notRunCard, null);

  const inProgress = optimisticRewatchRunForContinueWatchingItem(
    { contentId: "tt100", contentType: "series", season: 1, episode: 3 },
    [accountRun],
    [],
    9000
  );
  assert.equal(inProgress.episodeNumber, 3);

  const flatAnime = optimisticRewatchRunForContinueWatchingItem(
    { contentId: "tt100", contentType: "series", season: 0, episode: 5 },
    [{ ...accountRun, seasonNumber: 0, episodeNumber: 4 }],
    [],
    9000
  );
  assert.equal(flatAnime.seasonNumber, 0);
  assert.equal(flatAnime.episodeNumber, 5);
});
