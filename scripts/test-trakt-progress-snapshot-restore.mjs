// Android persists the Trakt sync snapshot per profile: a cold start with unchanged
// last_activities reuses it and reads no Trakt list.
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

const records = new Map();
TraktProgressSnapshotStore.load = async (profileId, accountKey) => {
  const record = records.get(String(profileId));
  return record?.accountKey === accountKey ? record : null;
};
TraktProgressSnapshotStore.save = async (profileId, accountKey, snapshot, activity) => {
  records.set(String(profileId), {
    accountKey,
    snapshot: JSON.parse(JSON.stringify(snapshot)),
    activity
  });
};

let profile = "1";
ProfileManager.getActiveProfileId = () => profile;
const signIn = () => {
  TraktAuthStore.saveToken({
    access_token: "fixture",
    refresh_token: `fixture-${profile}`,
    expires_in: 86400
  });
  TraktSettingsStore.set({ watchProgressSource: "trakt" }, { silentSync: true });
};
TraktAuthService.getValidAccessToken = async () => "fixture";
globalThis.fetch = async () => new Response("{}", { status: 200 });

const counts = { activities: 0, playback: 0, history: 0, shows: 0 };
TraktAuthService.fetchLastActivities = async () => {
  counts.activities++;
  return {
    movies: { watched_at: "2026-01-01T00:00:00.000Z" },
    episodes: { watched_at: "2026-01-01T00:00:00.000Z" }
  };
};
TraktAuthService.fetchPlaybackState = async () => {
  counts.playback++;
  return [
    {
      type: "movie",
      contentId: "tt0000001",
      videoId: "tt0000001",
      title: "Movie",
      pausedAt: new Date().toISOString(),
      progressPercent: 40
    }
  ];
};
TraktAuthService.fetchWatchHistory = async () => {
  counts.history++;
  return [];
};
TraktAuthService.fetchWatchedShows = async () => {
  counts.shows++;
  return [];
};
TraktAuthService.fetchDroppedShows = async () => [];
TraktAuthService.fetchWatchedMovies = async () => [];

signIn();
assert((await repo.getAllForContinueWatching()).some((item) => item.contentId === "tt0000001"));
assert(records.has("1"), "the snapshot is stored for the profile");

profile = "2";
signIn();
await repo.getAllForContinueWatching();

// Back on profile 1 the in-memory snapshot belongs to profile 2: the stored one is used.
profile = "1";
Object.keys(counts).forEach((key) => (counts[key] = 0));
const items = await repo.getAllForContinueWatching();
assert(
  items.some((item) => item.contentId === "tt0000001"),
  "stored playback row is shown"
);
assert.deepEqual(
  counts,
  { activities: 1, playback: 0, history: 0, shows: 0 },
  "only last_activities is read"
);
console.log("Trakt progress snapshot restore passed");
