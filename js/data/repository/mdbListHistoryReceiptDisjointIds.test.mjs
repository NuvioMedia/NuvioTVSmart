import test from "node:test";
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

const { LocalStore } = await import("../../core/storage/localStore.js");
const { MdbListAccount } = await import("./mdbListAccount.js");
const { MdbListTracking } = await import("./mdbListTracking.js");
const { decodeMdbHistoryReceipt } = await import("./mdbListTrackingCodec.js");
const { MdbListEpisodeMappingService } = await import("./mdbListEpisodeMappingService.js");

const WATCHED_AT = "2026-12-10T03:01:00.838Z";

function makeEpisodeChange(imdb, season, episode, extraTarget = {}) {
  return {
    target: {
      type: "episode",
      media: { ids: { imdb }, title: "Polish Series", year: 2024 },
      season,
      episode,
      episodeTitle: null,
      episodeTmdbId: null,
      episodeTvdbId: null,
      ...extraTarget
    },
    item: {
      contentId: imdb,
      contentType: "series",
      season,
      episode,
      watchedAt: Date.parse(WATCHED_AT)
    }
  };
}

function makeMovieChange(ids) {
  return {
    target: {
      type: "movie",
      media: { ids, title: "Polish Movie", year: 2024 },
      season: null,
      episode: null,
      episodeTitle: null,
      episodeTmdbId: null,
      episodeTvdbId: null
    },
    item: {
      contentId: ids.imdb || `tmdb:${ids.tmdb}`,
      contentType: "movie",
      watchedAt: Date.parse(WATCHED_AT)
    }
  };
}

test("decodeMdbHistoryReceipt matches live TV series plays when show returns mdblist+tmdb without imdb", () => {
  const changes = [1, 2, 3, 4, 5, 6].map((ep) => makeEpisodeChange("tt32245002", 1, ep));
  const payload = {
    updated: { movies: 0, shows: 0, seasons: 0, episodes: 6 },
    not_found: { movies: [], shows: [], seasons: [], episodes: [] },
    plays: [1, 2, 3, 4, 5, 6].map((ep) => ({
      type: "episode",
      watched_at: WATCHED_AT,
      ids: { tmdb: 4135296 + ep, tvdb: 10484568 + ep },
      season: 1,
      number: ep,
      show: { mdblist: "3fgeh", tmdb: 217529 },
      added: true
    }))
  };

  const receipt = decodeMdbHistoryReceipt(payload, changes, false);
  assert.equal(receipt.complete, true);
  assert.equal(receipt.needsSnapshot, false);
  assert.equal(receipt.confirmed.length, 6);
  assert.deepEqual(receipt.confirmed[0].media.ids, {
    imdb: "tt32245002",
    mdblist: "3fgeh",
    tmdb: 217529
  });
  assert.equal(receipt.confirmed[0].episodeTmdbId, 4135297);
  assert.equal(receipt.confirmed[0].episodeTvdbId, 10484569);
});

test("decodeMdbHistoryReceipt matches disjoint-ID movie plays when response omits imdb", () => {
  const changes = [makeMovieChange({ imdb: "tt1234567" })];
  const payload = {
    updated: { movies: 1, shows: 0, seasons: 0, episodes: 0 },
    not_found: { movies: [], shows: [], seasons: [], episodes: [] },
    plays: [
      {
        type: "movie",
        ids: { mdblist: "abcde", tmdb: 98765 },
        watched_at: WATCHED_AT,
        added: true
      }
    ]
  };

  const receipt = decodeMdbHistoryReceipt(payload, changes, false);
  assert.equal(receipt.complete, true);
  assert.equal(receipt.needsSnapshot, false);
  assert.equal(receipt.confirmed.length, 1);
  assert.deepEqual(receipt.confirmed[0].media.ids, {
    imdb: "tt1234567",
    mdblist: "abcde",
    tmdb: 98765
  });
});

