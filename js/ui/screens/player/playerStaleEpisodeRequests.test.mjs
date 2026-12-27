import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { Environment } = await import("../../../platform/environment.js");
const { subtitleRepository, localMediaTracksRepository, streamRepository } =
  await import("./playerScreenContext.js");
const { initializePlayerMountState } = await import("./playerMountStateInitialization.js");
const { createPlayerScreenMethods07 } =
  await import("./playerScreenMethods-07-build-subtitle-lookup-context.js");
const { createPlayerScreenMethods40 } =
  await import("./playerScreenMethods-40-wait-for-initial-embedded-track-bootstrap.js");
const { createPlayerScreenMethods46 } =
  await import("./playerScreenMethods-46-schedule-html-subtitle-overlay-render.js");
const { createPlayerScreenMethods55 } =
  await import("./playerScreenMethods-55-apply-fallback-addon-subtitle.js");
const { createPlayerScreenMethods63 } =
  await import("./playerScreenMethods-63-get-source-request-key.js");
const { createPlayerScreenMethods66 } =
  await import("./playerScreenMethods-66-get-filtered-episode-panel-streams.js");
const { createPlayerScreenMethods68 } = await import("./playerScreenMethods-68-load-subtitles.js");

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function createScreen(overrides = {}) {
  const screen = {
    ...createPlayerScreenMethods40(),
    ...createPlayerScreenMethods46(),
    ...createPlayerScreenMethods55(),
    ...createPlayerScreenMethods68(),
    streamCandidates: [],
    aspectModes: [],
    ...overrides
  };
  for (const name of [
    "clearMountedExternalSubtitleTracks",
    "clearHtmlSubtitleOverlay",
    "destroyAssSubtitleRenderer",
    "setAddonSubtitleAutoSyncSource",
    "renderHtmlSubtitleOverlayCue",
    "scheduleHtmlSubtitleOverlayRender",
    "invalidateTrackDialogCaches",
    "refreshSubtitleCueStyles",
    "renderControlButtons",
    "renderSubtitleDialog",
    "refreshTrackDialogs",
    "maybeRunAutomaticSubtitleSync",
    "warmBitmapSubtitleSharedResources",
    "maybeReapplyTizenStartupAudioPreference",
    "onPostPlayRecommendationStateChange"
  ]) {
    screen[name] = () => {};
  }
  return screen;
}

function mountEpisode(screen, episode) {
  initializePlayerMountState.call(
    screen,
    { itemType: "series", videoId: `tt1:1:${episode}`, season: 1, episode },
    `https://cdn.example.invalid/e${episode}.mkv`
  );
}

test("a subtitle file requested by the previous episode does not replace the current one", async (context) => {
  context.mock.method(Environment, "isWebOS", () => true);
  const files = {
    "https://subs.invalid/1.srt": deferred(),
    "https://subs.invalid/2.srt": deferred()
  };
  const screen = createScreen({
    fetchSubtitleRawBody: (url) => files[url].promise,
    parseSubtitleCues: (text) => [{ start: 0, end: 1, text }]
  });
  const select = (episode) => {
    screen.subtitleSelectionToken = Number(screen.subtitleSelectionToken || 0) + 1;
    return screen.applyFallbackAddonSubtitle(0, screen.subtitleSelectionToken, {
      id: `e${episode}`,
      url: `https://subs.invalid/${episode}.srt`
    });
  };

  mountEpisode(screen, 1);
  const first = select(1);
  mountEpisode(screen, 2);
  const second = select(2);
  files["https://subs.invalid/2.srt"].resolve({ body: "episode 2" });
  await second;
  assert.equal(screen.selectedAddonSubtitleId, "e2");

  files["https://subs.invalid/1.srt"].resolve({ body: "episode 1" });
  await first;
  assert.equal(screen.selectedAddonSubtitleId, "e2");
  assert.equal(screen.htmlSubtitleCues[0].text, "episode 2");
});

test("a subtitle list requested by the previous episode does not replace the current one", async (context) => {
  const lists = { "tt1:1:1": deferred(), "tt1:1:2": deferred() };
  context.mock.method(
    subtitleRepository,
    "getSubtitles",
    (_type, _id, videoId) => lists[videoId].promise
  );
  const screen = createScreen({
    collectStreamSidecarSubtitles: () => [],
    mergeSubtitleCandidates: (_sidecar, addon) => addon,
    buildSubtitleLookupContext() {
      return { id: "tt1", type: "series", videoId: this.lookupVideoId, videoHash: "known" };
    }
  });

  mountEpisode(screen, 1);
  screen.lookupVideoId = "tt1:1:1";
  const first = screen.loadSubtitles();
  mountEpisode(screen, 2);
  screen.lookupVideoId = "tt1:1:2";
  const second = screen.loadSubtitles();
  lists["tt1:1:2"].resolve([{ id: "e2" }]);
  await second;
  lists["tt1:1:1"].resolve([{ id: "e1" }]);
  await first;
  assert.deepEqual(screen.subtitles, [{ id: "e2" }]);
});

