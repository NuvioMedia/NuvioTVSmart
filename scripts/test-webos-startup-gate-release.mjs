// The webOS startup audio gate can settle after the loading overlay is gone.
// The UI tick must release it and show the parental guide without a user action.
import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { createPlayerScreenMethods30 } =
  await import("../js/ui/screens/player/playerScreenMethods-30-schedule-buffering-spinner-refresh.js");
const { PlayerController } = await import("../js/core/player/playerController.js");

function createScreen({ ready, gateActive = true, shown = false } = {}) {
  const events = [];
  const screen = {
    ...createPlayerScreenMethods30(),
    startupAudioGateActive: gateActive,
    parentalGuideShown: shown,
    isStartupGateReleaseReady: () => ready,
    releaseStartupAudioGate: () => {
      events.push("release");
      screen.startupAudioGateActive = false;
      screen.startupAudioGateDeadline = 0;
    },
    maybeShowParentalGuideOverlay: () => {
      events.push("show");
      if (!screen.startupAudioGateActive) {
        screen.parentalGuideShown = true;
      }
    }
  };
  return { screen, events };
}

test("keeps the gate while audio preference discovery is still pending", () => {
  const { screen, events } = createScreen({ ready: false });

  screen.syncStartupGateAndParentalGuide();

  assert.deepEqual(events, ["show"]);
  assert.equal(screen.startupAudioGateActive, true);
  assert.equal(screen.parentalGuideShown, false);
});

test("releases the gate and shows the parental guide once startup is settled", () => {
  const { screen, events } = createScreen({ ready: true });

  screen.syncStartupGateAndParentalGuide();

  assert.deepEqual(events, ["release", "show"]);
  assert.equal(screen.startupAudioGateActive, false);
  assert.equal(screen.parentalGuideShown, true);
});

test("does not release or show again after the startup sequence completed", () => {
  const { screen, events } = createScreen({ ready: true, gateActive: false, shown: true });

  screen.syncStartupGateAndParentalGuide();

  assert.deepEqual(events, []);
});

test("a user pause during loading is not undone by the gate release", () => {
  const calls = [];
  const previous = PlayerController.setStartupAudioGate;
  PlayerController.setStartupAudioGate = (active, options) => calls.push([active, options]);
  try {
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioGateAllowsNativePlayback: false,
      startupAudioGateDeadline: 0,
      paused: true
    };

    screen.releaseStartupAudioGate();

    assert.equal(screen.startupAudioGateActive, false, "the gate still closes");
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], false);
    assert.equal(calls[0][1].resume, false, "but native playback stays paused");
  } finally {
    PlayerController.setStartupAudioGate = previous;
  }
});

test("the gate still resumes native playback for a running playback", () => {
  const calls = [];
  const previous = PlayerController.setStartupAudioGate;
  PlayerController.setStartupAudioGate = (active, options) => calls.push([active, options]);
  try {
    const screen = {
      ...createPlayerScreenMethods30(),
      startupAudioGateActive: true,
      startupAudioGateAllowsNativePlayback: false,
      startupAudioGateDeadline: 0,
      paused: false
    };

    screen.releaseStartupAudioGate();

    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], false);
    assert.equal(calls[0][1].resume, true);
  } finally {
    PlayerController.setStartupAudioGate = previous;
  }
});
