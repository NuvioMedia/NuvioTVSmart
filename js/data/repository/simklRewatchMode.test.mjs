import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

const {
  activeRewatchSessionId,
  deriveSimklRewatchRuns,
  isSimklRewatchPlanEligible,
  mergeRewatchSessions,
  rewatchedCatalogueEpisodesOf,
  shouldAskToStartSimklRewatch,
  shouldRecordSimklRewatchOnMark,
  shouldRecordSimklRewatchOnStop,
  simklCompletionThresholdPercent,
  simklHistoryWrites,
  simklPlaybackHadSession,
  simklRewatchOutcome,
  simklScrobbleQuery,
  mergeOptimisticRewatchRuns,
  accountCaughtUpWithOptimisticRun,
  isRewatchRunCardItem
} = await import("./simklRewatchMode.js");

test("completion threshold maps to Simkl's min_progress and credits override it", () => {
  assert.equal(simklCompletionThresholdPercent(80, null), 80);
  assert.equal(simklCompletionThresholdPercent(90, 85.7), 85);
  assert.equal(simklCompletionThresholdPercent(95, 60), 95);
  assert.equal(simklCompletionThresholdPercent(100, 100), 100);
  assert.deepEqual(simklScrobbleQuery(90, true), {
    min_progress: "90",
    allow_rewatch: "yes"
  });
  assert.deepEqual(simklScrobbleQuery(85, false), { min_progress: "85" });
});

test("rewatch gates follow mode, plan and playback session", () => {
  assert.equal(isSimklRewatchPlanEligible("pro"), true);
  assert.equal(isSimklRewatchPlanEligible("VIP"), true);
  assert.equal(isSimklRewatchPlanEligible("free"), false);
  assert.equal(isSimklRewatchPlanEligible(null), false);
  assert.equal(
    shouldRecordSimklRewatchOnStop({
      mode: "AUTOMATIC",
      accountType: "pro",
      action: "stop",
      progressPercent: 95,
      completionThresholdPercent: 90,
      hasPlaybackSession: true
    }),
    true
  );
  assert.equal(
    shouldRecordSimklRewatchOnStop({
      mode: "AUTOMATIC",
      accountType: "free",
      action: "stop",
      progressPercent: 95,
      completionThresholdPercent: 90,
      hasPlaybackSession: true
    }),
    false
  );
  assert.equal(
    shouldRecordSimklRewatchOnStop({
      mode: "SEMI_AUTOMATIC",
      accountType: "pro",
      action: "stop",
      progressPercent: 95,
      completionThresholdPercent: 90,
      hasPlaybackSession: true
    }),
    false
  );
  assert.equal(
    shouldRecordSimklRewatchOnMark({
      mode: "AUTOMATIC",
      accountType: "vip",
      isRepeatViewing: true
    }),
    true
  );
  assert.equal(
    shouldRecordSimklRewatchOnMark({
      mode: "OFF",
      accountType: "vip",
      isRepeatViewing: true,
      explicitRewatch: true
    }),
    false
  );
  assert.equal(simklPlaybackHadSession(false, 50, 80), true);
  assert.equal(simklPlaybackHadSession(false, 85, 80), false);
  assert.equal(
    shouldAskToStartSimklRewatch({
      mode: "SEMI_AUTOMATIC",
      accountType: "pro",
      priorWatch: { wasWatched: true, watchedAtEpochMs: Date.now() - 49 * 3600 * 1000 },
      nowEpochMs: Date.now()
    }),
    true
  );
});

test("rewatch sessions derive runs and merge by stable item key", () => {
  const session = {
    mediaType: "shows",
    is_rewatch: true,
    rewatch_id: 7,
    rewatch_status: "active",
    last_watched_at: "2026-12-16T10:00:00Z",
    media: { ids: { imdb: "tt1", simkl: 11 }, title: "Show" },
    seasons: [
      {
        number: 1,
        episodes: [
          { number: 1, watched_at: "2026-12-10T10:00:00Z" },
          { number: 2, watched_at: "2026-12-16T10:00:00Z" }
        ]
      }
    ]
  };
  const runs = deriveSimklRewatchRuns([session], true);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].seasonNumber, 1);
  assert.equal(runs[0].episodeNumber, 2);
  assert.equal(Array.from(rewatchedCatalogueEpisodesOf([session], "tt1")).length, 2);
  assert.equal(activeRewatchSessionId([session], { ids: { imdb: "tt1" } }, []), 7);
  const merged = mergeRewatchSessions(
    [{ ...session, rewatch_status: "closed", rewatch_id: 8 }],
    [session]
  );
  assert.equal(merged.length, 0);
  const replaced = mergeRewatchSessions([{ ...session, rewatch_id: 9 }], [session]);
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].rewatch_id, 9);
});

