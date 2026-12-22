import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const load = async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8"));
// Anything a test does not name is a function that does nothing.
const internalsWith = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => {}) });

const candidate = await load("./playerScreenMethods-35-play-stream-candidate.js");

function createScreen(paused) {
  const timers = [];
  let fallbacks = 0;
  const internals = internalsWith({
    PlayerSettingsStore: {
      get: () => ({
        streamAutoPlayFallbackMaxSources: 3,
        streamAutoPlayFallbackStartupTimeoutSeconds: 15
      })
    }
  });
  const api = new Function(
    "internals",
    "isSourceFallbackActive",
    "setTimeout",
    "clearTimeout",
    "console",
    `${candidate}\nreturn createPlayerScreenMethods35();`
  )(
    internals,
    () => true,
    (run) => timers.push(run),
    () => {},
    { warn() {}, info() {} }
  );
  const screen = Object.assign(Object.create(api), {
    paused,
    autoSelectedSourceKey: "a",
    activePlaybackUrl: "http://example.test/a.mp4",
    playerMountToken: 1,
    sourceFallbackAttempts: 0,
    hasPresentedPlaybackFrame: false,
    isActiveMountToken: () => true,
    schedulePlaybackStallGuard() {},
    tryFallbackToNextSourceAfterError() {
      fallbacks += 1;
      return true;
    }
  });
  return { screen, timers, fallbacks: () => fallbacks };
}

test("a source is not given up while the viewer has paused it", () => {
  const { screen, timers, fallbacks } = createScreen(true);
  screen.scheduleSourceStartupTimeout();
  timers.shift()();
  assert.equal(fallbacks(), 0);
});

test("PLAY gives the source its full time again and then falls back", () => {
  const { screen, timers, fallbacks } = createScreen(true);
  screen.paused = false;
  screen.restartStartupWaitOnPlay();
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.equal(fallbacks(), 1);
});

test("PLAY after the first picture starts no startup timer", () => {
  const { screen, timers } = createScreen(false);
  screen.hasPresentedPlaybackFrame = true;
  screen.restartStartupWaitOnPlay();
  assert.equal(timers.length, 0);
});
