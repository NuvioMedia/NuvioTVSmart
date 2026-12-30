import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");

async function startDash({ tizen = false } = {}) {
  Platform.isTizen = () => tizen;
  Platform.isWebOS = () => !tizen;
  const steps = [];
  const stop = new Error("engine chosen");
  const player = Object.assign(Object.create(PlayerController), {
    video: {
      canPlayType: () => "",
      pause() {},
      removeAttribute() {},
      load() {},
      querySelectorAll: () => [],
      addEventListener() {},
      dispatchEvent() {}
    },
    flushCurrentProgress: async () => {},
    teardownAdaptiveInstances() {},
    teardownAvPlay() {},
    resetNativeMediaState() {},
    resolveRemoteMediaSourceType: async (_url, type) => type,
    ensureAdaptiveLibrariesForSource: async (_type, engine) => steps.push(`load ${engine}`),
    choosePlaybackEngine() {
      steps.push("choose");
      throw stop;
    }
  });
  await player
    .play("https://example.test/film.mpd", { mediaSourceType: "application/dash+xml" })
    .catch((error) => assert.equal(error, stop));
  return steps;
}

test("dash.js is loaded before choosing the engine, which only offers it once loaded", async () => {
  assert.deepEqual(await startDash(), ["load dash.js", "choose"]);
});

test("Tizen keeps choosing first: AVPlay opens DASH there", async () => {
  assert.deepEqual(await startDash({ tizen: true }), ["choose"]);
});
