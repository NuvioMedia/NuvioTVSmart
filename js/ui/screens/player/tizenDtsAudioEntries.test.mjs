import assert from "node:assert/strict";
import test from "node:test";

const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: (key) => stored.delete(key)
};
globalThis.__NUVIO_PLATFORM__ = "tizen";
globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__ = true;
globalThis.Worker = class Worker {};

const { PlayerController } = await import("../../../core/player/playerController.js");
const { createPlayerScreenMethods40 } =
  await import("./playerScreenMethods-40-wait-for-initial-embedded-track-bootstrap.js");
const {
  applyTizenConvertibleAudioTrack,
  withTizenConvertibleAudioEntries,
  findTizenAvPlayAudioTrackIndex
} = await import("./tizenDtsAudioEntries.js");
const { localMediaTracksRepository } =
  await import("../../../data/repository/localMediaTracksRepository.js");

// The issue #1645 layout: DTS original first, AC3 commentary second. AVPlay on
// a TV without DTS lists only the commentary, renumbered after the video track.
const embeddedAudioTracks = [
  {
    embeddedTrackIndex: 0,
    sourceTrackId: 2,
    nativeTrackIndex: 0,
    label: "Original",
    language: "en",
    codec: "A_DTS"
  },
  {
    embeddedTrackIndex: 1,
    sourceTrackId: 3,
    nativeTrackIndex: 1,
    label: "Commentary",
    language: "en",
    codec: "A_AC3"
  }
];
const commentary = { avplayTrackIndex: 1, codec: "ac3", channels: "2", language: "en" };
const screen = { embeddedAudioTracks, ...createPlayerScreenMethods40() };
const avplayEntries = [
  { id: "audio-avplay-1", label: "Commentary", selected: true, avplayAudioTrackIndex: 1 }
];

function withPlayback({ tracks, state = null, avplayUrl = "http://source/movie.mkv" }) {
  PlayerController.getAvPlayAudioTracks = () => tracks;
  PlayerController.tizenDtsAudioState = state;
  PlayerController.avplayUrl = avplayUrl;
}

test("lists the DTS track AVPlay hides, in container order", () => {
  withPlayback({ tracks: [commentary] });
  const entries = withTizenConvertibleAudioEntries(screen, avplayEntries);
  assert.deepEqual(
    entries.map((entry) => [entry.id, entry.selected, entry.canTryAudioConversion === true]),
    [
      ["audio-embedded-0", false, true],
      ["audio-avplay-1", true, false]
    ]
  );
  assert.equal(entries[0].supported, false);
  assert.equal(entries[0].embeddedAudioTrackIndex, 0);
});

test("marks a pending conversion as the selection", () => {
  withPlayback({ tracks: [commentary], state: { targetIndex: 0 } });
  const entries = withTizenConvertibleAudioEntries(screen, avplayEntries);
  assert.deepEqual(
    entries.map((entry) => entry.selected),
    [true, false]
  );
  PlayerController.tizenDtsAudioState = { targetIndex: 0, fallingBack: true };
  assert.deepEqual(
    withTizenConvertibleAudioEntries(screen, avplayEntries).map((entry) => entry.selected),
    [false, true]
  );
});

test("lists every source track while AVPlay is still opening the file", () => {
  const list = () =>
    withTizenConvertibleAudioEntries(screen, []).map((entry) => [
      entry.embeddedAudioTrackIndex,
      entry.selected,
      entry.canTryAudioConversion
    ]);
  withPlayback({ tracks: [] });
  assert.deepEqual(list(), [
    [0, false, true],
    [1, false, false]
  ]);
  // Going back to the original file after a conversion.
  withPlayback({ tracks: [], state: { targetIndex: 1, preparing: true } });
  assert.deepEqual(list(), [
    [0, false, true],
    [1, true, false]
  ]);
});