test("optimistic rewatch runs merge over the account and clear once caught up", () => {
  const accountRun = {
    contentId: "tt1",
    matchKeys: ["tt1", "tmdb:1"],
    seasonNumber: 1,
    episodeNumber: 2,
    markedAtEpochMs: 1000
  };
  const optimistic = {
    ...accountRun,
    seasonNumber: 1,
    episodeNumber: 3,
    markedAtEpochMs: 2000
  };
  const merged = mergeOptimisticRewatchRuns([accountRun], [optimistic]);
  assert.equal(merged[0].episodeNumber, 3);
  const added = mergeOptimisticRewatchRuns(
    [],
    [{ ...optimistic, contentId: "tt2", matchKeys: ["tt2"] }]
  );
  assert.equal(added.length, 1);
  assert.equal(added[0].contentId, "tt2");
  assert.equal(accountCaughtUpWithOptimisticRun([accountRun], optimistic), false);
  assert.equal(
    accountCaughtUpWithOptimisticRun([{ ...accountRun, episodeNumber: 3 }], optimistic),
    true
  );
  assert.equal(accountCaughtUpWithOptimisticRun([], optimistic), true);
  assert.equal(
    isRewatchRunCardItem(
      { contentId: "tt1", isNextUp: true, seedSeason: 1, seedEpisode: 2, season: 1, episode: 3 },
      accountRun
    ),
    true
  );
  assert.equal(
    isRewatchRunCardItem(
      { contentId: "tt1", isNextUp: true, seedSeason: 1, seedEpisode: 1, season: 1, episode: 2 },
      accountRun
    ),
    false
  );
});

test("a rewatch counts only when Simkl added the episode", () => {
  const answer = (episodes, rewatch_status) => ({
    added: { episodes, statuses: [{ response: { rewatch_status } }] }
  });
  assert.equal(simklRewatchOutcome(answer(1, "active")), "recorded");
  assert.equal(simklRewatchOutcome(answer(1, "completed")), "recorded");
  // The 2-day gap: refused outright, or echoing the running session without adding anything.
  assert.equal(simklRewatchOutcome(answer(0, "too_soon")), "too_soon");
  assert.equal(simklRewatchOutcome(answer(0, "active")), "not_recorded");
  assert.equal(simklRewatchOutcome(answer(1, "pro_required")), "not_recorded");
  assert.equal(simklRewatchOutcome(null), "not_recorded");
});

test("several marks send only the episodes Simkl lacks, unless they continue a rewatch", () => {
  const mark = (
    episode,
    wasWatched,
    isRewatch = false,
    rewatchId = null,
    contentId = "tt1520211"
  ) => ({
    item: { contentId, season: 1, episode },
    wasWatched,
    isRewatch,
    rewatchId
  });
  const sent = (marks) =>
    simklHistoryWrites(marks).map(({ item, isRewatch }) => [item.episode, isRewatch]);

  assert.deepEqual(sent([mark(1, true), mark(2, true, true), mark(3, false)]), [[3, false]]);
  assert.deepEqual(sent([mark(1, true, true), mark(2, true, true)]), []);
  const running = [mark(1, true, true, 7482), mark(2, true, true, 7482)];
  assert.deepEqual(simklHistoryWrites(running), running);
  assert.deepEqual(sent([mark(1, true, true, 7482), mark(2, false)]), [[2, false]]);
  assert.deepEqual(sent([mark(1, true)]), [[1, false]], "a single mark is always sent");
  assert.deepEqual(
    sent([mark(1, true, true, 7482), mark(1, false, false, null, "tt2")]),
    [
      [1, true],
      [1, false]
    ],
    "each show is decided on its own"
  );
});
