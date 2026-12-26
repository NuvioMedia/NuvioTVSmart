import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { isLivePlayback, LiveDurationGrowth, LivePlaybackWatchClock, nextLiveDurationGrowth } =
  await import("./livePlaybackUi.js");

function loadMethodsFile(relativePath, exportName, internals = {}, extraBindings = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const stripped = source
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/export function /g, "function ");
  const extraKeys = Object.keys(extraBindings);
  const extraValues = Object.values(extraBindings);
  return new Function(
    "internals",
    ...extraKeys,
    `"use strict";\n${stripped}\nreturn ${exportName}();`
  )(internals, ...extraValues);
}

test("isLivePlayback caches AVPlay IS_LIVE per stream URL, latches live, and throttles empty/throwing probes", () => {
  let probeCalls = 0;
  let propertyReturn = "0";
  let shouldThrow = false;
  let currentUrl = "https://cdn.example/movie-1.mkv";

  const screen = {
    params: { itemType: "movie" },
    hasPresentedPlaybackFrame: true,
    activePlaybackUrl: currentUrl,
    livePlaybackLatched: false,
    livePlaybackAvPlayProbeKey: null,
    livePlaybackAvPlayProbeRetryAt: 0
  };
  const controller = {
    avplayReady: true,
    avplaySeekInFlight: false,
    get avplayUrl() {
      return currentUrl;
    },
    isUsingAvPlay: () => true,
    getAvPlay: () => ({
      getStreamingProperty: (prop) => {
        assert.equal(prop, "IS_LIVE");
        probeCalls += 1;
        if (shouldThrow) {
          throw new Error("IPC error");
        }
        return propertyReturn;
      }
    })
  };

  // VOD ("0" / "false"): probed once, then cached across repeated steady-state ticks.
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(probeCalls, 1);

  // Switching URL re-probes the new stream and latches live ("1" / "true").
  currentUrl = "https://cdn.example/channel-2.m3u8";
  screen.activePlaybackUrl = currentUrl;
  propertyReturn = "1";
  assert.equal(isLivePlayback(screen, controller), true);
  assert.equal(isLivePlayback(screen, controller), true);
  assert.equal(probeCalls, 2);

  // Resetting latched state & probe key with empty response throttles retries for 5 s.
  screen.livePlaybackLatched = false;
  screen.livePlaybackAvPlayProbeKey = null;
  screen.livePlaybackAvPlayProbeRetryAt = 0;
  propertyReturn = "";
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(probeCalls, 3);
  assert.ok(screen.livePlaybackAvPlayProbeRetryAt > Date.now());

  // Thrown errors also throttle retries rather than hammering IPC every tick.
  screen.livePlaybackAvPlayProbeRetryAt = 0;
  shouldThrow = true;
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(isLivePlayback(screen, controller), false);
  assert.equal(probeCalls, 4);
  assert.ok(screen.livePlaybackAvPlayProbeRetryAt > Date.now());
});

test("initializePlayerMountState and resetLivePlaybackState initialize and clear AVPlay live probe cache", () => {
  const initSource = readFileSync(
    new URL("./playerMountStateInitialization.js", import.meta.url),
    "utf8"
  )
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/export function /g, "function ");
  const initFn = new Function(
    "internals",
    "LivePlaybackWatchClock",
    `"use strict";\n${initSource}\nreturn initializePlayerMountState;`
  )(
    {
      aspectModeIndex: () => 0,
      ASPECT_MODE_DEFINITIONS: [{ id: "fit" }],
      DeviceLocalPlayerPreferences: { getAspectMode: () => "fit" },
      PostPlayRecommendationController: function () {},
      normalizePlayerEpisodeMetadata: (x) => x,
      resolvePostPlayEpisodeMetadataResolved: () => ({}),
      buildPendingPlaybackRestore: () => null,
      SUBTITLE_LANGUAGE_OFF_KEY: "off",
      PLAYER_SPEEDS: [1],
      PAUSE_OVERLAY_DELAY_MS: 5000,
      isSeriesItemType: () => false,
      createTrackDialogCache: () => ({}),
      createSubtitleOptionVirtualState: () => ({}),
      PlayerPanelRows: class {},
      normalizeParentalWarnings: () => []
    },
    LivePlaybackWatchClock
  );

  const screen = { aspectModes: [{ id: "fit" }] };
  initFn.call(screen, {}, "https://cdn.example/movie-1.mkv");
  assert.equal(screen.livePlaybackLatched, false);
  assert.equal(screen.livePlaybackAvPlayProbeKey, null);
  assert.equal(screen.livePlaybackAvPlayProbeRetryAt, 0);

  const methods29 = loadMethodsFile(
    "./playerScreenMethods-29-sync-post-play-player-surface.js",
    "createPlayerScreenMethods29",
    {
      Environment: { isTizen: () => true },
      PlayerController: {},
      PlayerSettingsStore: { get: () => ({}) },
      DeviceLocalPlayerPreferences: { get: () => ({}) },
      Platform: { isTizen: () => true },
      STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.25,
      BUFFERING_SPINNER_STALL_MS: 1200,
      resolveInitialPostPlayDisplayMode: () => "normal"
    },
    { LiveDurationGrowth, isLivePlayback, nextLiveDurationGrowth }
  );

  screen.livePlaybackLatched = true;
  screen.livePlaybackAvPlayProbeKey = "https://cdn.example/channel-2.m3u8";
  screen.livePlaybackAvPlayProbeRetryAt = 123456;
  methods29.resetLivePlaybackState.call(screen);

  assert.equal(screen.livePlaybackLatched, false);
  assert.equal(screen.livePlaybackAvPlayProbeKey, null);
  assert.equal(screen.livePlaybackAvPlayProbeRetryAt, 0);
});
