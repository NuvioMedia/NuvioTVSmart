import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const internals = new Proxy(
  {
    clamp: (value, low, high) => Math.min(high, Math.max(low, value)),
    escapeHtml: String,
    isSelectKeyCode: (code) => code === 13
  },
  { get: (target, key) => (key in target ? target[key] : () => {}) }
);

async function load(file, number) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  return new Function(
    "internals",
    "PartyRepository",
    "resolveTrackKey",
    "isStreamInfoKey",
    `${source}\nreturn createPlayerScreenMethods${number}();`
  )(
    internals,
    {},
    () => null,
    () => false
  );
}

const methods = [
  await load("./playerScreenMethods-28-unbind-video-events.js", 28),
  await load("./playerScreenMethods-68-load-subtitles.js", 68),
  await load("./playerScreenMethods-69-sync-pointer-focus.js", 69),
  await load("./playerScreenMethods-71-on-key-down.js", 71)
];

const BEFORE_TRACKS = ["playPause", "source", "episodes", "more"];
const WITH_TRACKS = ["playPause", "subtitleDialog", "audioTrack", "source", "episodes", "more"];
const [LEFT, RIGHT, OK] = [37, 39, 13];

function button(action) {
  const node = {
    dataset: { action },
    focused: false,
    classList: {
      toggle(_name, on) {
        node.focused = on;
      }
    },
    focus() {},
    blur() {},
    closest: (selector) => (selector.startsWith(".player-control-btn") ? node : null)
  };
  return node;
}

function openControls() {
  globalThis.document = { activeElement: null };
  const bar = {
    buttons: [],
    set innerHTML(html) {
      this.buttons = Array.from(html.matchAll(/data-action="([^"]*)"/g), ([, action]) =>
        button(action)
      );
    },
    querySelectorAll() {
      return this.buttons;
    }
  };
  const performed = [];
  const screen = Object.assign({}, ...methods, {
    uiRefs: { controlButtons: bar },
    controlsVisible: true,
    controlFocusZone: "buttons",
    controlFocusIndex: 0,
    actions: BEFORE_TRACKS,
    getControlDefinitions() {
      return this.actions.map((action) => ({ action }));
    },
    performControlAction: (action) => performed.push(action)
  });
  for (const name of [
    "isExternalFrameMode",
    "isPostPlayVisible",
    "isPostPlayLoading",
    "isStartupErrorVisible",
    "isSkipIntroButtonFocusable",
    "isNextEpisodeCardFocusable",
    "syncPlayerOverlayLayoutState",
    "syncSkipIntroFocusState",
    "syncNextEpisodeCardFocusState",
    "renderNextEpisodeCard",
    "renderBitmapSubtitleAtCurrentTime",
    "resetControlsAutoHide",
    "resolveMediaAction"
  ]) {
    screen[name] = () => {};
  }
  screen.renderControlButtons();
  return {
    screen,
    bar,
    performed,
    press: (keyCode) => screen.onKeyDown({ keyCode }),
    focused: () => bar.buttons.filter((node) => node.focused).map((node) => node.dataset.action)
  };
}

test("the focus stays on Sources when Subtitles and Audio appear before it", async () => {
  const player = openControls();
  await player.press(RIGHT);
  assert.deepEqual(player.focused(), ["source"]);
  player.screen.actions = WITH_TRACKS;
  player.screen.renderControlButtons();
  assert.deepEqual(player.focused(), ["source"]);
  await player.press(OK);
  assert.deepEqual(player.performed, ["source"]);
});

test("a key pressed before the new buttons are drawn acts from the button on screen", async () => {
  for (const [key, expected] of [
    [LEFT, "audioTrack"],
    [RIGHT, "episodes"]
  ]) {
    const player = openControls();
    await player.press(RIGHT);
    player.screen.actions = WITH_TRACKS;
    await player.press(key);
    assert.deepEqual(player.focused(), [expected]);
  }
  const player = openControls();
  await player.press(RIGHT);
  player.screen.actions = WITH_TRACKS;
  await player.press(OK);
  assert.deepEqual(player.performed, ["source"]);
});

test("the button under the pointer keeps the focus when the new buttons are drawn", () => {
  const player = openControls();
  player.screen.actions = WITH_TRACKS;
  player.screen.syncPointerFocus(player.bar.buttons[2]);
  player.screen.renderControlButtons();
  assert.deepEqual(player.focused(), ["episodes"]);
});

test("the next button takes the focus when the focused one goes away", async () => {
  const player = openControls();
  await player.press(RIGHT);
  player.screen.actions = ["playPause", "episodes", "more"];
  player.screen.renderControlButtons();
  assert.deepEqual(player.focused(), ["episodes"]);
});
