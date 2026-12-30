import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const storage = new Map();
globalThis.localStorage ??= {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { streamRepository } = await import("../../../data/repository/streamRepository.js");
const { PlayerSettingsStore } = await import("../../../data/local/playerSettingsStore.js");
const { StreamLinkCacheStore } = await import("../../../data/local/streamLinkCacheStore.js");
const { metaRepository } = await import("../../../data/repository/metaRepository.js");
const { Router } = await import("../../navigation/router.js");
const { MetaDetailsScreen } = await import("./metaDetailsScreen.js");

const originals = {
  search: streamRepository.getStreamsFromAllAddons,
  settings: PlayerSettingsStore.get,
  cached: StreamLinkCacheStore.getValid,
  meta: metaRepository.getMetaFromAllAddons,
  navigate: Router.navigate
};
let searches;

beforeEach(() => {
  searches = [];
  streamRepository.getStreamsFromAllAddons = async (...args) => {
    searches.push(args);
    return { status: "success", data: [] };
  };
});

afterEach(() => {
  streamRepository.getStreamsFromAllAddons = originals.search;
  PlayerSettingsStore.get = originals.settings;
  StreamLinkCacheStore.getValid = originals.cached;
  metaRepository.getMetaFromAllAddons = originals.meta;
  Router.navigate = originals.navigate;
});

const screenFor = (params) =>
  Object.assign(Object.create(MetaDetailsScreen), {
    params: { autoOpenContinueWatching: true, ...params },
    isBackNavigation: false,
    autoOpenedContinueWatchingStream: false
  });
const movie = { itemId: "tt1", itemType: "movie" };
const series = {
  itemId: "tt2",
  itemType: "series",
  resumeVideoId: "tt2:1:3",
  resumeSeason: 1,
  resumeEpisode: 3
};
const search = (params) => {
  searches = [];
  screenFor(params).searchContinueWatchingSources();
  return searches;
};

test("the search starts while the add-ons are still loading the details", async () => {
  let metaRequested = false;
  metaRepository.getMetaFromAllAddons = () => {
    assert.equal(searches.length, 1);
    metaRequested = true;
    return new Promise(() => {});
  };
  const screen = screenFor(movie);
  screen.detailLoadToken = 1;
  void screen.loadDetail();
  await new Promise((resolve) => setTimeout(resolve, 0));
  screen.detailLoadToken = 2;
  assert.equal(metaRequested, true);
});

test("the search is the one the sources screen makes", () => {
  for (const [params, meta, episodes] of [
    [movie, { id: "tt1", type: "movie" }, []],
    [series, { id: "tt2", type: "series" }, [{ id: "tt2:1:3", season: 1, episode: 3 }]]
  ]) {
    const [[type, videoId, options]] = search(params);
    let route;
    Router.navigate = (_name, value) => (route = value);
    const screen = Object.assign(screenFor(params), {
      meta,
      episodes,
      getNextEpisodeAfter: () => null,
      stopTrailerPlaybackForNavigation() {}
    });
    screen.maybeAutoOpenContinueWatchingStream();
    assert.deepEqual(
      [type, videoId, options.itemId, options.season, options.episode],
      [route.itemType, route.videoId, route.itemId, route.season ?? null, route.episode ?? null]
    );
  }
});

test("an episode only the details can name waits for them", () => {
  assert.equal(search({ ...series, resumeVideoId: null }).length, 0);
  assert.equal(search({ ...series, resumeVideoId: "tt2" }).length, 0);
  assert.equal(search({ ...series, resumeEpisode: null }).length, 0);
  assert.equal(search({ ...series, originalItemId: "tmdb:2" }).length, 0);
  assert.equal(search({ ...movie, originalItemId: "tmdb:1" }).length, 1);
});

test("an ordinary details page, Back and a remembered link search nothing", () => {
  assert.equal(search({ ...movie, autoOpenContinueWatching: false }).length, 0);
  const back = Object.assign(screenFor(movie), { isBackNavigation: true });
  back.searchContinueWatchingSources();
  assert.equal(searches.length, 0);

  PlayerSettingsStore.get = () => ({
    ...originals.settings.call(PlayerSettingsStore),
    streamReuseLastLinkEnabled: true
  });
  assert.equal(search(movie).length, 1);
  StreamLinkCacheStore.getValid = () => ({ url: "https://example.test/a.mkv" });
  assert.equal(search(movie).length, 0);
  assert.equal(search({ ...movie, manualSelection: true }).length, 1);
});

test("an episode the add-on no longer lists still opens as itself, never as another one", () => {
  const open = (params, episodes) => {
    let route;
    Router.navigate = (_name, value) => (route = value);
    Object.assign(screenFor({ ...params, resumeProgressMs: 1320000 }), {
      meta: { id: "tt2", type: "series" },
      episodes,
      nextEpisodeToWatch: episodes[0],
      stopTrailerPlaybackForNavigation() {}
    }).maybeAutoOpenContinueWatchingStream();
    assert.equal(route.resumePositionMs, 1320000);
    assert.equal(route.nextEpisodeVideoId ?? null, null);
    return [route.videoId, route.season ?? null, route.episode ?? null, route.episodeTitle || ""];
  };
  const listed = [{ id: "tt2:1:1", season: 1, episode: 1, title: "Pilot" }];
  const card = {
    ...series,
    resumeVideoId: "tt2:2:4",
    resumeSeason: 2,
    resumeEpisode: 4,
    resumeEpisodeTitle: "Four"
  };
  assert.deepEqual(open(card, listed), ["tt2:2:4", 2, 4, "Four"]);
  assert.deepEqual(open({ ...card, resumeVideoId: "custom-id" }, listed), [
    "custom-id",
    2,
    4,
    "Four"
  ]);
  // Synced progress can lack the ID, and Trakt gives the TMDB ID of the episode.
  assert.deepEqual(open({ ...card, resumeVideoId: null }, listed), ["tt2:2:4", 2, 4, "Four"]);
  assert.deepEqual(open({ ...card, resumeVideoId: "tmdb:62161" }, []), ["tt2:2:4", 2, 4, "Four"]);
  // The add-on's own ID wins whenever the episode is listed.
  assert.deepEqual(
    open({ ...card, resumeVideoId: "tmdb:62161" }, [
      { id: "addon-24", season: 2, episode: 4, title: "Listed" }
    ]),
    ["addon-24", 2, 4, "Listed"]
  );
  // A card that names no episode opens the title itself, not its first episode.
  assert.deepEqual(
    open({ ...card, resumeVideoId: null, resumeSeason: null, resumeEpisode: null }, listed),
    ["tt2", null, null, ""]
  );
});
