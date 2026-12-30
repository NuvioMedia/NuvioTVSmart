// Tizen must start as soon as AVPlay lists every track, even when none of them
// is in the preferred language, and still wait when the list can be incomplete.
import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { Platform } = await import("../js/platform/index.js");
const { TizenCapabilities } = await import("../js/platform/tizen/tizenCapabilities.js");
const { PlayerController } = await import("../js/core/player/playerController.js");
const load = async (name) => import(`../js/ui/screens/player/${name}.js`);
const { createPlayerScreenMethods39 } = await load("playerScreenMethods-39-refresh-track-dialogs");
const { createPlayerScreenMethods50 } = await load(
  "playerScreenMethods-50-scroll-subtitle-rail-node-into-view"
);
const { createPlayerScreenMethods51 } = await load(
  "playerScreenMethods-51-get-startup-preferred-subtitle-language-targets"
);
const { createPlayerScreenMethods52 } = await load(
  "playerScreenMethods-52-apply-startup-audio-fallback"
);

const MP4 = "http://example.test/movie.mp4";
const MKV = "http://example.test/movie.mkv";

function withTizen(languages, overrides, run) {
  const previous = {
    isTizen: Platform.isTizen,
    get: TizenCapabilities.get,
    Worker: globalThis.Worker,
    isUsingAvPlay: PlayerController.isUsingAvPlay,
    getAvPlayAudioTracks: PlayerController.getAvPlayAudioTracks
  };
  let tracks = languages.map((language) => ({ language }));
  let selected = 0;
  const applied = [];
  const noop = () => {};
  const screen = {
    ...createPlayerScreenMethods39(),
    ...createPlayerScreenMethods50(),
    ...createPlayerScreenMethods51(),
    ...createPlayerScreenMethods52(),
    url: MP4,
    playerRouteActive: true,
    startupTrackPreferenceReady: true,
    embeddedAudioTracks: [],
    embeddedAudioLoading: true,
    trackDiscoveryInProgress: true,
    getTrackProbeUrl: () => screen.url,
    getCurrentStreamFilenameHint: () => "",
    canDiscoverEmbeddedAudioTracks: () => true,
    isEmbeddedTrackDiscoverySupported: () => true,
    getStartupPreferredAudioLanguageTargets: () => ["fr"],
    findRememberedAudioOption: () => null,
    getAudioEntries: () =>
      tracks.map((track, index) => ({
        id: `audio-avplay-${index}`,
        selected: index === selected,
        avplayAudioTrackIndex: index,
        track
      })),
    applyAudioTrack: (index) => {
      applied.push(index);
      selected = index;
    },
    invalidateTrackDialogCaches: noop,
    syncTrackState: noop,
    syncSubtitleDialogSession: noop,
    ensureSupportedAudioTrackSelected: noop,
    applyStartupSubtitlePreference: noop,
    refreshSubtitleCueStyles: noop,
    renderControlButtons: noop,
    ...overrides
  };
  Platform.isTizen = () => true;
  TizenCapabilities.get = () => ({ engineFsServicePackaged: true, tizenMajorVersion: 6 });
  globalThis.Worker = function Worker() {};
  PlayerController.isUsingAvPlay = () => true;
  PlayerController.getAvPlayAudioTracks = () => tracks;
  try {
    run({
      screen,
      applied,
      publish: (...next) => {
        tracks = next.map((language) => ({ language }));
      }
    });
  } finally {
    clearTimeout(screen.startupAudioPreferenceRetryTimer);
    Platform.isTizen = previous.isTizen;
    TizenCapabilities.get = previous.get;
    globalThis.Worker = previous.Worker;
    PlayerController.isUsingAvPlay = previous.isUsingAvPlay;
    PlayerController.getAvPlayAudioTracks = previous.getAvPlayAudioTracks;
  }
}

