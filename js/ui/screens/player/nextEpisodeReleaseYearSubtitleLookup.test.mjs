import assert from "node:assert/strict";
import test from "node:test";

import { Router } from "../../navigation/router.js";
import { PlayerController } from "../../../core/player/playerController.js";
import { PlayerSettingsStore } from "../../../data/local/playerSettingsStore.js";
import { streamRepository } from "../../../data/repository/streamRepository.js";
import { watchProgressRepository } from "../../../data/repository/watchProgressRepository.js";
import { createPlayerScreenMethods24 } from "./playerScreenMethods-24-open-next-episode-stream-picker.js";
import { createStreamScreenMethods10 } from "../stream/streamScreenMethods-10-play-stream.js";

test("playNextEpisode preserves playerReleaseYear and year across next-episode navigation", async () => {
  const originalNavigate = Router.navigate;
  const originalGetSettings = PlayerSettingsStore.get;
  const originalFlush = PlayerController.flushCurrentProgress;
  const originalPush = PlayerController.pushProgressIfDue;
  const navigated = [];

  Router.navigate = async (route, params, options) => {
    navigated.push({ route, params, options });
  };
  PlayerSettingsStore.get = () => ({
    streamAutoPlayMode: "FIRST_STREAM",
    autoplayNextEpisode: true
  });
  PlayerController.flushCurrentProgress = async () => {};
  PlayerController.pushProgressIfDue = async () => {};

  try {
    const methods = createPlayerScreenMethods24();
    const ctx = {
      ...methods,
      mounted: true,
      nextEpisodeLaunching: false,
      episodes: [
        { id: "tmdb:1405:1:1", season: 1, episode: 1, title: "Ep 1" },
        { id: "tmdb:1405:1:2", season: 1, episode: 2, title: "Ep 2" }
      ],
      params: {
        itemId: "tmdb:1405",
        itemType: "series",
        imdbId: null,
        tmdbId: "1405",
        playerTitle: "Dexter",
        playerReleaseYear: "2006",
        year: "2006"
      },
      contentLanguage: "en",
      consecutiveAutoPlayCount: 1,
      resolveNextEpisodeInfo: () => ({
        videoId: "tmdb:1405:1:2",
        season: 1,
        episode: 2,
        episodeLabel: "S1E2",
        episodeTitle: "Ep 2",
        hasAired: true
      }),
      renderNextEpisodeCard: () => {},
      resolveNextEpisodeStreamByAutoPlayPolicy: async () => ({
        streamItems: [{ id: "stream-2", url: "https://cdn.example.test/s01e02.mkv" }],
        selectedStream: { id: "stream-2", url: "https://cdn.example.test/s01e02.mkv" }
      }),
      isNextEpisodeLaunchActive: () => true,
      runNextEpisodeCountdown: async () => true,
      updateLoadingVisibility: () => {},
      refreshLoadingOverlayPresentation: () => {},
      setControlsVisible: () => {},
      releaseCurrentEngineFsStreamBestEffort: () => {},
      getPlaybackSourceContext: () => ({ addonId: "addon-1" }),
      buildDetailRouteParamsFromPlayer: () => ({ returnHomeOnBack: false })
    };

    const ok = await ctx.playNextEpisode({ userInitiated: false });
    assert.equal(ok, true);
    assert.equal(navigated.length, 1);
    assert.equal(navigated[0].route, "player");
    assert.equal(navigated[0].params.playerReleaseYear, "2006");
    assert.equal(navigated[0].params.year, "2006");
  } finally {
    Router.navigate = originalNavigate;
    PlayerSettingsStore.get = originalGetSettings;
    PlayerController.flushCurrentProgress = originalFlush;
    PlayerController.pushProgressIfDue = originalPush;
  }
});

test("streamScreen playStream falls back to playerReleaseYear when params.year is missing", async () => {
  const originalNavigate = Router.navigate;
  const originalGetCurrent = Router.getCurrent;
  const originalSetPaused = streamRepository.setLocalPluginSearchPaused;
  const originalGetResume = watchProgressRepository.getResumeByContentId;
  const navigated = [];

  Router.navigate = (route, params, options) => {
    navigated.push({ route, params, options });
  };
  Router.getCurrent = () => "stream";
  streamRepository.setLocalPluginSearchPaused = () => {};
  watchProgressRepository.getResumeByContentId = async () => null;

  try {
    const methods = createStreamScreenMethods10();
    const ctx = {
      ...methods,
      loadToken: 1,
      params: {
        itemId: "tmdb:1405",
        itemType: "series",
        itemTitle: "Dexter",
        playerReleaseYear: "2006",
        season: 1,
        episode: 2,
        videoId: "tmdb:1405:1:2",
        startFromBeginning: true
      },
      cancelAutoPlayCountdown: () => {},
      cancelAutoPlaySelectionWait: () => {},
      getFilteredStreams: () => [
        {
          id: "stream-1",
          url: "https://cdn.example.test/s01e02.mkv",
          addonId: "addon-1",
          addonName: "Addon 1"
        }
      ],
      getBackdropUrl: () => null
    };

    await ctx.playStream("stream-1", { autoSelected: true });
    assert.equal(navigated.length, 1);
    assert.equal(navigated[0].route, "player");
    assert.equal(navigated[0].params.playerReleaseYear, "2006");
  } finally {
    Router.navigate = originalNavigate;
    Router.getCurrent = originalGetCurrent;
    streamRepository.setLocalPluginSearchPaused = originalSetPaused;
    watchProgressRepository.getResumeByContentId = originalGetResume;
  }
});
