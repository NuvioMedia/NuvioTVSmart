import assert from "node:assert/strict";
const storage = new Map();
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => [...storage.keys()][index],
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};
globalThis.__NUVIO_ENV__ = { MDBLIST_CLIENT_ID: "fixture" };
const { LocalStore } = await import("../js/core/storage/localStore.js");
const { ProfileManager } = await import("../js/core/profile/profileManager.js");
const { MdbListAccount: account } = await import("../js/data/repository/mdbListAccount.js");
const { MdbListTracking: tracking, mdbMutationTarget } =
  await import("../js/data/repository/mdbListTracking.js");
const { decodeMdbListItems, projectMdbListEntries } =
  await import("../js/data/repository/mdbListLibraryCodec.js");
const mdbOnly = decodeMdbListItems({ movies: [{ title: "MDB-only", ids: { mdblist: "abc" } }] });
assert.equal(mdbOnly[0].id, "mdblist:abc");
assert.equal(
  projectMdbListEntries({ items: { "mdblist:watchlist": mdbOnly } })[0].id,
  "mdblist:abc"
);
const codec = await import("../js/data/repository/mdbListTrackingCodec.js");
const { normalizeMdbSnapshot, projectMdbTracking } =
  await import("../js/data/repository/mdbListTrackingProjection.js");
const { TraktSettingsStore, WatchProgressSource } =
  await import("../js/data/local/traktSettingsStore.js");
const syncSettings =
  await import("../js/core/profile/profileSettingsSyncServiceHelpers-02-normalize-half-step-for-sync.js");
const { notifySessionTeardownHandlers } = await import("../js/core/auth/sessionLifecycle.js");
const { clearAccountLocalData } = await import("../js/core/auth/accountLocalDataReset.js");
const { clearProfileLocalData } = await import("../js/core/profile/profileLocalDataReset.js");
const { isWatchProgressCompleted, resolveWatchProgressResumePositionMs } =
  await import("../js/domain/model/watchProgress.js");
const now = "2026-10-26T12:00:00Z",
  later = "2026-10-26T12:01:00Z";
const movie = { ids: { imdb: "tt123", tmdb: 123 }, title: "Fixture", runtime: 100 };
const show = { ids: { imdb: "tt456", tmdb: 456 }, title: "Fixture show", runtime: 45 };
const watched = {
  movies: [{ movie, watched_at: now }],
  shows: [{ show, seasons: [{ number: 1, episodes: [{ number: 1, watched_at: now }] }] }]
};
const playback = [
  {
    id: 9,
    type: "episode",
    show,
    episode: { season: 1, number: 2 },
    progress: 42,
    paused_at: later
  }
];
function connect(profile = "1", generation = "g") {
  LocalStore.set("mdbListAccounts", {
    ...LocalStore.get("mdbListAccounts", {}),
    [profile]: {
      generation,
      user: { id: 7 },
      tokens: {
        accessToken: "synthetic",
        refreshToken: "synthetic",
        expiresAt: Date.now() + 3600000
      }
    }
  });
}
connect();
assert.equal(syncSettings.normalizeTraktWatchProgressSourceForAndroid("mdblist"), "MDBLIST");
assert.equal(syncSettings.normalizeTraktWatchProgressSourceForWeb("MDBLIST"), "mdblist");
TraktSettingsStore.setWatchProgressSource("MDBLIST");
assert.equal(TraktSettingsStore.get().watchProgressSource, WatchProgressSource.MDBLIST);
assert.equal(mdbMutationTarget({ contentId: "tt123", isLive: true }), null);
const knownWithoutTitle = {
  watched: [{ type: "movie", media: { ids: { tmdb: 123 }, title: null } }],
  playback: []
};
const enrichedTarget = mdbMutationTarget(
  { contentId: "tt123", tmdbId: 123, title: "Incoming title" },
  knownWithoutTitle
);
assert.equal(enrichedTarget.media.title, "Incoming title");
assert.deepEqual(enrichedTarget.media.ids, { imdb: "tt123", tmdb: 123 });
assert.equal(mdbMutationTarget({ contentId: "tt456", contentType: "series" }), null);
assert.equal(
  mdbMutationTarget({ contentId: "tt456", contentType: "series", season: 0, episode: 1 }).season,
  0
);
assert.equal(
  mdbMutationTarget({
    contentId: "tt456",
    contentType: "series",
    season: 1,
    episode: 1,
    usesTvdbSeasonMapping: true
  }),
  null
);
let activity = { server_time: now, watched_at: now, paused_at: later, dropped_at: null };
let journal = { journal: [] },
  watchedCalls = 0,
  journalCalls = 0,
  failPath = null;
let receipt = {
  action: "pause",
  progress: 42,
  show,
  episode: { season: 1, number: 2 },
  paused_at: later,
  id: 9
};
let conflict = false;
let historyReceipt = { updated: { movies: 1 }, plays: [] };
const writes = [],
  paths = [];
