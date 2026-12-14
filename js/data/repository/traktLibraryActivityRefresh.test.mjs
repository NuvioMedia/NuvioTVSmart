import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { libraryRepository } = await import("./libraryRepositoryHelpers-05-library-repository.js");
const { TraktAuthService } = await import("./traktAuthService.js");
const { readRemoteState, writeRemoteState, createEmptyRemoteState } =
  await import("./libraryRepositoryHelpers-01-library-source-mode.js");

test("the Trakt library is read again only when watchlist or lists activity changed", async (t) => {
  const originalActivities = TraktAuthService.fetchLastActivities;
  const originalRefresh = libraryRepository.refreshNow;
  let activity = {
    watchlist: { updated_at: "2026-12-01T00:00:00.000Z" },
    lists: { updated_at: "2026-12-01T00:00:00.000Z" }
  };
  let refreshes = 0;
  TraktAuthService.fetchLastActivities = async () => activity;
  libraryRepository.refreshNow = async () => {
    refreshes += 1;
    await writeRemoteState({ ...createEmptyRemoteState(), syncedAt: Date.now() });
    return true;
  };
  t.after(() => {
    TraktAuthService.fetchLastActivities = originalActivities;
    libraryRepository.refreshNow = originalRefresh;
  });

  await libraryRepository.refreshTraktWhenChanged(await readRemoteState());
  assert.equal(refreshes, 1, "first read");
  const stored = await readRemoteState();
  await libraryRepository.refreshTraktWhenChanged({ ...stored, syncedAt: 1 });
  assert.equal(refreshes, 1, "unchanged activity keeps the stored library");
  assert.ok((await readRemoteState()).syncedAt > 1);
  activity = { ...activity, watchlist: { updated_at: "2026-12-09T00:00:00.000Z" } };
  await libraryRepository.refreshTraktWhenChanged(await readRemoteState());
  assert.equal(refreshes, 2, "a watchlist change reads it again");
});