test("decodeMdbHistoryReceipt fails closed on conflicting IDs", () => {
  const imdbOnlyMovie = [makeMovieChange({ imdb: "tt123" })];
  assert.throws(
    () =>
      decodeMdbHistoryReceipt(
        {
          updated: { movies: 1 },
          plays: [{ type: "movie", ids: { imdb: "tt999", tmdb: 999 }, watched_at: WATCHED_AT }]
        },
        imdbOnlyMovie,
        false
      ),
    { code: "mdblist_invalid_response" }
  );

  const imdbAndTmdbMovie = [makeMovieChange({ imdb: "tt123", tmdb: 123 })];
  assert.throws(
    () =>
      decodeMdbHistoryReceipt(
        {
          updated: { movies: 1 },
          plays: [{ type: "movie", ids: { mdblist: "xyz", tmdb: 999 }, watched_at: WATCHED_AT }]
        },
        imdbAndTmdbMovie,
        false
      ),
    { code: "mdblist_invalid_response" }
  );
});

test("decodeMdbHistoryReceipt fails closed on ambiguous multi-title disjoint batches", () => {
  const twoShows = [makeEpisodeChange("tt111", 1, 1), makeEpisodeChange("tt222", 1, 1)];
  assert.throws(
    () =>
      decodeMdbHistoryReceipt(
        {
          updated: { episodes: 1 },
          plays: [
            {
              type: "episode",
              watched_at: WATCHED_AT,
              season: 1,
              number: 1,
              show: { mdblist: "x", tmdb: 555 }
            }
          ]
        },
        twoShows,
        false
      ),
    { code: "mdblist_invalid_response" }
  );

  const twoMovies = [makeMovieChange({ imdb: "tt111" }), makeMovieChange({ imdb: "tt222" })];
  assert.throws(
    () =>
      decodeMdbHistoryReceipt(
        {
          updated: { movies: 1 },
          plays: [{ type: "movie", ids: { mdblist: "x", tmdb: 555 }, watched_at: WATCHED_AT }]
        },
        twoMovies,
        false
      ),
    { code: "mdblist_invalid_response" }
  );
});

test("decodeMdbHistoryReceipt disambiguates mixed batch when one show has conflicting tmdb", () => {
  const showA = makeEpisodeChange("tt111", 1, 1);
  showA.target.media.ids.tmdb = 100;
  const showB = makeEpisodeChange("tt222", 1, 1);
  const receipt = decodeMdbHistoryReceipt(
    {
      updated: { episodes: 1 },
      plays: [
        {
          type: "episode",
          watched_at: WATCHED_AT,
          season: 1,
          number: 1,
          show: { mdblist: "b", tmdb: 200 }
        }
      ]
    },
    [showA, showB],
    false
  );
  assert.equal(receipt.confirmed.length, 1);
  assert.deepEqual(receipt.confirmed[0].media.ids, {
    imdb: "tt222",
    mdblist: "b",
    tmdb: 200
  });
});

test("decodeMdbHistoryReceipt matches by episodeTmdbId fallback when media IDs are disjoint", () => {
  const target = makeEpisodeChange("tt333", 1, 1, { episodeTmdbId: 4135297 });
  const receipt = decodeMdbHistoryReceipt(
    {
      updated: { episodes: 1 },
      plays: [
        {
          type: "episode",
          watched_at: WATCHED_AT,
          ids: { tmdb: 4135297 },
          season: 1,
          number: 1,
          show: { mdblist: "3fgeh", tmdb: 217529 }
        }
      ]
    },
    [target],
    false
  );
  assert.equal(receipt.confirmed.length, 1);
  assert.deepEqual(receipt.confirmed[0].media.ids, {
    imdb: "tt333",
    mdblist: "3fgeh",
    tmdb: 217529
  });
});