const realApi = account.api;
account.api = async (scope, path, options = {}) => {
  account.check(scope);
  paths.push(path);
  if (path === failPath) throw Object.assign(new Error("fixture unavailable"), { status: 503 });
  if (options.method === "POST") {
    writes.push({ path, body: options.body, query: options.query });
    if (conflict) throw Object.assign(new Error("mdblist_unavailable"), { status: 409 });
    const payload =
      path === "/scrobble/clear"
        ? { action: "clear", deleted: true }
        : path.startsWith("/v2/scrobble/")
          ? receipt
          : historyReceipt;
    return { payload, headers: new Headers() };
  }
  let payload;
  if (path === "/sync/last_activities") payload = activity;
  else if (path === "/sync/watched") {
    watchedCalls++;
    payload = watched;
  } else if (path === "/sync/journal") {
    journalCalls++;
    payload = journal;
  } else if (path === "/sync/playback") payload = playback;
  else if (path === "/sync/dropped") payload = { shows: [] };
  else if (path === "/sync/seasons/dropped") payload = { seasons: [] };
  else throw new Error(path);
  return { payload, headers: new Headers() };
};
assert.equal(await tracking.refresh({ strict: true }), true);
assert.equal(watchedCalls, 1);
const storedTracking = JSON.parse(localStorage.getItem("mdbListTracking"))["1"];
assert.equal(storedTracking.schemaVersion, 2);
assert.equal(storedTracking.watched[0].media, undefined);
assert(storedTracking.media[storedTracking.watched[0].mediaKey]);
const { MdbListTracking: reloadedTracking } =
  await import("../js/data/repository/mdbListTracking.js?storage-test=1");
