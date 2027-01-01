import assert from "node:assert/strict";

globalThis.__NUVIO_PLATFORM__ = "browser";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { Platform } = await import("../js/platform/index.js");
const { PlayerController } = await import("../js/core/player/playerController.js");
const { ASPECT_MODE_DEFINITIONS, ASPECT_MODE_IDS, resolvePlatformAspectModeIds } =
  await import("../js/core/player/playerAspect.js");
const { createPlayerScreenMethods64 } =
  await import("../js/ui/screens/player/playerScreenMethods-64-move-sources-focus.js");

// Android TV is the reference list for every surface that can scale the picture.
assert.deepEqual([...resolvePlatformAspectModeIds({})], [...ASPECT_MODE_IDS]);
assert.deepEqual(
  [...resolvePlatformAspectModeIds({ webOS: true, webOSMajorVersion: 7 })],
  [...ASPECT_MODE_IDS]
);
assert.deepEqual(
  [...resolvePlatformAspectModeIds({ webOS: true, webOSMajorVersion: 6 })],
  [...ASPECT_MODE_IDS]
);
assert.deepEqual(
  [...resolvePlatformAspectModeIds({ webOS: true, webOSMajorVersion: 5 })],
  ASPECT_MODE_IDS.filter((id) => id !== "STRETCH")
);
assert.deepEqual(
  [...resolvePlatformAspectModeIds({ tizen: true, tizenAvplay: false })],
  [...ASPECT_MODE_IDS]
);
assert.deepEqual(
  [...resolvePlatformAspectModeIds({ tizen: true, tizenAvplay: true })],
  ["ORIGINAL", "STRETCH"]
);

const previousIsWebOs = Platform.isWebOS;
const previousIsTizen = Platform.isTizen;
const previousGetCapabilities = Platform.getCapabilities;
const previousGetWebOsMajorVersion = Platform.getWebOsMajorVersion;
const previousViewport = PlayerController.getPlayerViewportSize;
const previousAvPlayDisplay = PlayerController.setAvPlayDisplayRect;
const previousVideo = PlayerController.video;
const previousUsingAvPlay = PlayerController.isUsingAvPlay;

const styleFor = (modeId) => {
  PlayerController.video.style = {};
  screen.aspectModeIndex = screen.aspectModes.findIndex((mode) => mode.id === modeId);
  screen.applyAspectMode();
  return PlayerController.video.style;
};

const screen = {
  ...createPlayerScreenMethods64(),
  aspectModes: ASPECT_MODE_DEFINITIONS.map((definition) => ({ ...definition })),
  aspectModeIndex: 0,
  renderBitmapSubtitleAtCurrentTime() {}
};

