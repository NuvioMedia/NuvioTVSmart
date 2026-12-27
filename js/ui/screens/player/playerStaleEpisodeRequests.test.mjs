import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { Environment } = await import("../../../platform/environment.js");
const { subtitleRepository, localMediaTracksRepository } = await import("./playerScreenContext.js");
const { initializePlayerMountState } = await import("./playerMountStateInitialization.js");
const { createPlayerScreenMethods40 } =
  await import("./playerScreenMethods-40-wait-for-initial-embedded-track-bootstrap.js");
const { createPlayerScreenMethods46 } =
  await import("./playerScreenMethods-46-schedule-html-subtitle-overlay-render.js");
const { createPlayerScreenMethods55 } =
  await import("./playerScreenMethods-55-apply-fallback-addon-subtitle.js");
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