const reloaded = reloadedTracking.getSnapshot();
assert.equal(reloaded.watched.length, 2);
assert(reloaded.watched.some((row) => row.media.ids.imdb === "tt123"));
const projection = await tracking.getProgressSnapshot();
assert.equal(projection.playbackItems[0].progressPercent, 42);
assert.equal(projection.watchedShowSeedItems[0].episode, 1);
assert.equal((await tracking.getWatchedItems()).length, 2);
// MDBList keeps only a percentage: the player seeks to it on the stream's own duration (Android parity).
assert.equal(resolveWatchProgressResumePositionMs(projection.playbackItems[0]), 0);
// Android da8dc1bc: an MDBList playback row is a position the account keeps open, never completed
// on its percentage; MDBList's own history still counts from 80%.
assert(!isWatchProgressCompleted({ source: "mdblist_playback", progressPercent: 99 }));
assert(isWatchProgressCompleted({ source: "mdblist_history", progressPercent: 80 }));
// A local save while MDBList is the source keeps the local 90% bar, unless it carries the source's.
assert(!isWatchProgressCompleted({ source: "mdblist_local", progressPercent: 85 }));
assert(
  !isWatchProgressCompleted({
    source: "mdblist_local",
    progressPercent: 92,
    completionThresholdOverride: 0.95
  })
);
await tracking.refresh({ force: true, strict: true });
assert.equal(watchedCalls, 1);
assert.equal(journalCalls, 0);
activity = { ...activity, watched_at: later, server_time: later };
journal = {
  journal: [
    {
      category: "watched",
      item_type: "movie",
      ids: { tmdb: 123 },
      status: "removed",
      action_at: later
    }
  ]
};
await tracking.refresh({ force: true, strict: true });
assert.equal(journalCalls, 1);
assert.equal(
  (await tracking.getWatchedItems()).filter((item) => item.contentType === "movie").length,
  0
);
activity = { ...activity, server_time: "2026-10-26T12:02:00Z", watched_at: "2026-10-26T12:02:00Z" };
journal = { requires_full_sync: true };
await tracking.refresh({ force: true, strict: true });
assert.equal(watchedCalls, 2);
const beforeFailure = tracking.getSnapshot();
failPath = "/sync/last_activities";
await assert.rejects(tracking.refresh({ force: true, strict: true }));
assert.deepEqual(tracking.getSnapshot(), beforeFailure);
failPath = null;
// Confirmed server receipts control completion; mismatched identities must fail closed.
const context = {
  contentId: "tt456",
  contentType: "series",
  seasonNumber: 1,
  episodeNumber: 2,
  progressPercent: 99
};
const watchedStorageBeforePause = localStorage.getItem("mdbListTracking");
await tracking.scrobble(account.scope(), "pause", context);
assert.equal(localStorage.getItem("mdbListTracking"), watchedStorageBeforePause);
const storedPlayback = LocalStore.get("mdbListTrackingPlayback")["1"];
assert.equal(storedPlayback.schemaVersion, 2);
assert.equal(storedPlayback.playback[0].media, undefined);
assert(storedPlayback.media[storedPlayback.playback[0].mediaKey]);
assert(storedPlayback.playback.length > 0);
assert.equal(tracking.getSnapshot().playback[0].progress, 42);
assert.deepEqual(writes.at(-1).body.show, { ids: show.ids, season: 1, episode: 2 });
receipt = { ...receipt, show: { ids: { imdb: "tt999" } } };
await assert.rejects(tracking.scrobble(account.scope(), "stop", context));
assert.equal(tracking.getSnapshot().invalidated, true);
receipt = {
  action: "scrobble",
  progress: 80,
  show,
  episode: { season: 1, number: 2 },
  watched_at: later
};
await tracking.scrobble(account.scope(), "stop", context);
assert.equal(tracking.getSnapshot().playback.length, 0);
assert(tracking.getSnapshot().watched.some((row) => row.episode === 2));
// Android f343c42b/28513839: the profile threshold travels as min_progress and the server's answer
// decides; a stop below the threshold is a pause, a "skip" changes nothing.
assert.deepEqual(writes.at(-1).query, { min_progress: "80" });
TraktSettingsStore.setMdbListWatchedThresholdPercent(95);
assert.equal(TraktSettingsStore.get().mdbListWatchedThresholdPercent, 95);
receipt = {
  action: "stop",
  progress: 90,
  show,
  episode: { season: 1, number: 3 },
  paused_at: later,
  id: 11
};
await tracking.scrobble(account.scope(), "stop", {
  ...context,
  episodeNumber: 3,
  progressPercent: 90
});
assert.deepEqual(writes.at(-1).query, { min_progress: "95" });
assert.equal(tracking.getSnapshot().playback.find((row) => row.episode === 3)?.progress, 90);
assert(!tracking.getSnapshot().watched.some((row) => row.episode === 3));
const beforeSkip = JSON.stringify(tracking.getSnapshot());
receipt = { action: "skip", progress: 90, show, episode: { season: 1, number: 3 } };
await tracking.scrobble(account.scope(), "stop", {
  ...context,
  episodeNumber: 3,
  progressPercent: 90
});
assert.equal(JSON.stringify(tracking.getSnapshot()), beforeSkip);
receipt = {
  action: "scrobble",
  progress: 90,
  show,
  episode: { season: 1, number: 3 },
  watched_at: later
};
await tracking.scrobble(account.scope(), "stop", {
  ...context,
  episodeNumber: 3,
  progressPercent: 90,
  contentEndPercent: 88.7
});
// The earlier credits marker wins over the user threshold, as for Simkl.
assert.deepEqual(writes.at(-1).query, { min_progress: "88" });
assert(tracking.getSnapshot().watched.some((row) => row.episode === 3));
assert(!tracking.getSnapshot().playback.some((row) => row.episode === 3));
TraktSettingsStore.setMdbListWatchedThresholdPercent(80);
// Android 5192f243/9706bbc2: scrobbles go to v2 with the app name; a repeated stop answers 409 and
// is the recorded watch, any other refused action stays an error.
assert.equal(writes.at(-1).path, "/v2/scrobble/stop");
assert.equal(writes.at(-1).body.app_name, "NuvioTV");
assert.equal(typeof writes.at(-1).body.app_version, "string");
await tracking.refresh({ force: true, strict: true });
conflict = true;
await tracking.scrobble(account.scope(), "stop", { ...context, episodeNumber: 4 });
assert(tracking.getSnapshot().watched.some((row) => row.episode === 4));
assert.equal(tracking.getSnapshot().invalidated, false);
await assert.rejects(tracking.scrobble(account.scope(), "pause", { ...context, episodeNumber: 5 }));
conflict = false;
assert(!tracking.getSnapshot().watched.some((row) => row.episode === 5));
await tracking.refresh({ force: true, strict: true });
// Android a8ee766a/5dc6a279: several marks send only what MDBList lacks or keeps paused, and a
// marked episode loses its resume point.
const mark = (episode) => ({ contentId: "tt456", contentType: "series", season: 1, episode });
const sentEpisodes = () =>
  writes.at(-1).body.shows.flatMap((row) => row.seasons.flatMap((season) => season.episodes));
