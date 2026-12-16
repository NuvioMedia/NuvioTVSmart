// Android TraktSnapshotProjection: a dropped or hidden show stays out of Continue Watching
// and Next Up while the Trakt source is selected.
import assert from "node:assert/strict";
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, v),
  removeItem: (k) => storage.delete(k)
};
const { TraktAuthService } = await import("../js/data/repository/traktAuthService.js");
const { TraktAuthStore } = await import("../js/data/local/traktAuthStore.js");
const { TraktSettingsStore } = await import("../js/data/local/traktSettingsStore.js");
const { ProfileManager } = await import("../js/core/profile/profileManager.js");
const { TraktProgressSnapshotStore } =
  await import("../js/data/local/traktProgressSnapshotStore.js");
const { watchProgressRepository: repo } =
  await import("../js/data/repository/watchProgressRepository.js");

TraktProgressSnapshotStore.load = async () => null;
TraktProgressSnapshotStore.save = async () => null;
ProfileManager.getActiveProfileId = () => "1";
TraktAuthStore.saveToken({ access_token: "fixture", refresh_token: "fixture", expires_in: 86400 });
TraktSettingsStore.set({ watchProgressSource: "trakt" }, { silentSync: true });
TraktAuthService.getValidAccessToken = async () => "fixture";
globalThis.fetch = async () => new Response("{}", { status: 200 });

let dropped = [
  { type: "series", contentId: "tt123", imdbId: "tt123", tmdbId: 99, traktId: 5 }
];
TraktAuthService.fetchLastActivities = async () => ({
  movies: { watched_at: "2026-01-01T00:00:00.000Z" },
  episodes: { watched_at: "2026-01-01T00:00:00.000Z" },
  shows: { dropped_at: "2026-01-02T00:00:00.000Z" }
});
TraktAuthService.fetchWatchHistory = async () => [];
TraktAuthService.fetchPlaybackState = async () => [
  {
    type: "episode",
    contentId: "tmdb:99",
    videoId: "tmdb:99:1:1",
    title: "Dropped Show",
    pausedAt: new Date().toISOString(),
    progressPercent: 40,
    playbackId: 7,
    seasonNumber: 1,
    episodeNumber: 1
  }
];
TraktAuthService.fetchWatchedShows = async () => [
  {
    type: "series",
    contentId: "tt123",
    title: "Dropped Show",
    imdbId: "tt123",
    tmdbId: 99,
    traktId: 5,
    seasons: [{ number: 1, episodes: [{ number: 1, plays: 1, lastWatchedAt: "2026-01-01T00:00:00.000Z" }] }]
  }
];
TraktAuthService.fetchDroppedShows = async () => dropped;

const recent = await repo.getRecent(30, { enrichMetadata: false });
assert.equal(repo.isHiddenForContinueWatching("tt123"), true);
assert.equal(repo.isHiddenForContinueWatching("imdb:tt123"), true);
assert.equal(repo.isHiddenForContinueWatching("tmdb:99"), true);
assert.equal(repo.isHiddenForContinueWatching("trakt:5"), true);
assert.equal(repo.isHiddenForContinueWatching("tt999"), false);
assert.equal(recent.some((item) => item.contentId === "tt123" || item.contentId === "tmdb:99"), false);
console.log("Trakt dropped shows filter passed");
