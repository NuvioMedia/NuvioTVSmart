// Android TraktHistoryService.removePlayback: removing a Trakt title from Continue Watching
// deletes its paused playback on Trakt and drops it from the snapshot at once.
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

TraktAuthService.fetchLastActivities = async () => ({
  movies: { watched_at: "2026-01-01T00:00:00.000Z" },
  episodes: {}
});
TraktAuthService.fetchWatchHistory = async () => [];
TraktAuthService.fetchWatchedShows = async () => [];
TraktAuthService.fetchDroppedShows = async () => [];
TraktAuthService.fetchWatchedMovies = async () => [];
let playbackReads = 0;
TraktAuthService.fetchPlaybackState = async () => {
  playbackReads++;
  return [
    {
      type: "movie",
      contentId: "tt0000001",
      videoId: "tt0000001",
      title: "Keep",
      pausedAt: new Date().toISOString(),
      progressPercent: 40,
      playbackId: 11
    },
    {
      type: "movie",
      contentId: "tt0000002",
      videoId: "tt0000002",
      title: "Drop",
      pausedAt: new Date().toISOString(),
      progressPercent: 30,
      playbackId: 22
    }
  ];
};
const deleted = [];
TraktAuthService.deletePlayback = async (id) => {
  deleted.push(id);
  return true;
};

const before = await repo.getAllForContinueWatching();
assert(before.some((item) => item.contentId === "tt0000002"));
await repo.removeProgress("tt0000002");
assert.deepEqual(deleted, [22], "only the removed title's playback is deleted on Trakt");

// Trakt confirmed the deletion: the forced refresh after the removal no longer lists it.
TraktAuthService.fetchPlaybackState = async () => {
  playbackReads++;
  return [
    {
      type: "movie",
      contentId: "tt0000001",
      videoId: "tt0000001",
      title: "Keep",
      pausedAt: new Date().toISOString(),
      progressPercent: 40,
      playbackId: 11
    }
  ];
};
const after = await repo.getAllForContinueWatching();
assert(!after.some((item) => item.contentId === "tt0000002"), "the removed playback is gone");
assert(after.some((item) => item.contentId === "tt0000001"));
console.log("Trakt playback removal passed");