assert.deepEqual(
  tracking
    .getSnapshot()
    .watched.filter((row) => row.type === "episode")
    .map((row) => row.episode),
  [1]
);
assert.deepEqual(
  tracking.getSnapshot().playback.map((row) => row.episode),
  [2]
);
historyReceipt = { updated: { episodes: 2 } };
await tracking.writeHistory([mark(1), mark(2), mark(3)]);
assert.deepEqual(
  sentEpisodes().map((episode) => episode.number),
  [2, 3]
);
assert.equal(tracking.getSnapshot().playback.length, 0);
assert(tracking.getSnapshot().invalidatedBuckets.includes("playback"));
const beforeRepeat = writes.length;
playback[0].episode.number = 3;
await tracking.writeHistory([mark(1), mark(2)]);
assert.equal(writes.length, beforeRepeat);
await tracking.writeHistory([mark(1), mark(3)]);
assert.deepEqual(
  sentEpisodes().map((episode) => episode.number),
  [3]
);
historyReceipt = { updated: { episodes: 1 } };
await tracking.writeHistory([mark(1)]);
assert.deepEqual(
  sentEpisodes().map((episode) => episode.number),
  [1]
);
playback[0].episode.number = 2;
// Clear is separate from history.
receipt = {
  action: "pause",
  progress: 20,
  show,
  episode: { season: 1, number: 2 },
  paused_at: later
};
await tracking.scrobble(account.scope(), "pause", context);
const watchedCount = tracking.getSnapshot().watched.length;
await tracking.clearProgress("tt456", "tt456:1:2");
assert.equal(tracking.getSnapshot().playback.length, 0);
LocalStore.set("mdbListTrackingPlayback", LocalStore.get("mdbListTrackingPlayback"));
assert.equal(tracking.getSnapshot().playback.length, 0); // Restored from the persisted playback sidecar.
assert.equal(tracking.getSnapshot().watched.length, watchedCount);
// Whole-series history is intentionally skipped, specials remain addressable.
const writeCount = writes.length;
await tracking.writeHistory([{ contentId: "tt456", contentType: "series" }]);
assert.equal(writes.length, writeCount);
historyReceipt = { updated: { episodes: 1 } };
await tracking.writeHistory([
  { contentId: "tt456", contentType: "series", season: 0, episode: 1 },
  { contentId: "tt456", contentType: "series", season: 0, episode: 1 }
]);
assert.equal(writes.at(-1).body.shows.length, 1);
assert.equal(writes.at(-1).body.shows[0].seasons[0].number, 0);
historyReceipt = { deleted: { shows: 1 } };
await tracking.writeHistory([{ contentId: "tt456", contentType: "series" }], true);
assert(!tracking.getSnapshot().watched.some((row) => row.media.ids.imdb === "tt456"));
assert.deepEqual(writes.at(-1).body.shows, [{ ids: show.ids }]);
historyReceipt = { updated: { movies: 0 }, not_found: { movies: [{ ids: movie.ids }] } };
await assert.rejects(tracking.writeHistory([{ contentId: "tt123", contentType: "movie" }]));
assert(tracking.getSnapshot().invalidatedBuckets.includes("watched"));
// Strict decoding and bounded pagination.
assert.throws(() => codec.mdbTime("2026-02-30T00:00:00Z"));
assert.throws(() => codec.mdbTime("123"));
assert.throws(() => codec.mdbIds({ tmdb: true }));
assert.throws(() => codec.mdbPercentage(false));
assert.equal(codec.mdbIds({ mdblist: 123 }).mdblist, "123");
assert.deepEqual(codec.mdbIds({ imdb: " tt123 ", mdblist: " abc " }), {
  imdb: "tt123",
  mdblist: "abc"
});
assert.equal(codec.mdbTime("2026-11-09t18:12:24.806z"), codec.mdbTime("2026-11-09T18:12:24.806Z"));
assert.throws(() => codec.decodeMdbPlayback([{ ...playback[0], progress: null }]));
assert.throws(() => codec.decodeMdbWatched({ unexpected: [] }));
assert.throws(() => codec.decodeMdbDropped({ seasons: [{ season: { number: -1 }, show }] }, true));
assert.deepEqual(codec.decodeMdbDropped({ shows: null }, false), []);
assert.deepEqual(codec.decodeMdbDropped({ seasons: null }, true), []);
assert.throws(() => codec.decodeMdbDropped({}, false));
const blankActivities = codec.decodeMdbActivities({
  server_time: now,
  watched_at: "",
  episode_watched_at: " ",
  journal_at: null
});
assert.equal(blankActivities.watched_at, null);
assert.equal(blankActivities.episode_watched_at, null);
const blankWatched = codec.decodeMdbWatched({
  movies: [
    { watched_at: "", movie },
    { last_watched_at: "", watched_at: now, movie: { ids: { imdb: "tt999" } } }
  ],
  shows: [],
  seasons: [],
  episodes: []
});
assert.equal(blankWatched.length, 1);
assert.equal(blankWatched[0].media.ids.imdb, "tt999");
const caseJournal = codec.decodeMdbJournal({
  journal: [
    {
      category: " watched ",
      item_type: "MOVIE",
      ids: { tmdb: 1 },
      status: " removed ",
      action_at: now,
      value_at: ""
    }
  ],
  pagination: { has_more: false }
});
assert.equal(caseJournal.length, 1);
assert.equal(caseJournal[0].type, "movie");
assert.equal(caseJournal[0].removed, true);
assert.equal(caseJournal[0].updatedAt, codec.mdbTime(now));
await assert.rejects(
  codec.mdbTrackingPages(
    async () => ({ payload: { movies: [], next_cursor: "same" }, headers: new Headers() }),
    "/sync/watched",
    codec.decodeMdbWatched
  )
);
assert.equal(
  await codec.mdbTrackingPages(
    async () => {
      throw { status: 409 };
    },
    "/sync/journal",
    codec.decodeMdbJournal
  ),
  null
);
const blank = { watched: [], playback: [], dropped: [] };
// Android TV merges conflicting provider ids instead of dropping the snapshot.
const mergedConflict = normalizeMdbSnapshot({
  ...blank,
  watched: [
    {
      type: "movie",
      media: { ids: { imdb: "tt1", tmdb: 1 }, title: "Old" },
      updatedAt: 1
    },
    {
      type: "movie",
      media: { ids: { imdb: "tt1", tmdb: 2 }, title: "New" },
      updatedAt: 2
    }
  ]
});
assert.equal(mergedConflict.watched.length, 1);
assert.deepEqual(mergedConflict.watched[0].media.ids, { imdb: "tt1", tmdb: 2 });
assert.equal(mergedConflict.watched[0].media.title, "New");
const hidden = normalizeMdbSnapshot({
  ...blank,
  watched: codec.decodeMdbWatched(watched),
  playback: codec.decodeMdbPlayback(playback),
  dropped: [{ ids: { tmdb: 456 }, season: null }]
});
assert.equal(projectMdbTracking(hidden).playbackItems.length, 0);
assert.equal(projectMdbTracking(hidden).watchedShowSeedItems.length, 0);
const unknownRuntime = {
  ...hidden,
  dropped: [],
  playback: hidden.playback.map((row) => ({
    ...row,
    media: { ...row.media, runtime: 0 },
    runtime: 0
  }))
};
assert.equal(projectMdbTracking(unknownRuntime).playbackItems[0].progressPercent, 42);
assert.equal(projectMdbTracking(unknownRuntime).playbackItems[0].durationMs, 0);
// A show's runtime is the whole-series total, so an episode without its own
// runtime must keep percentage progress instead of borrowing the show total.
const episodeWithShowRuntime = {
  ...hidden,
  dropped: [],
  playback: hidden.playback.map((row) => ({
    ...row,
    media: { ...row.media, runtime: 414 },
    runtime: 0
  }))
};
assert.equal(projectMdbTracking(episodeWithShowRuntime).playbackItems[0].durationMs, 0);
const episodeWithOwnRuntime = {
  ...episodeWithShowRuntime,
  playback: episodeWithShowRuntime.playback.map((row) => ({ ...row, runtime: 60 }))
};
assert.equal(projectMdbTracking(episodeWithOwnRuntime).playbackItems[0].durationMs, 3600000);
const movieWithMediaRuntime = {
  ...hidden,
  dropped: [],
  playback: hidden.playback.map((row) => ({
    ...row,
    type: "movie",
    media: { ...row.media, runtime: 120 },
    runtime: 0
  }))
};
assert.equal(projectMdbTracking(movieWithMediaRuntime).playbackItems[0].durationMs, 7200000);
// Real repository wiring: supported local data never overrides MDBList removals.
activity = {
  ...activity,
  paused_at: "2026-10-26T12:03:00Z",
  watched_at: "2026-10-26T12:03:00Z",
  server_time: "2026-10-26T12:03:00Z"
};
await tracking.refresh({ force: true, strict: true });
const { watchProgressRepository } =
  await import("../js/data/repository/watchProgressRepository.js");
