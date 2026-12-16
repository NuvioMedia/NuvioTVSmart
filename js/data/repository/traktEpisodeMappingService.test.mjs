import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const {
  TRAKT_EPISODE_RESOLUTION,
  TraktEpisodeMappingService
} = await import("./traktEpisodeMappingService.js");
const { TraktAuthService } = await import("./traktAuthService.js");
const { addonEpisodeListRepository } = await import("./addonEpisodeListRepository.js");

function episodes(seasons) {
  return seasons.flatMap((count, seasonIndex) =>
    Array.from({ length: count }, (_, episodeIndex) => ({
      season: seasonIndex + 1,
      episode: episodeIndex + 1,
      title: null,
      videoId: null,
      airedAtMs: null
    }))
  );
}

function stubMapping({ authenticated = true, addon = [], trakt = [] } = {}) {
  const originals = {
    authenticated: TraktAuthService.isAuthenticated,
    fetchShowSeasons: TraktAuthService.fetchShowSeasons,
    episodes: addonEpisodeListRepository.episodes
  };
  TraktAuthService.isAuthenticated = () => authenticated;
  TraktAuthService.fetchShowSeasons = async () =>
    trakt.length
      ? Array.from({ length: Math.max(...trakt.map((entry) => entry.season)) }, (_, index) => ({
          number: index + 1,
          episodes: trakt
            .filter((entry) => entry.season === index + 1)
            .map((entry) => ({ number: entry.episode, title: entry.title || null }))
        }))
      : null;
  addonEpisodeListRepository.episodes = async () => addon;
  return () => {
    TraktAuthService.isAuthenticated = originals.authenticated;
    TraktAuthService.fetchShowSeasons = originals.fetchShowSeasons;
    addonEpisodeListRepository.episodes = originals.episodes;
    TraktEpisodeMappingService.clearCache();
  };
}

test("unavailable Trakt episodes are reported instead of unchanged", async () => {
  const restore = stubMapping({ addon: episodes([24, 24]), trakt: [] });
  try {
    assert.deepEqual(
      await TraktEpisodeMappingService.resolveTraktEpisode({
        contentId: "tt1",
        season: 2,
        episode: 1
      }),
      { status: TRAKT_EPISODE_RESOLUTION.UNAVAILABLE, entry: null }
    );
  } finally {
    restore();
  }
});

test("written episodes keep their number when the season counts differ", async () => {
  const restore = stubMapping({ addon: episodes([13, 50]), trakt: episodes([15, 50]) });
  try {
    const resolution = await TraktEpisodeMappingService.resolveTraktEpisode({
      contentId: "tt0418372",
      season: 2,
      episode: 15
    });
    assert.equal(resolution.status, TRAKT_EPISODE_RESOLUTION.MAPPED);
    assert.equal(resolution.entry.season, 2);
    assert.equal(resolution.entry.episode, 15);
  } finally {
    restore();
  }
});

test("anime split into more addon seasons maps by index when writing", async () => {
  const restore = stubMapping({ addon: episodes([20, 346, 50]), trakt: episodes([366, 50]) });
  try {
    const resolution = await TraktEpisodeMappingService.resolveTraktEpisode({
      contentId: "tt0434665",
      season: 2,
      episode: 1
    });
    assert.equal(resolution.status, TRAKT_EPISODE_RESOLUTION.MAPPED);
    assert.deepEqual(resolution.entry, {
      season: 1,
      episode: 21,
      title: null,
      videoId: null,
      airedAtMs: null
    });
    assert.deepEqual(
      await TraktEpisodeMappingService.resolveAddonToTrakt({
        contentId: "tt0434665",
        season: 2,
        episode: 1
      }),
      resolution.entry
    );
  } finally {
    restore();
  }
});

test("remapItemsToTrakt drops episodes whose Trakt number is unknown", async () => {
  const original = TraktEpisodeMappingService.resolveTraktEpisode;
  TraktEpisodeMappingService.resolveTraktEpisode = async ({ season, episode }) => {
    if (season === 2 && episode === 1) {
      return { status: TRAKT_EPISODE_RESOLUTION.MAPPED, entry: { season: 1, episode: 21 } };
    }
    if (season === 2 && episode === 2) {
      return { status: TRAKT_EPISODE_RESOLUTION.UNAVAILABLE, entry: null };
    }
    return { status: TRAKT_EPISODE_RESOLUTION.UNCHANGED, entry: null };
  };
  try {
    const result = await TraktEpisodeMappingService.remapItemsToTrakt([
      { contentId: "tt1", contentType: "series", season: 2, episode: 1 },
      { contentId: "tt1", contentType: "series", season: 2, episode: 2 },
      { contentId: "tt1", contentType: "series", season: 3, episode: 4 },
      { contentId: "tt2", contentType: "movie", season: null, episode: null }
    ]);
    assert.deepEqual(
      result.map((item) => [item.season, item.episode]),
      [
        [1, 21],
        [3, 4],
        [null, null]
      ]
    );
  } finally {
    TraktEpisodeMappingService.resolveTraktEpisode = original;
  }
});
