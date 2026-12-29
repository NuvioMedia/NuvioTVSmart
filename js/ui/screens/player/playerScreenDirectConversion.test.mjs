import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ||= globalThis;
const { Environment } = await import("../../../platform/environment.js");
const { PlayerController } = await import("../../../core/player/playerController.js");
const { localMediaTracksRepository } =
  await import("../../../data/repository/localMediaTracksRepository.js");
const { createPlayerScreenDirectConversionMethods } =
  await import("./playerScreenDirectConversion.js");
const { PlayerSettingsStore } = await import("../../../data/local/playerSettingsStore.js");
const { Platform } = await import("../../../platform/index.js");
Environment.isWebOS = () => true;
Platform.isWebOS = () => true;

let probes = 0;
let probedTracks = [{ id: 1, type: "audio", codec: "A_DTS" }];
localMediaTracksRepository.getTracks = async () => {
  probes++;
  return probedTracks;
};
let missingCodecs = ["dts", "truehd", "flac"];
let capabilityQueries = 0;
PlayerController.refreshWebOsDeviceInfo = async () => {
  capabilityQueries++;
  PlayerController.webosUnsupportedAudioCodecs = new Set(missingCodecs);
};

function createScreen({ filename = "Film.DTS-HD.MA.mkv", restore = null, option } = {}) {
  probes = 0;
  return {
    ...createPlayerScreenDirectConversionMethods(),
    pendingPlaybackRestore: restore,
    applied: null,
    getCurrentStreamFilenameHint: () => filename,
    getTrackProbeUrl: () => "http://example.test/film.mkv",
    canDiscoverEmbeddedAudioTracks: () => true,
    canDiscoverEmbeddedSubtitleTracks: () => true,
    normalizeEmbeddedAudioTracks: (tracks) => tracks,
    normalizeEmbeddedSubtitleTracks: () => [],
    invalidateTrackDialogCaches() {},
    findRememberedAudioOption: () => null,
    findStartupPreferredAudioOption: () => option,
    applyAudioTrack(index) {
      this.applied = { index, start: this.directConversionStartSeconds };
      PlayerController.webOsDtsAudioState = {};
    }
  };
}
const convertible = {
  requiresAudioConversion: true,
  entryIndex: 1,
  entry: { embeddedAudioTrackIndex: 1 }
};

test("a preferred track that needs converting starts converted at the resume position", async () => {
  const screen = createScreen({ restore: { timeSeconds: 885 }, option: convertible });
  const start = await screen.prepareDirectAudioConversion();
  assert.equal(start(), true);
  assert.deepEqual(screen.applied, { index: 1, start: 885 });
  assert.equal(screen.directConversionStartSeconds, null);
  PlayerController.webOsDtsAudioState = null;
});

test("a playable preferred track starts the original file", async () => {
  const screen = createScreen({ option: { requiresAudioConversion: false, entry: {} } });
  assert.equal(await screen.prepareDirectAudioConversion(), null);
});

test("other releases start without waiting for their track list", async () => {
  const screen = createScreen({ filename: "Film.DDP5.1.mkv", option: convertible });
  capabilityQueries = 0;
  assert.equal(await screen.prepareDirectAudioConversion(), null);
  assert.equal(probes, 0);
  assert.equal(capabilityQueries, 0);
});

test("a TV that plays the codec in the name does not wait for the track list", async () => {
  missingCodecs = ["truehd"];
  const dts = createScreen({ filename: "Film.DTS5.1.mkv", option: convertible });
  assert.equal(await dts.prepareDirectAudioConversion(), null);
  assert.equal(probes, 0);
  const trueHd = createScreen({ filename: "Film.TrueHD7.1.mkv", option: convertible });
  assert.ok(await trueHd.prepareDirectAudioConversion());
  missingCodecs = ["dts", "truehd", "flac"];
});

test("FLAC in the name alone does not wait: those files keep the usual start", async () => {
  const screen = createScreen({ filename: "Film.FLAC.mkv", option: convertible });
  assert.equal(await screen.prepareDirectAudioConversion(), null);
  assert.equal(probes, 0);
});

test("a position known only as a percentage starts the original file", async () => {
  const screen = createScreen({ restore: { progressPercent: 40 }, option: convertible });
  assert.equal(await screen.prepareDirectAudioConversion(), null);
});

test("a file that also has FLAC keeps the usual start", async () => {
  const dtsOnly = probedTracks;
  probedTracks = [...dtsOnly, { id: 2, type: "audio", codec: "A_FLAC" }];
  const screen = createScreen({ option: convertible });
  assert.equal(await screen.prepareDirectAudioConversion(), null);
  probedTracks = dtsOnly;
});

test("the original language has to be known before the choice is certain", async (t) => {
  const settings = PlayerSettingsStore.get();
  t.mock.method(PlayerSettingsStore, "get", () => ({
    ...settings,
    preferredAudioLanguage: "original"
  }));
  const screen = createScreen({ option: convertible });
  assert.equal(await screen.prepareDirectAudioConversion(), null);
  screen.contentLanguage = "ja";
  assert.ok(await screen.prepareDirectAudioConversion());
  const remembered = createScreen();
  remembered.findRememberedAudioOption = () => convertible;
  assert.ok(await remembered.prepareDirectAudioConversion());
});