const { watchedItemsRepository } = await import("../js/data/repository/watchedItemsRepository.js");
LocalStore.set("watchProgressItems", [
  {
    profileId: "1",
    contentId: "tt999",
    contentType: "movie",
    source: "mdblist_local",
    progressPercent: 40,
    updatedAt: Date.now()
  },
  {
    profileId: "1",
    contentId: "custom:no-ids",
    contentType: "movie",
    source: "mdblist_local",
    progressPercent: 30,
    updatedAt: Date.now()
  }
]);
LocalStore.set("watchedItems", [
  { profileId: "1", contentId: "tt999", contentType: "movie" },
  { profileId: "1", contentId: "custom:no-ids", contentType: "movie" }
]);
const recent = await watchProgressRepository.getRecent(30, { enrichMetadata: false });
assert(recent.some((row) => row.contentId === "tt456" && row.progressPercent === 42));
assert(recent.some((row) => row.contentId === "custom:no-ids"));
assert(!recent.some((row) => row.contentId === "tt999"));
const allWatched = await watchedItemsRepository.getAll();
assert(allWatched.some((row) => row.contentId === "tt123"));
assert(allWatched.some((row) => row.contentId === "custom:no-ids"));
assert(!allWatched.some((row) => row.contentId === "tt999"));
assert.equal(
  (await watchProgressRepository.getResumeByContentId("tmdb:456", { season: 1, episode: 2 }))
    .progressPercent,
  42
);
assert.equal(
  mdbMutationTarget({ contentId: "tmdb:series:456", contentType: "series", season: 0, episode: 1 })
    .media.ids.tmdb,
  456
);
assert.equal(tracking.isHidden("tt456"), false);
assert.equal(
  watchProgressRepository.getContinueWatchingRemoteProgressState().sourceKey,
  watchProgressRepository.getContinueWatchingSourceKey()
);
const oldSourceKey = watchProgressRepository.getContinueWatchingSourceKey();
const previousAccounts = LocalStore.get("mdbListAccounts");
connect("1", "other-account-generation");
assert.notEqual(watchProgressRepository.getContinueWatchingSourceKey(), oldSourceKey);
LocalStore.set("mdbListAccounts", previousAccounts);
const { getDetailAllProgressPromise } =
  await import("../js/ui/screens/detail/metaDetailsScreenHelpers-01-tmdb-base-url.js");