test("MdbListTracking.writeHistory and scrobble accept disjoint receipt IDs and reject conflicting IDs", async () => {
  LocalStore.set("mdbListAccounts", {
    1: {
      generation: "g-disjoint",
      user: { id: 7 },
      tokens: {
        accessToken: "synthetic",
        refreshToken: "synthetic",
        expiresAt: Date.now() + 3600000
      }
    }
  });
  LocalStore.remove("mdbListTracking");
  LocalStore.remove("mdbListTrackingPlayback");

  const originalApi = MdbListAccount.api;
  const originalRemap = MdbListEpisodeMappingService.remapItemsToMdbList;
  const originalResolveToTmdb = MdbListEpisodeMappingService.resolveToTmdb;
  let nextScrobblePayload = null;
  MdbListEpisodeMappingService.remapItemsToMdbList = async (items) => items;
  MdbListEpisodeMappingService.resolveToTmdb = async () => null;
  MdbListAccount.api = async (scope, path) => {
    MdbListAccount.check(scope);
    if (path === "/sync/watched") {
      return {
        payload: {
          updated: { movies: 0, shows: 0, seasons: 0, episodes: 1 },
          not_found: { movies: [], shows: [], seasons: [], episodes: [] },
          plays: [
            {
              type: "episode",
              watched_at: WATCHED_AT,
              ids: { tmdb: 4135297, tvdb: 10484569 },
              season: 1,
              number: 1,
              show: { mdblist: "3fgeh", tmdb: 217529 },
              added: true
            }
          ]
        },
        headers: new Headers()
      };
    }
    if (path.startsWith("/v2/scrobble/")) {
      return { payload: nextScrobblePayload, headers: new Headers() };
    }
    throw new Error(`Unexpected path: ${path}`);
  };

  try {
    await MdbListTracking.writeHistory([
      {
        contentId: "tt32245002",
        contentType: "series",
        season: 1,
        episode: 1,
        watchedAt: Date.parse(WATCHED_AT)
      }
    ]);
    const snapshot = MdbListTracking.getSnapshot();
    const row = snapshot.watched.find((entry) => entry.media.ids.imdb === "tt32245002");
    assert(row, "expected watched row to be persisted");
    assert.deepEqual(row.media.ids, {
      imdb: "tt32245002",
      mdblist: "3fgeh",
      tmdb: 217529
    });

    // Clear snapshot so scrobble starts with imdb-only target
    LocalStore.remove("mdbListTracking");
    nextScrobblePayload = {
      action: "scrobble",
      progress: 85,
      show: { ids: { mdblist: "3fgeh", tmdb: 217529 } },
      episode: { season: 1, number: 1 },
      watched_at: WATCHED_AT
    };
    await MdbListTracking.scrobble(MdbListAccount.scope(), "stop", {
      contentId: "tt32245002",
      contentType: "series",
      seasonNumber: 1,
      episodeNumber: 1,
      progressPercent: 85
    });
    const afterScrobble = MdbListTracking.getSnapshot();
    assert(
      afterScrobble.watched.some(
        (entry) => entry.media.ids.imdb === "tt32245002" && entry.media.ids.tmdb === 217529
      )
    );

    nextScrobblePayload = {
      action: "scrobble",
      progress: 85,
      show: { ids: { imdb: "tt999" } },
      episode: { season: 1, number: 1 },
      watched_at: WATCHED_AT
    };
    await assert.rejects(
      MdbListTracking.scrobble(MdbListAccount.scope(), "stop", {
        contentId: "tt32245002",
        contentType: "series",
        seasonNumber: 1,
        episodeNumber: 1,
        progressPercent: 85
      }),
      { code: "mdblist_invalid_response" }
    );
  } finally {
    MdbListAccount.api = originalApi;
    MdbListEpisodeMappingService.remapItemsToMdbList = originalRemap;
    MdbListEpisodeMappingService.resolveToTmdb = originalResolveToTmdb;
  }
});

test("MdbListEpisodeMappingService.remapItemsToMdbList preserves resolved tmdbId on non-remapped series", async () => {
  const originalResolve = MdbListEpisodeMappingService.resolve;
  MdbListEpisodeMappingService.resolve = async () => ({ remapped: false, tmdbId: 217529 });
  try {
    const [mapped] = await MdbListEpisodeMappingService.remapItemsToMdbList([
      {
        contentId: "tt32245002",
        contentType: "series",
        season: 1,
        episode: 1
      }
    ]);
    assert.equal(mapped.tmdbId, 217529);
    assert.equal(mapped.season, 1);
    assert.equal(mapped.episode, 1);
  } finally {
    MdbListEpisodeMappingService.resolve = originalResolve;
  }
});