test("keeps the source list while AVPlay plays the converted file", () => {
  const converted = [
    { avplayTrackIndex: 1, codec: "ac3", channels: "6", language: "en" },
    { avplayTrackIndex: 2, codec: "ac3", channels: "2", language: "en" }
  ];
  withPlayback({
    tracks: converted,
    state: { targetIndex: 0, mediaUrl: "http://127.0.0.1:2715/m.mkv" },
    avplayUrl: "http://127.0.0.1:2715/m.mkv"
  });
  const entries = withTizenConvertibleAudioEntries(screen, []);
  assert.deepEqual(
    entries.map((entry) => [
      entry.embeddedAudioTrackIndex,
      entry.selected,
      entry.canTryAudioConversion
    ]),
    [
      [0, true, true],
      [1, false, false]
    ]
  );
  // On the rewritten file the target counts as AC3, so both tracks resolve.
  assert.equal(findTizenAvPlayAudioTrackIndex(screen, 0, 0), 1);
  assert.equal(findTizenAvPlayAudioTrackIndex(screen, 1, 0), 2);
});

test("finds the AVPlay track of a supported track on the original file", () => {
  withPlayback({ tracks: [commentary] });
  assert.equal(findTizenAvPlayAudioTrackIndex(screen, 1), 1);
  assert.equal(findTizenAvPlayAudioTrackIndex(screen, 0), -1);
});

test("leaves the AVPlay list untouched without a hidden DTS or TrueHD track", () => {
  const supportedOnly = { ...screen, embeddedAudioTracks: [embeddedAudioTracks[1]] };
  withPlayback({ tracks: [commentary] });
  assert.equal(withTizenConvertibleAudioEntries(supportedOnly, avplayEntries), avplayEntries);
  const previousWorker = globalThis.Worker;
  delete globalThis.Worker;
  try {
    assert.equal(withTizenConvertibleAudioEntries(screen, avplayEntries), avplayEntries);
  } finally {
    globalThis.Worker = previousWorker;
  }
});

test("picking the converted track that already plays does not convert it again", () => {
  const mediaUrl = "http://127.0.0.1:2715/audio-transcode/x/media.mkv";
  withPlayback({ tracks: [commentary], state: { targetIndex: 0, mediaUrl }, avplayUrl: mediaUrl });
  const restarted = [];
  const original = PlayerController.setTizenAudioTrackWithDtsConversion;
  PlayerController.setTizenAudioTrackWithDtsConversion = ({ embeddedIndex }) =>
    restarted.push(embeddedIndex) > 0;
  const host = {
    ...screen,
    getEmbeddedAudioTrackByEmbeddedIndex: (index) => embeddedAudioTracks[index],
    invalidateTrackDialogCaches() {},
    refreshTrackDialogs() {}
  };
  const pick = (index) =>
    applyTizenConvertibleAudioTrack(host, {
      embeddedAudioTrackIndex: index,
      canTryAudioConversion: index === 0
    });
  try {
    assert.equal(pick(0), true);
    assert.deepEqual(restarted, []);
    pick(1);
    PlayerController.tizenDtsAudioState.fallingBack = true;
    pick(0);
    assert.deepEqual(restarted, [1, 0]);
  } finally {
    PlayerController.setTizenAudioTrackWithDtsConversion = original;
  }
});

test("a failed track read keeps the names already known", async () => {
  const probeUrl = "http://source/movie.mkv";
  const host = {
    ...createPlayerScreenMethods40(),
    embeddedAudioTracks,
    embeddedSubtitleTracks: [],
    lastEmbeddedTrackProbeUrl: probeUrl,
    getTrackProbeUrl: () => probeUrl,
    getCurrentStreamFilenameHint: () => "",
    canDiscoverEmbeddedSubtitleTracks: () => true,
    canDiscoverEmbeddedAudioTracks: () => true,
    normalizeEmbeddedSubtitleTracks: () => [],
    normalizeEmbeddedAudioTracks: () => [],
    maybeReapplyTizenStartupAudioPreference: () => false,
    warmBitmapSubtitleSharedResources() {},
    refreshTrackDialogs() {}
  };
  const getTracks = localMediaTracksRepository.getTracks;
  localMediaTracksRepository.getTracks = async () => [];
  try {
    await host.loadEmbeddedSubtitleTracks();
    assert.equal(host.embeddedAudioTracks, embeddedAudioTracks);
    assert.equal(host.embeddedAudioLoading, false);
  } finally {
    localMediaTracksRepository.getTracks = getTracks;
  }
});