test("an MP4 without the preferred language starts at once with its own track", () =>
  withTizen(["en"], {}, ({ screen, applied }) => {
    screen.refreshTrackDialogs();
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.equal(screen.startupAudioPreferenceRetryTimer || null, null);
    assert.deepEqual(applied, []);
  }));

test("the preferred track is still selected when the MP4 has it", () =>
  withTizen(["en", "fr"], {}, ({ screen, applied }) => {
    screen.refreshTrackDialogs();
    assert.equal(screen.startupAudioPreferenceApplied, true);
    assert.deepEqual(applied, [1]);
  }));

test("a preferred track listed after the start replaces the fallback once", () =>
  withTizen(["en"], {}, ({ screen, applied, publish }) => {
    screen.refreshTrackDialogs();
    publish("en", "fr");
    screen.refreshTrackDialogs();
    screen.refreshTrackDialogs();
    assert.deepEqual(applied, [1]);
    assert.equal(screen.startupAudioPreferenceApplied, true);
  }));

test("a selected preferred track needs one lookup and a later change is still detected", (t) =>
  withTizen(
    ["fr", "en"],
    { startupAudioPreferenceApplied: true },
    ({ screen, applied, publish }) => {
      const collect = t.mock.method(screen, "collectAudioOptionItems");
      screen.refreshTrackDialogs();
      assert.equal(collect.mock.callCount(), 1);
      assert.deepEqual(applied, []);

      publish("en", "fr");
      screen.refreshTrackDialogs();
      assert.deepEqual(applied, [1]);

      collect.mock.resetCalls();
      screen.refreshTrackDialogs();
      assert.equal(collect.mock.callCount(), 0);
    }
  ));

test("a second track marked selected does not hide a mismatch on the first", () =>
  withTizen(
    [],
    {
      startupAudioPreferenceApplied: true,
      getAudioEntries: () => [
        { id: "audio-manifest-main", selected: true, track: { language: "en" } },
        { id: "audio-manifest-main", selected: true, track: { language: "fr" } }
      ]
    },
    ({ screen, applied }) => {
      screen.refreshTrackDialogs();
      assert.deepEqual(applied, [1]);
    }
  ));

test("a saved track takes priority even when the current language matches", () =>
  withTizen(
    ["fr", "fr"],
    {
      startupAudioPreferenceApplied: true,
      rememberedAudioTrackPreference: { name: "VFF" },
      findRememberedAudioOption() {
        return this.collectAudioOptionItems()[1];
      }
    },
    ({ screen, applied }) => {
      screen.refreshTrackDialogs();
      assert.deepEqual(applied, [1]);
    }
  ));

test("a late preferred track does not replace the viewer's choice", () =>
  withTizen(["en"], {}, ({ screen, applied, publish }) => {
    screen.refreshTrackDialogs();
    screen.userAudioTrackSelected = true;
    publish("en", "fr");
    screen.refreshTrackDialogs();
    assert.deepEqual(applied, []);
  }));

for (const [name, languages, overrides] of [
  ["AVPlay has not listed its tracks", [], {}],
  ["a track has no language", ["en", ""], {}],
  [
    "a saved track is not recognized yet",
    ["en"],
    { rememberedAudioTrackPreference: { name: "VFF" } }
  ],
  ["an MKV can hold a convertible track AVPlay omits", ["en"], { url: MKV }]
]) {
  test(`startup keeps waiting while ${name}`, () =>
    withTizen(languages, overrides, ({ screen }) => {
      screen.refreshTrackDialogs();
      assert.ok(!screen.startupAudioPreferenceApplied);
      assert.ok(screen.startupAudioPreferenceRetryDeadline > Date.now());
    }));
}

test("an MKV starts as soon as its header has been read", () =>
  withTizen(
    ["en"],
    { url: MKV, lastEmbeddedTrackProbeUrl: MKV, embeddedAudioTracks: [{ language: "en" }] },
    ({ screen }) => {
      screen.refreshTrackDialogs();
      assert.equal(screen.startupAudioPreferenceApplied, true);
    }
  ));
