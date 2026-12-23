import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (
  await readFile(new URL("./playerScreenMethods-38-schedule-playback-stall-guard.js", import.meta.url), "utf8")
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
const internalsWith = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => false) });

function createScreen({ controller = {}, ...state } = {}) {
  const timers = [];
  const plays = [];
  const api = new Function(
    "internals",
    "setTimeout",
    "console",
    `${source}\nreturn createPlayerScreenMethods38();`
  )(
    internalsWith({
      PlayerController: { playbackEngine: "native-file", video: { readyState: 4 }, ...controller },
      Environment: { isWebOS: () => false, isTizen: () => false }
    }),
    (run, delay) => timers.push({ run, delay }),
    { warn() {}, info() {} }
  );
  const target = Object.assign(api, {
    position: 600,
    activePlaybackUrl: "http://example.test/a.mkv",
    hasPresentedPlaybackFrame: true,
    loadingVisible: false,
    bufferingActive: true,
    paused: false,
    startupAudioGateActive: false,
    pendingPlaybackRestore: null,
    fullBufferRebuild: null,
    getPlaybackCurrentSeconds: () => target.position,
    getPlaybackDurationSeconds: () => 3600,
    getPlaybackStallTimeoutMs: () => 15000,
    getCurrentStreamCandidate: () => ({ id: "s1" }),
    playStreamByUrl: (url, options) => plays.push({ url, options }),
    ...state
  });
  const screen = new Proxy(target, { get: (object, key) => (key in object ? object[key] : () => false) });
  const fire = () => timers.shift().run();
  return { screen, timers, plays, fire };
}

test("a frozen position with a full buffer rebuilds the player at the same position", async () => {
  const { screen, timers, plays, fire } = createScreen();
  screen.schedulePlaybackStallGuard();
  await fire();
  assert.equal(plays.length, 0, "the position is watched before anything is rebuilt");
  assert.equal(timers[0].delay, 2000);
  await fire();
  assert.equal(plays.length, 1);
  assert.equal(plays[0].options.forceEngine, "native-file");
  assert.equal(plays[0].options.preservePendingRestore, true);
  assert.deepEqual(
    [screen.pendingPlaybackRestore.timeSeconds, screen.pendingPlaybackRestore.paused],
    [600, false]
  );
});

test("the same spot is rebuilt once, another spot again", async () => {
  const { screen, plays, fire, timers } = createScreen({
    fullBufferRebuild: { url: "http://example.test/a.mkv", seconds: 595 }
  });
  screen.schedulePlaybackStallGuard();
  await fire();
  assert.equal(plays.length + timers.length, 0);
  assert.equal(screen.bufferingActive, false);
  screen.bufferingActive = true;
  screen.position = 900;
  screen.schedulePlaybackStallGuard();
  await fire();
  await fire();
  assert.equal(plays.length, 1);
});

test("a position that moves only hides the spinner", async () => {
  const { screen, plays, fire } = createScreen();
  screen.schedulePlaybackStallGuard();
  await fire();
  screen.position = 602;
  await fire();
  assert.equal(plays.length, 0);
  assert.equal(screen.bufferingActive, false);
});

test("a start that never moves is rebuilt once and keeps the resume position", async () => {
  const restore = { timeSeconds: 1200, paused: false };
  const { screen, timers, plays, fire } = createScreen({
    hasPresentedPlaybackFrame: false,
    loadingVisible: true,
    position: 0,
    pendingPlaybackRestore: restore
  });
  screen.schedulePlaybackStallGuard();
  await fire();
  await fire();
  assert.equal(plays.length, 1);
  assert.equal(screen.pendingPlaybackRestore, restore);
  // Stuck again after the resume seek landed: same spot, so no second rebuild.
  screen.position = 1201;
  screen.schedulePlaybackStallGuard();
  await fire();
  assert.equal(plays.length, 1);
  assert.equal(timers[0].delay, 1000);
});

test("live, unknown duration, ended, held audio and a buffer still filling are left alone", async () => {
  for (const options of [
    { controller: { isLivePlaybackItemType: () => true } },
    { controller: { isPlaybackEnded: () => true } },
    { controller: { isWebOsDtsAudioBuffering: () => true } },
    { getPlaybackDurationSeconds: () => 0 },
    { getPlaybackDurationSeconds: () => NaN },
    { startupAudioGateActive: true }
  ]) {
    const { screen, timers, plays, fire } = createScreen(options);
    screen.schedulePlaybackStallGuard();
    await fire();
    assert.equal(plays.length + timers.length, 0, JSON.stringify(Object.keys(options)));
  }
  const filling = createScreen({ controller: { video: { readyState: 2 } } });
  assert.equal(filling.screen.fullBufferRebuild, null);
  filling.screen.schedulePlaybackStallGuard();
  await filling.fire();
  assert.equal(filling.plays.length, 0);
});
