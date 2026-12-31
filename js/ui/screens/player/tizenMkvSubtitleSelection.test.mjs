import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { PlayerScreen } = await import("./playerScreen.js");
const {
  Environment,
  PlayerController,
  PlayerSettingsStore,
  localMediaTracksRepository,
  localMediaEmbeddedSubtitleRepository
} = await import("./playerScreenContext.js");
const { initializePlayerMountState } = await import("./playerMountStateInitialization.js");

test("filtered Tizen MKV keeps the source subtitle menu, preferences and text ordinals", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10000 });
  t.mock.method(console, "warn", () => {});
  const saved = { ...PlayerController };
  t.after(() => Object.assign(PlayerController, saved));
  if (!globalThis.document) {
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
  }
  const url = "https://example.test/video.mkv";
  // The packaged track reader strips the Matroska S_ prefix.
  const subtitles = Array.from({ length: 46 }, (_, index) => ({
    id: index + 12,
    type: "text",
    codec: "TEXT/UTF8",
    lang: index === 23 ? "fra" : index === 45 ? "deu" : "eng"
  }));

  const avplay = {
    getTotalTrackInfo: () => [
      { type: "VIDEO", index: 0 },
      { type: "AUDIO", index: 1 }
    ],
    setSilentSubtitle() {
      throw new Error("No native TEXT track");
    }
  };
  t.mock.method(Environment, "isTizen", () => true);
  t.mock.method(PlayerSettingsStore, "get", () => ({
    subtitlesEnabled: true,
    subtitleStyle: { preferredLanguage: "fr" }
  }));
  t.mock.method(PlayerController, "getAvPlay", () => avplay);
  t.mock.method(localMediaTracksRepository, "getTracks", async () => subtitles);
  const windows = [];
  t.mock.method(
    localMediaEmbeddedSubtitleRepository,
    "getWindow",
    async ({ url, trackOrdinal }) => {
      windows.push([url, trackOrdinal]);
      if (windows.length === 2) throw new Error("Temporary failure");
      return { body: `WEBVTT\n\n00:00:10.000 --> 00:00:15.000\nTrack ${trackOrdinal}\n` };
    }
  );
  Object.assign(PlayerController, {
    playbackEngine: "tizen-avplay",
    avplayActive: true,
    avplayReady: true,
    tizenMkvSession: {},
    currentPlaybackUrl: url,
    avplayUrl: "http://localhost/mkv/test/stream.mkv"
  });
  let rendered;
  const screen = {
    ...PlayerScreen,
    aspectModes: [],
    streamCandidates: [{ url }],
    currentStreamIndex: 0,
    getPlaybackCurrentSeconds: () => 11,
    rememberSubtitleTrackSelection() {},
    refreshTrackDialogs() {},
    renderControlButtons() {},
    renderSubtitleDialog() {},
    refreshSubtitleCueStyles() {},
    scheduleEmbeddedSubtitleCueRefresh() {},
    renderHtmlSubtitleOverlayCue(cues) {
      rendered = cues;
    },
    scheduleHtmlSubtitleOverlayRender() {}
  };
  initializePlayerMountState.call(screen, {}, url);
  PlayerController.syncAvPlayTrackInfo({ force: true });
  await screen.loadEmbeddedSubtitleTracks();
  assert.equal(localMediaTracksRepository.getTracks.mock.calls[0].arguments[0], url);

  const entries = screen.getSubtitleEntries("builtIn");
  assert.equal(entries.length, 47);
  assert.ok(entries.every((entry) => !entry.disabled));
  screen.startupAudioPreferenceApplied = true;
  assert.equal(screen.applyStartupSubtitlePreference(), true);
  await new Promise(setImmediate);
  assert.equal(rendered[0]?.text, "Track 23");

  // There are no native TEXT callbacks to fall back to on a transient error.
  assert.equal(screen.selectFirstSubtitleOptionForLanguage("de"), true);
  await new Promise(setImmediate);
  assert.deepEqual(screen.htmlSubtitleCues, []);
  t.mock.timers.tick(5000);
  screen.renderWebOsEmbeddedTextSubtitleAtCurrentTime();
  await new Promise(setImmediate);
  screen.syncTrackState();
  assert.equal(rendered[0]?.text, "Track 45");
  assert.equal(screen.getSubtitleEntries("builtIn")[46].selected, true);
  assert.deepEqual(windows, [
    [url, 23],
    [url, 45],
    [url, 45]
  ]);

  screen.applySubtitleEntry(entries[0]);
  screen.syncTrackState();
  assert.equal(screen.getSubtitleEntries("builtIn")[0].selected, true);
  assert.deepEqual(screen.htmlSubtitleCues, []);
});