assert((await getDetailAllProgressPromise()).some((row) => row.source === "mdblist_playback"));
assert(await watchedItemsRepository.isWatched("tt456", { season: 1, episode: 1 }));
const { detailWatchedEnrichmentService } =
  await import("../js/data/repository/detailWatchedEnrichmentService.js");
const { TraktAuthService } = await import("../js/data/repository/traktAuthService.js");
const previousTraktAuth = TraktAuthService.isAuthenticated,
  previousTraktMovies = TraktAuthService.fetchWatchedMovies;
TraktAuthService.isAuthenticated = () => true;
TraktAuthService.fetchWatchedMovies = async () => {
  throw new Error("MDBList selection must not read Trakt watched history");
};
try {
  assert.equal(
    (await detailWatchedEnrichmentService.enrichMovieWatchedState("tt999", 999)).isWatched,
    false
  );
} finally {
  TraktAuthService.isAuthenticated = previousTraktAuth;
  TraktAuthService.fetchWatchedMovies = previousTraktMovies;
}
// Tracking settings expose MDBList and reuse the existing account dialog.
const { createTrackingSettingsMethods } =
  await import("../js/ui/screens/settings/trackingSettingsMethods.js");
const { Router } = await import("../js/ui/navigation/routerState.js");
const { I18n } = await import("../js/i18n/index.js");
const previousTranslate = I18n.t;
I18n.t = (key, params, options) => options?.fallback || key;
const previousRoute = Router.getCurrent;
Router.getCurrent = () => "settings";
let settingsDialog;
const settingsRows = [];
const settingsScreen = {
  ...createTrackingSettingsMethods(),
  isMounted: true,
  activeSection: "trakt",
  actionMap: new Map(),
  trackingRenderProfile: ProfileManager.getActiveProfileId(),
  startTraktClock() {},
  stopTrackingWork() {},
  renderActionRow(row) {
    settingsRows.push(row);
    return row.title;
  },
  renderToggleRow() {
    return "";
  },
  openOptionDialog(dialog) {
    settingsDialog = dialog;
  }
};
settingsScreen.renderTrackingSection();
assert(
  settingsRows.some(
    (row) => row.focusKey === "integration:mdblist:account" && row.title === "MDBList"
  )
);
settingsScreen.actionMap.get("tracking:progressSource")();
assert(settingsDialog.options.some((option) => option.id === "mdblist"));
settingsScreen.actionMap.get("integration:mdblist:account")();
assert(settingsDialog.options.some((option) => option.id === "sync"));
const restoredKeys = [
  "mdbListAccounts",
  "mdbListLibraries",
  "mdbListTracking",
  "mdbListTrackingPlayback"
].map((key) => [key, LocalStore.get(key)]);
TraktSettingsStore.setLibrarySourceMode("mdblist");
await settingsDialog.onSelect({ id: "disconnect" });
// Android reconcileConnectedProviders: the sources fall back to Nuvio and the choice is remembered.
assert.equal(TraktSettingsStore.get().watchProgressSource, "nuvio_sync");
assert.equal(TraktSettingsStore.get().librarySourceMode, "local");
assert.equal(TraktSettingsStore.get().rememberedWatchProgressSource, "mdblist");
assert.equal(TraktSettingsStore.get().rememberedLibrarySourceMode, "mdblist");
assert.equal(watchProgressRepository.getContinueWatchingSource(), "nuvio_sync");
TraktSettingsStore.providerConnected("mdblist", "1");
for (const [key, value] of restoredKeys) {
  if (value == null) LocalStore.remove(key);
  else LocalStore.set(key, value);
}
Router.getCurrent = previousRoute;
I18n.t = previousTranslate;
// Cleanup captures progress before releasing playback; completed post-play does not send twice.
const { readFile } = await import("node:fs/promises");
const cleanupSource = await readFile(
  new URL("../js/ui/screens/player/playerScreenMethods-73-cleanup.js", import.meta.url),
  "utf8"
);
const cleanupEvents = [];
const cleanupMethods = new Function(
  "internals",
  cleanupSource.replace(/^import .*;\r?\n/gm, "").replace("export function", "function") +
    "; return createPlayerScreenMethods73();"
)({
  TrackingScrobbleService: {
    isEnabled: () => true,
    stop: () => cleanupEvents.push("stop"),
    cancel: () => {}
  },
  PlayerController: {},
  streamRepository: {}
});
const cleanup = cleanupMethods.cleanup;
const cleanupScreen = {
  ...cleanupMethods,
  hasPresentedPlaybackFrame: true,
  closeStreamInfo() {},
  buildScrobbleContext: () => context,
  leavePartyPlayback() {},
  unbindParty() {},
  cancelSourceLoad() {
    cleanupEvents.push("release");
    throw new Error("fixture ends after first release");
  }
};
const warnBefore = console.warn;
console.warn = () => {};
try {
  cleanup.call(cleanupScreen);
  assert.deepEqual(cleanupEvents, ["stop", "release"]);
  cleanupEvents.length = 0;
  cleanupScreen.postPlayNaturalCompletionPrepared = true;
  cleanup.call(cleanupScreen);
  assert.deepEqual(cleanupEvents, ["release"]);
} finally {
  console.warn = warnBefore;
}

