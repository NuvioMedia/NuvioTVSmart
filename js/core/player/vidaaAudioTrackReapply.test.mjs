import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const storage = new Map();
const originalLocalStorage = globalThis.localStorage;
globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");

const originalGetName = Platform.getName;
afterEach(() => {
  Platform.getName = originalGetName;
});
globalThis.localStorage = originalLocalStorage;

function makeController() {
  const history = [];
  const makeTrack = (index) => {
    let enabled = false;
    let selected = false;
    return {
      get enabled() {
        return enabled;
      },
      set enabled(value) {
        enabled = Boolean(value);
        history.push([index, "enabled", enabled]);
      },
      get selected() {
        return selected;
      },
      set selected(value) {
        selected = Boolean(value);
        history.push([index, "selected", selected]);
      }
    };
  };
  const controller = Object.create(PlayerController);
  controller.video = { audioTracks: [makeTrack(0), makeTrack(1)] };
  controller.video.textTracks = [];
  return { controller, history };
}

test("VIDAA re-applies a startup audio selection after playback starts", async (t) => {
  Platform.getName = () => "vidaa";
  const { controller, history } = makeController();
  t.after(() => {
    controller.cancelVidaaNativeAudioTrackReapply();
  });

  assert.equal(controller.setNativeAudioTrack(1), true);
  assert.equal(controller.selectedVidaaAudioTrackIndex, 1);
  history.length = 0;

  assert.equal(controller.scheduleVidaaNativeAudioTrackReapply(), true);
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.deepEqual(history, [
    [0, "enabled", true],
    [0, "selected", true],
    [1, "enabled", false],
    [1, "selected", false],
    [0, "enabled", false],
    [0, "selected", false],
    [1, "enabled", true],
    [1, "selected", true]
  ]);
  assert.equal(controller.vidaaAudioReapplyDone, true);
  assert.equal(controller.scheduleVidaaNativeAudioTrackReapply(), false);
});

test("clearing track selections cancels a pending VIDAA audio re-apply", async (t) => {
  Platform.getName = () => "vidaa";
  const { controller, history } = makeController();
  t.after(() => {
    controller.cancelVidaaNativeAudioTrackReapply();
  });

  controller.setNativeAudioTrack(1);
  assert.equal(controller.scheduleVidaaNativeAudioTrackReapply(), true);
  controller.clearWebOsTrackSelections();
  history.length = 0;
  await new Promise((resolve) => setTimeout(resolve, 430));
  assert.deepEqual(history, []);
  assert.equal(controller.selectedVidaaAudioTrackIndex, -1);
});

test("VIDAA defers the audio re-apply until the startup gate is gone and playback is running", async (t) => {
  Platform.getName = () => "vidaa";
  const { controller, history } = makeController();
  controller.video.paused = true;
  controller.startupAudioGateActive = true;
  t.after(() => {
    controller.cancelVidaaNativeAudioTrackReapply();
  });

  controller.setNativeAudioTrack(1);
  history.length = 0;
  assert.equal(controller.scheduleVidaaNativeAudioTrackReapply(), false);
  await new Promise((resolve) => setTimeout(resolve, 360));
  assert.deepEqual(history, []);
  assert.equal(controller.vidaaAudioReapplyDone, false);

  controller.startupAudioGateActive = false;
  assert.equal(controller.scheduleVidaaNativeAudioTrackReapply(), false);
  controller.video.paused = false;
  assert.equal(controller.scheduleVidaaNativeAudioTrackReapply(), true);
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.deepEqual(history.slice(-4), [
    [0, "enabled", false],
    [0, "selected", false],
    [1, "enabled", true],
    [1, "selected", true]
  ]);
  assert.equal(controller.vidaaAudioReapplyDone, true);
});
