import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.Worker = class {};
const { Platform } = await import("../index.js");
const { WebOsLunaService } = await import("./webosLunaService.js");
const { createWebOsDtsAudioMethods } = await import("./webosDtsAudioTranscoder.js");
Platform.isWebOS = () => true;
WebOsLunaService.isAvailable = () => true;
// The service does not answer: the conversion stays in preparation.
WebOsLunaService.request = () => new Promise(() => {});

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

async function startDirectly(position) {
  const loads = [];
  const seeks = [];
  const video = Object.assign(new EventTarget(), {
    paused: true,
    muted: false,
    readyState: 0,
    currentTime: 0,
    pause() {},
    play: async () => {}
  });
  const player = {
    ...createWebOsDtsAudioMethods(),
    playRequestToken: 1,
    startupAudioGateActive: true,
    webOsDtsAudioFailures: new Set(),
    currentPlaybackUrl: "http://example.test/film.mkv",
    video,
    isUsingNativePlayback: () => true,
    emitVideoEvent() {},
    resume() {},
    resetNativeMediaState() {},
    applyNativeSource: (url) => loads.push(url),
    seekWebOsExactly: (seconds) => Boolean(seeks.push(seconds)),
    requestConfirmedWebOsAudioTrackSelection() {}
  };
  const started = await player.startReplacementSource(
    () => () =>
      player.setWebOsAudioTrackWithDtsConversion(
        { sourceTrackId: 2 },
        1,
        1,
        "embedded",
        true,
        false,
        position
      )
  );
  assert.equal(started, true);
  player.isPlaying = true;
  return { player, video, loads, seeks };
}

test("a direct start counts as playing, not as paused by the viewer", async () => {
  const { player } = await startDirectly(885);
  assert.equal(player.webOsDtsAudioState.controlPaused, false);
  player.stopWebOsDtsAudioTranscode();
});

test("another track chosen before the conversion is ready loads the file at the same position", async () => {
  const { player, video, loads, seeks } = await startDirectly(885);
  player.setWebOsAudioTrackWithDtsConversion({ sourceTrackId: 1 }, 0, 0, "embedded", false, true);
  await settle();
  assert.equal(loads.length, 1);
  assert.equal(player.webOsDtsAudioState.controlPaused, false);
  Object.assign(video, { readyState: 1, duration: 7200 });
  video.dispatchEvent(new Event("loadedmetadata"));
  await settle();
  assert.deepEqual(seeks, [885]);
  assert.equal(player.webOsDtsAudioState.needsRestore, false);
  player.stopWebOsDtsAudioTranscode();
});

test("a position past the end of a shorter version starts just before its end", async () => {
  const { player, video, seeks } = await startDirectly(7080);
  player.setWebOsAudioTrackWithDtsConversion({ sourceTrackId: 1 }, 0, 0, "embedded", false, true);
  await settle();
  Object.assign(video, { readyState: 1, duration: 6900 });
  video.dispatchEvent(new Event("loadedmetadata"));
  await settle();
  assert.deepEqual(seeks, [6897]);
  player.stopWebOsDtsAudioTranscode();
});
