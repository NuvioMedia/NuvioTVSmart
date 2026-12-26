import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("../js/platform/index.js");
const { WebOsLunaService } = await import("../js/platform/webos/webosLunaService.js");
const { createPlayerControllerMethods02 } =
  await import("../js/core/player/playerControllerMethods-02-is-likely-direct-file-url.js");
const { createPlayerControllerMethods15 } =
  await import("../js/core/player/playerControllerMethods-15-set-playback-rate.js");
const { createPlayerControllerMethods16 } =
  await import("../js/core/player/playerControllerMethods-16-set-web-os-embedded-subtitle-track.js");
const { PlayerController } = await import("../js/core/player/playerController.js");
const { createPlayerScreenMethods44 } =
  await import("../js/ui/screens/player/playerScreenMethods-44-load-web-os-embedded-text-subtitle-window.js");
const { localMediaEmbeddedSubtitleRepository } =
  await import("../js/data/repository/localMediaEmbeddedSubtitleRepository.js");
Platform.isWebOS = () => true;
Platform.isTizen = () => false;
Platform.getName = () => "webos";
WebOsLunaService.isAvailable = () => true;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createController() {
  const commands = [];
  const controller = {
    ...createPlayerControllerMethods02(),
    ...createPlayerControllerMethods15(),
    ...createPlayerControllerMethods16(),
    video: { mediaId: "media", textTracks: [{ mode: "disabled" }] },
    nativeAudioTrackListToArray: () => [],
    isUsingNativePlayback: () => true,
    requestWebOsMediaCommand(method, { enable, index }) {
      commands.push(`${method}:${enable ?? index}`);
      return Promise.resolve({ returnValue: true });
    }
  };
  return { controller, commands };
}

test("an app-drawn track never turns on the TV renderer, not even on reapply", async () => {
  const { controller, commands } = createController();
  controller.setWebOsEmbeddedSubtitleTrack(0, 2, { drawnByApp: true });
  controller.reapplyWebOsNativeTrackSelections();
  await wait(400);
  assert.deepEqual(commands, ["setSubtitleEnable:false", "setSubtitleEnable:false"]);
  assert.equal(controller.video.textTracks[0].mode, "disabled");

  commands.length = 0;
  await controller.setWebOsEmbeddedSubtitleNativeVisibility(true, 2);
  await wait(400);
  assert.ok(commands.includes("setSubtitleEnable:true"));
  assert.ok(commands.includes("selectTrack:0"));
});

test("a plain selection still uses the TV renderer", async () => {
  const { controller, commands } = createController();
  controller.setWebOsEmbeddedSubtitleTrack(0, 0);
  await wait(400);
  assert.ok(commands.includes("setSubtitleEnable:true"));
  assert.ok(commands.includes("selectTrack:0"));
});

async function loadWindow(getWindow) {
  const visibility = [];
  const originals = [
    localMediaEmbeddedSubtitleRepository.getWindow,
    PlayerController.setWebOsEmbeddedSubtitleNativeVisibility
  ];
  localMediaEmbeddedSubtitleRepository.getWindow = getWindow;
  PlayerController.setWebOsEmbeddedSubtitleNativeVisibility = async (enabled) => {
    visibility.push(enabled);
    return true;
  };
  const screen = {
    ...createPlayerScreenMethods44(),
    webOsEmbeddedTextSubtitleTrack: { sourceTrackId: 4, codec: "S_TEXT/UTF8" },
    webOsEmbeddedTextSubtitleUsingHtml: true,
    webOsEmbeddedTextSubtitleWindowStart: 0,
    webOsEmbeddedTextSubtitleWindowEnd: 0,
    selectedEmbeddedSubtitleTrackIndex: 2,
    subtitleRenderMode: "html",
    getTrackProbeUrl: () => "http://127.0.0.1/movie.mkv",
    getPlaybackCurrentSeconds: () => 30,
    parseSubtitleCues: () => [],
    renderHtmlSubtitleOverlayCue() {},
    renderHtmlSubtitleOverlayAtCurrentTime: () => false,
    scheduleHtmlSubtitleOverlayRender() {},
    clearHtmlSubtitleOverlay() {}
  };
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await screen.loadWebOsEmbeddedTextSubtitleWindow(30);
      if (attempt === 0) screen.firstVisibility = [...visibility];
    }
  } finally {
    [
      localMediaEmbeddedSubtitleRepository.getWindow,
      PlayerController.setWebOsEmbeddedSubtitleNativeVisibility
    ] = originals;
  }
  return { screen, visibility };
}
const emptyWindow = (trackCueCount) => async () => ({
  body: "WEBVTT\n\n",
  windowStartSeconds: 0,
  windowEndSeconds: 120,
  trackCueCount
});
const failing = (code) => async () => {
  throw Object.assign(new Error(code), { code });
};

test("a forced track with no line in the window stays app-drawn", async () => {
  const { screen, visibility } = await loadWindow(emptyWindow(12));
  assert.deepEqual(visibility, []);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, true);
  assert.equal(screen.webOsEmbeddedTextSubtitleWindowEnd, 120);
});

test("a track the file does not index goes back to the TV renderer once", async () => {
  const { screen, visibility } = await loadWindow(emptyWindow(0));
  assert.deepEqual(visibility, [true]);
  assert.equal(screen.webOsEmbeddedTextSubtitleUsingHtml, false);
});

test("an unreadable file falls back at once, a slow one after three attempts", async () => {
  const unreadable = await loadWindow(failing("INVALID_MATROSKA"));
  assert.deepEqual(unreadable.screen.firstVisibility, [true]);
  const slow = await loadWindow(failing("RANGE_TIMEOUT"));
  assert.deepEqual(slow.screen.firstVisibility, []);
  assert.deepEqual(slow.visibility, [true]);
});
