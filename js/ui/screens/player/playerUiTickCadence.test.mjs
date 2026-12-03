import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PLAYER_SLOW_TICK_INTERVAL_MS,
  buildPlayerSlowTickStateKey,
  shouldRunPlayerSlowTick
} from "./playerUiTickCadence.js";

test("the first player tick runs the slow metadata pass", () => {
  assert.equal(
    shouldRunPlayerSlowTick({
      now: 500,
      lastSlowTickAt: 0,
      stateKey: "idle",
      lastStateKey: ""
    }),
    true
  );
});

test("the slow pass is throttled until one second or a state change", () => {
  const stateKey = buildPlayerSlowTickStateKey({ controlsVisible: true, paused: false });
  assert.equal(
    shouldRunPlayerSlowTick({
      now: 1250,
      lastSlowTickAt: 1000,
      stateKey,
      lastStateKey: stateKey
    }),
    false,
    "a 250 ms position tick must not rerun metadata work"
  );
  assert.equal(
    shouldRunPlayerSlowTick({
      now: 1000 + PLAYER_SLOW_TICK_INTERVAL_MS,
      lastSlowTickAt: 1000,
      stateKey,
      lastStateKey: stateKey
    }),
    true
  );
  assert.equal(
    shouldRunPlayerSlowTick({
      now: 1250,
      lastSlowTickAt: 1000,
      stateKey: buildPlayerSlowTickStateKey({ controlsVisible: false, paused: false }),
      lastStateKey: stateKey
    }),
    true,
    "opening or closing an overlay must refresh immediately"
  );
});

test("the slow state key tracks visibility, dialogs and next-up state", () => {
  const base = { controlsVisible: true, paused: false };
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, audioDialogVisible: true })
  );
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, subtitleDialogVisible: true })
  );
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, paused: true })
  );
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, episodePanelVisible: true })
  );
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, parentalGuideVisible: true })
  );
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, partyPanelVisible: true })
  );
  assert.notEqual(
    buildPlayerSlowTickStateKey(base),
    buildPlayerSlowTickStateKey({ ...base, nextEpisodeCardTriggered: true })
  );
});