// engineFs must start tracking at its first real frame, never while startup is stalled.
const frameSource = await readFile(
  new URL(
    "../js/ui/screens/player/playerScreenMethods-30-schedule-buffering-spinner-refresh.js",
    import.meta.url
  ),
  "utf8"
);
let frameStarts = 0;
let framePluginPlays = 0;
const frameMethods = new Function(
  "internals",
  frameSource.replace(/^import .*;\r?\n/gm, "").replace("export function", "function") +
    "; return createPlayerScreenMethods30();"
)({
  TrackingScrobbleService: { isEnabled: () => true, start: () => frameStarts++ },
  recordDistinctPluginPlay: () => framePluginPlays++
});
const frameScreen = {
  hasPresentedPlaybackFrame: false,
  currentEngineFsStream: {},
  startupTrackPreferenceReady: true,
  buildScrobbleContext: () => context,
  hasStartupPlaybackAdvanced: () => false,
  beginPlaybackEngineValidation() {},
  warmBitmapSubtitleSharedResources() {},
  setLoadingLogoFillTarget() {},
  isStartupGateReleaseReady: () => false,
  clearPlaybackStallGuard() {},
  resetNextEpisodeCardDismissal() {}
};
assert.equal(frameMethods.markPlaybackPresentedAfterAdvance.call(frameScreen, 0), false);
assert.equal(frameStarts, 0);
frameScreen.hasStartupPlaybackAdvanced = () => true;
assert.equal(frameMethods.markPlaybackPresentedAfterAdvance.call(frameScreen, 1), true);
assert.equal(frameMethods.markPlaybackPresentedAfterAdvance.call(frameScreen, 2), true);
assert.equal(frameStarts, 1);
assert.equal(framePluginPlays, 1);

// Single pending start, immediate pause/stop, no duplicate stop, and captured-profile timers.
const { MdbListScrobbleService: scrobbler } =
  await import("../js/data/repository/mdbListScrobbleService.js");
const originalScrobble = tracking.scrobble,
  originalSetTimeout = globalThis.setTimeout,
  originalClearTimeout = globalThis.clearTimeout;
const timers = new Map(),
  sent = [];
let nextTimer = 1;
globalThis.setTimeout = (callback) => {
  const id = nextTimer++;
  timers.set(id, callback);
  return id;
};
globalThis.clearTimeout = (id) => timers.delete(id);
tracking.scrobble = async (scope, action, item) => {
  account.check(scope);
  sent.push({ action, item });
};
const drain = async () => {
  await new Promise((resolve) => setImmediate(resolve));
};
try {
  scrobbler.start(context);
  assert.equal(timers.size, 1);
  scrobbler.pause(context);
  await drain();
  assert.equal(timers.size, 0);
  assert.equal(sent.at(-1).action, "pause");
  scrobbler.start(context);
  const callback = [...timers.values()][0];
  timers.clear();
  callback();
  await drain();
  assert.equal(sent.at(-1).action, "start");
  scrobbler.stop(context);
  scrobbler.stop(context);
  await drain();
  assert.equal(sent.filter((row) => row.action === "stop").length, 1);
  const count = sent.length;
  scrobbler.start({ ...context, isLive: true });
  assert.equal(timers.size, 0);
  scrobbler.start(context);
  const obsolete = [...timers.values()][0];
  timers.clear();
  await ProfileManager.setActiveProfile("2");
  connect("2", "g2");
  obsolete();
  await drain();
  assert.equal(sent.length, count);
  await ProfileManager.setActiveProfile("1");
  scrobbler.cancel();
  scrobbler.start(context);
  await notifySessionTeardownHandlers();
  assert.equal(timers.size, 0);
} finally {
  scrobbler.cancel();
  tracking.scrobble = originalScrobble;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
}
// The shared exit fan-out must stop every provider once across pagehide and cleanup.
const { TrackingScrobbleService: registry } =
  await import("../js/data/repository/trackingScrobbleService.js");