try {
  Platform.isWebOS = () => true;
  Platform.isTizen = () => false;
  Platform.getWebOsMajorVersion = () => 7;
  Platform.getCapabilities = () => ({ webosAvplay: false, tizenAvplay: false });
  PlayerController.getPlayerViewportSize = () => ({ width: 1920, height: 1080 });
  PlayerController.setAvPlayDisplayRect = () => {};
  PlayerController.isUsingAvPlay = () => false;

  // 16:9 video on webOS: Fit keeps the fullscreen viewport; zooms scale the
  // layout box, because object-fit/transform on the video plane are ignored.
  PlayerController.video = { style: {}, videoWidth: 1920, videoHeight: 1080 };

  const fit = styleFor("ORIGINAL");
  assert.equal(fit.left, "0px");
  assert.equal(fit.top, "0px");
  assert.equal(fit.width, "100vw");
  assert.equal(fit.height, "100vh");
  assert.equal(fit.objectFit, "contain");
  assert.equal(fit.transform, "none");

  const slight = styleFor("SLIGHT_ZOOM");
  assert.equal(slight.left, "-144px");
  assert.equal(slight.top, "-81px");
  assert.equal(slight.width, "2208px");
  assert.equal(slight.height, "1242px");
  assert.equal(slight.objectFit, "fill");
  assert.equal(slight.transform, "none");

  const cinema = styleFor("CINEMA_ZOOM");
  assert.equal(cinema.left, "-317px");
  assert.equal(cinema.top, "-178px");
  assert.equal(cinema.width, "2554px");
  assert.equal(cinema.height, "1436px");
  assert.equal(cinema.transform, "none");

  // 4:3 video on webOS: crop/zoom fill the box with the video shape, stretch
  // fills the screen geometry, and typography stays upright in the DOM crop.
  PlayerController.video = { style: {}, videoWidth: 1440, videoHeight: 1080 };

  const crop = styleFor("FULL_SCREEN");
  assert.equal(crop.left, "0px");
  assert.equal(crop.top, "-180px");
  assert.equal(crop.width, "1920px");
  assert.equal(crop.height, "1440px");

  const stretch = styleFor("STRETCH");
  assert.equal(stretch.left, "0px");
  assert.equal(stretch.top, "0px");
  assert.equal(stretch.width, "1920px");
  assert.equal(stretch.height, "1080px");
  assert.equal(stretch.objectFit, "fill");
  assert.equal(stretch.transform, "none");

  const zoom43 = styleFor("SLIGHT_ZOOM");
  assert.equal(zoom43.left, "132px");
  assert.equal(zoom43.top, "-81px");
  assert.equal(zoom43.width, "1656px");
  assert.equal(zoom43.height, "1242px");

  // Older webOS firmwares cannot stretch the hardware plane, so Stretch is not
  // offered there while the other scaled modes remain available.
  Platform.getWebOsMajorVersion = () => 5;
  screen.aspectModes = ASPECT_MODE_DEFINITIONS.map((definition) => ({ ...definition }));
  screen.aspectModeIndex = screen.aspectModes.findIndex((mode) => mode.id === "CINEMA_ZOOM");
  screen.syncAspectModesForEngine();
  assert.deepEqual(
    screen.aspectModes.map((mode) => mode.id),
    ASPECT_MODE_IDS.filter((id) => id !== "STRETCH")
  );
  assert.equal(screen.aspectModes[screen.aspectModeIndex].id, "CINEMA_ZOOM");

  // Tizen keeps all modes while hls.js plays on HTML video, then narrows to
  // AVPlay's native modes if playback falls back to the hardware plane.
  Platform.isWebOS = () => false;
  Platform.isTizen = () => true;
  Platform.getWebOsMajorVersion = () => 0;
  Platform.getCapabilities = () => ({ webosAvplay: false, tizenAvplay: true });
  PlayerController.isUsingAvPlay = () => false;
  screen.aspectModes = ASPECT_MODE_DEFINITIONS.map((definition) => ({ ...definition }));
  screen.aspectModeIndex = screen.aspectModes.findIndex((mode) => mode.id === "CINEMA_ZOOM");
  screen.syncAspectModesForEngine();
  assert.deepEqual(
    screen.aspectModes.map((mode) => mode.id),
    [...ASPECT_MODE_IDS]
  );
  PlayerController.isUsingAvPlay = () => true;
  PlayerController.video = { style: {}, videoWidth: 1920, videoHeight: 1080 };
  const avplay = styleFor("ORIGINAL");
  assert.deepEqual(
    screen.aspectModes.map((mode) => mode.id),
    ["ORIGINAL", "STRETCH"]
  );
  assert.equal(screen.aspectModes[screen.aspectModeIndex].id, "ORIGINAL");
  assert.equal(avplay.width, "1920px");
  assert.equal(avplay.height, "1080px");
  assert.equal(avplay.objectFit, "fill");
  assert.equal(avplay.transform, "none");

  // Returning to HTML playback restores the full list without losing the mode.
  PlayerController.isUsingAvPlay = () => false;
  screen.syncAspectModesForEngine();
  assert.deepEqual(
    screen.aspectModes.map((mode) => mode.id),
    [...ASPECT_MODE_IDS]
  );
  assert.equal(screen.aspectModes[screen.aspectModeIndex].id, "ORIGINAL");

  // Ultrawide Tizen: 16:9 video stays pillarboxed at Fit, Crop zooms to the
  // panel, Stretch fills it, and AVPlay receives the full display rectangle.
  PlayerController.getPlayerViewportSize = () => ({ width: 2560, height: 1080 });
  const displayRects = [];
  PlayerController.setAvPlayDisplayRect = (rect, method) => displayRects.push({ rect, method });
  PlayerController.video = { style: {}, videoWidth: 1920, videoHeight: 1080 };
  const wideFitRect = screen.calculateAspectRect("ORIGINAL", PlayerController.video);
  assert.equal(wideFitRect.x, 320);
  assert.equal(wideFitRect.y, 0);
  assert.equal(wideFitRect.width, 1920);
  assert.equal(wideFitRect.height, 1080);
  assert.deepEqual(wideFitRect.displayRect, { x: 0, y: 0, width: 2560, height: 1080 });
  const wideCrop = styleFor("FULL_SCREEN");
  assert.equal(wideCrop.objectFit, "contain");
  assert.match(wideCrop.transform, /^scale\(1\.333/);
  const wideStretch = styleFor("STRETCH");
  assert.equal(wideStretch.objectFit, "fill");
  assert.equal(wideStretch.transform, "none");
  PlayerController.isUsingAvPlay = () => true;
  styleFor("ORIGINAL");
  const avPlayWide = displayRects.at(-1);
  assert.deepEqual(avPlayWide.rect, { x: 0, y: 0, width: 2560, height: 1080 });
  assert.equal(avPlayWide.method, "PLAYER_DISPLAY_MODE_LETTER_BOX");
} finally {
  Platform.isWebOS = previousIsWebOs;
  Platform.isTizen = previousIsTizen;
  Platform.getCapabilities = previousGetCapabilities;
  Platform.getWebOsMajorVersion = previousGetWebOsMajorVersion;
  PlayerController.getPlayerViewportSize = previousViewport;
  PlayerController.setAvPlayDisplayRect = previousAvPlayDisplay;
  PlayerController.video = previousVideo;
  PlayerController.isUsingAvPlay = previousUsingAvPlay;
}

console.log("Smart TV aspect mode parity fixtures passed.");