test("embedded tracks read from the previous episode do not replace the current ones", async (context) => {
  const files = [deferred(), deferred()];
  let request = 0;
  context.mock.method(localMediaTracksRepository, "getTracks", () => files[request++].promise);
  const screen = createScreen({
    getTrackProbeUrl() {
      return this.activePlaybackUrl;
    },
    canDiscoverEmbeddedSubtitleTracks: () => true,
    canDiscoverEmbeddedAudioTracks: () => false,
    getCurrentStreamFilenameHint: () => "",
    normalizeEmbeddedSubtitleTracks: (tracks) => tracks
  });

  mountEpisode(screen, 1);
  const first = screen.loadEmbeddedSubtitleTracks();
  mountEpisode(screen, 2);
  const second = screen.loadEmbeddedSubtitleTracks();
  files[1].resolve([{ id: "e2" }]);
  await second;
  files[0].resolve([{ id: "e1" }]);
  await first;
  assert.deepEqual(screen.embeddedSubtitleTracks, [{ id: "e2" }]);
});

test("a new playback never reuses the manifest request number of the previous one", () => {
  const screen = createScreen();
  mountEpisode(screen, 1);
  const previous = (screen.manifestLoadToken += 1);
  mountEpisode(screen, 2);
  assert.notEqual(screen.manifestLoadToken + 1, previous);
});

test("sources requested by the previous episode are not added to the current ones", async (context) => {
  const lists = { "tt1:1:1": deferred(), "tt1:1:2": deferred() };
  const chunks = {};
  context.mock.method(streamRepository, "getStreamsFromAllAddons", (_type, videoId, options) => {
    chunks[videoId] = options.onChunk;
    return lists[videoId].promise;
  });
  const { reloadSources, getSourceRequestKey } = createPlayerScreenMethods63();
  const screen = createScreen({
    reloadSources,
    getSourceRequestKey,
    renderSourcesPanel() {},
    scheduleSourcesPanelRender() {},
    preloadPlayerSourceLogos() {}
  });
  const result = (episode) => ({
    status: "success",
    data: [
      {
        addonName: "Addon",
        streams: [{ url: `https://cdn.example.invalid/source-e${episode}.mkv` }]
      }
    ]
  });
  const openSources = (episode) => {
    mountEpisode(screen, episode);
    screen.params = { itemType: "series", videoId: `tt1:1:${episode}`, season: 1, episode };
    screen.streamCandidates = [];
    return screen.reloadSources();
  };

  const first = openSources(1);
  const second = openSources(2);
  chunks["tt1:1:1"](result(1));
  assert.deepEqual(screen.streamCandidates, []);
  lists["tt1:1:1"].resolve(result(1));
  await first;
  assert.equal(screen.sourcesLoading, true);
  lists["tt1:1:2"].resolve(result(2));
  await second;
  assert.deepEqual(
    screen.streamCandidates.map((stream) => stream.url),
    ["https://cdn.example.invalid/source-e2.mkv"]
  );
});

test("episode sources requested during the previous playback do not replace the current ones", async () => {
  const lists = [deferred(), deferred()];
  let request = 0;
  const { openEpisodeStreamsView, getFilteredEpisodePanelStreams } = createPlayerScreenMethods66();
  const screen = createScreen({
    openEpisodeStreamsView,
    getFilteredEpisodePanelStreams,
    getEpisodePanelStreamFilters: () => ["all"],
    renderEpisodePanel() {},
    getStreamCacheKey: () => "key",
    getPlayableStreamsForVideo: () => lists[request++].promise
  });
  const openEpisodeSources = (episode) => {
    mountEpisode(screen, episode);
    screen.params = { itemType: "series" };
    screen.episodes = [{ id: "tt1:1:3", season: 1, episode: 3 }];
    screen.episodePanelIndex = 0;
    screen.episodePanelVisible = true;
    return screen.openEpisodeStreamsView();
  };

  const first = openEpisodeSources(1);
  const second = openEpisodeSources(2);
  lists[1].resolve([{ url: "https://cdn.example.invalid/new.mkv" }]);
  await second;
  lists[0].resolve([{ url: "https://cdn.example.invalid/old.mkv" }]);
  await first;
  assert.deepEqual(screen.episodePanelStreams, [{ url: "https://cdn.example.invalid/new.mkv" }]);
});

test("a chapter probe from the previous episode is not counted for the current one", async (context) => {
  const probes = [];
  context.mock.method(globalThis, "fetch", () => {
    const probe = deferred();
    probes.push(probe);
    return probe.promise;
  });
  const { fetchPlayerChapters } = createPlayerScreenMethods07();
  const screen = createScreen({
    fetchPlayerChapters,
    getCurrentStreamCandidate: () => null,
    getCurrentStreamRequestHeaders: () => ({}),
    getPlaybackDurationSeconds: () => 1200
  });
  const probeChapters = async (episode) => {
    mountEpisode(screen, episode);
    screen.hasPresentedPlaybackFrame = true;
    const request = screen.fetchPlayerChapters();
    await new Promise((resolve) => setImmediate(resolve));
    return { request };
  };

  const { request: first } = await probeChapters(1);
  const { request: second } = await probeChapters(2);
  const notFound = () => new Response(null, { status: 404 });
  probes[0].resolve(notFound());
  assert.deepEqual(await first, { chapters: [], ready: false });
  probes[1].resolve(notFound());
  assert.equal((await second).ready, true);
});