const { TraktScrobbleService } = await import("../js/data/repository/traktScrobbleService.js");
const providerBackups = [scrobbler, TraktScrobbleService].map((provider) => ({
  provider,
  isEnabled: provider.isEnabled,
  start: provider.start,
  stop: provider.stop
}));
const stoppedProviders = [];
try {
  for (const { provider } of providerBackups) {
    provider.isEnabled = () => true;
    provider.start = () => {};
    provider.stop = () => stoppedProviders.push(provider);
  }
  registry.start(context);
  registry.stop(context);
  registry.stop(context);
  assert.equal(stoppedProviders.length, 2);
  registry.start(context);
  registry.stop(context);
  assert.equal(stoppedProviders.length, 4);
} finally {
  registry.cancel();
  for (const backup of providerBackups)
    Object.assign(backup.provider, {
      isEnabled: backup.isEnabled,
      start: backup.start,
      stop: backup.stop
    });
}

// A late sync response must never publish into a switched or reused profile.
const requestBeforeRace = account.api;
let releaseResponse, started;
const reached = new Promise((resolve) => {
  started = resolve;
});
account.api = async (scope, path, options) => {
  if (path === "/sync/last_activities") {
    started();
    await new Promise((resolve) => {
      releaseResponse = resolve;
    });
  }
  return requestBeforeRace(scope, path, options);
};
const staleRefresh = tracking.refresh({ force: true, strict: true });
await reached;
await ProfileManager.setActiveProfile("2");
releaseResponse();
await assert.rejects(staleRefresh);
account.api = requestBeforeRace;
await ProfileManager.setActiveProfile("1");

// Large accounts: a pause persists a small sidecar and never rewrites the watched library.
const savedBase = LocalStore.get("mdbListTracking"),
  savedSidecars = LocalStore.get("mdbListTrackingPlayback", {});
const large = {
  ...tracking.getSnapshot(),
  storageRevision: "large-fixture",
  playback: [],
  watched: Array.from({ length: 10000 }, (_, index) => ({
    type: "movie",
    media: { ids: { imdb: `tt${100000 + index}` }, title: `Movie ${index}`, runtime: 90 },
    season: null,
    episode: null,
    updatedAt: Date.parse(now)
  }))
};
LocalStore.set("mdbListTracking", { 1: large });
const libraryBeforePause = localStorage.getItem("mdbListTracking"),
  previousApi = account.api;
account.api = async () => ({
  payload: {
    action: "pause",
    progress: 40,
    movie: { ids: { imdb: "tt100000" } },
    paused_at: later
  },
  headers: new Headers()
});
try {
  await tracking.scrobble(account.scope(), "pause", {
    contentId: "tt100000",
    contentType: "movie",
    progressPercent: 40
  });
  assert.equal(localStorage.getItem("mdbListTracking"), libraryBeforePause);
  assert(localStorage.getItem("mdbListTrackingPlayback").length < 2000);
} finally {
  account.api = previousApi;
  LocalStore.set("mdbListTracking", savedBase);
  LocalStore.set("mdbListTrackingPlayback", savedSidecars);
}

// Active-profile visits, profile slot reuse and root account teardown invalidate captured writes.
const old = account.scope();
await ProfileManager.setActiveProfile("2");
connect("2", "g2");
await ProfileManager.setActiveProfile("1");
assert.throws(() => account.check(old));
const reused = account.scope();
await notifySessionTeardownHandlers();
clearAccountLocalData();
assert.equal(account.connected("1"), false);
assert.equal(LocalStore.get("mdbListTracking"), null);
assert.equal(LocalStore.get("mdbListTrackingPlayback"), null);
connect();
assert.throws(() => account.check(reused)); // Session teardown also protects identical synthetic generations.
connect("2");
LocalStore.set("mdbListTracking", { 2: { generation: "g" } });
clearProfileLocalData("2");
assert.equal(account.connected("2"), false);
assert.equal(LocalStore.get("mdbListTracking")["2"], undefined);
account.api = realApi;
console.log(
  "MDBList tracking parity passed: sync, journal/full fallback, last-good snapshot, receipts, clear/history, IDs, specials, dropped, pagination, settings and account/profile isolation."
);
