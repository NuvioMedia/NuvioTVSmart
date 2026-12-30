import assert from "node:assert/strict";
import { test } from "node:test";
import { Platform } from "../index.js";
import { XboxBridge } from "./xboxBridge.js";
import {
  applyXboxTextEntryResult,
  dispatchXboxControllerInput,
  findEditableFieldForXboxKeyboard,
  getXboxTextInputDescriptor,
  mapXboxControllerAction
} from "./xboxControllerMap.js";

function createFakeTarget() {
  const dispatched = [];
  return {
    dispatched,
    dispatchEvent(event) {
      dispatched.push({
        type: event.type,
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        keyName: event.keyName,
        repeat: Boolean(event.repeat)
      });
      return true;
    }
  };
}

test("Xbox D-pad and left stick directions map to arrow keys", () => {
  assert.deepEqual(
    ["up", "down", "left", "right"].map((dir) => mapXboxControllerAction(dir).keyCode),
    [38, 40, 37, 39]
  );
  assert.deepEqual(
    ["up", "down", "left", "right"].map((dir) => mapXboxControllerAction(dir).key),
    ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]
  );
});

test("Xbox A confirms and B maps to Back without closing internal screens", async () => {
  const target = createFakeTarget();
  const fakeDoc = { activeElement: target, body: target };

  await dispatchXboxControllerInput("select", { documentRef: fakeDoc, inPlayer: false });
  assert.equal(target.dispatched.length, 2);
  assert.equal(target.dispatched[0].type, "keydown");
  assert.equal(target.dispatched[0].key, "Enter");
  assert.equal(target.dispatched[0].keyCode, 13);
  assert.equal(target.dispatched[1].type, "keyup");

  target.dispatched.length = 0;
  await dispatchXboxControllerInput("back", { documentRef: fakeDoc, inPlayer: false });
  assert.equal(target.dispatched.length, 2);
  assert.equal(target.dispatched[0].type, "keydown");
  assert.equal(target.dispatched[0].key, "Escape");
  assert.equal(target.dispatched[0].keyCode, 27);
  assert.equal(target.dispatched[0].keyName, "Back");
  assert.equal(target.dispatched[1].type, "keyup");

  // Platform back detection recognizes the dispatched B event
  const prev = globalThis.__NUVIO_PLATFORM__;
  globalThis.__NUVIO_PLATFORM__ = "xbox";
  Platform.current = null;
  try {
    assert.equal(Platform.isBackEvent(target.dispatched[0]), true);
    assert.equal(Platform.normalizeKey(target.dispatched[0]).isBack, true);
  } finally {
    if (prev === undefined) delete globalThis.__NUVIO_PLATFORM__;
    else globalThis.__NUVIO_PLATFORM__ = prev;
    Platform.current = null;
  }
});

test("Xbox bumpers and triggers map to player actions only while in player", () => {
  // Ignored on menus
  for (const button of ["lb", "rb", "lt", "rt", "x", "y", "menu", "view"]) {
    assert.equal(mapXboxControllerAction(button, { inPlayer: false }), null);
  }

  // Active in player
  assert.equal(mapXboxControllerAction("lb", { inPlayer: true }).key, "MediaRewind");
  assert.equal(mapXboxControllerAction("lb", { inPlayer: true }).keyCode, 412);
  assert.equal(mapXboxControllerAction("rb", { inPlayer: true }).key, "MediaFastForward");
  assert.equal(mapXboxControllerAction("rb", { inPlayer: true }).keyCode, 417);
  assert.equal(mapXboxControllerAction("lt", { inPlayer: true }).key, "MediaTrackPrevious");
  assert.equal(mapXboxControllerAction("lt", { inPlayer: true }).keyCode, 177);
  assert.equal(mapXboxControllerAction("rt", { inPlayer: true }).key, "MediaTrackNext");
  assert.equal(mapXboxControllerAction("rt", { inPlayer: true }).keyCode, 176);
  assert.equal(mapXboxControllerAction("x", { inPlayer: true }).key, "MediaPlayPause");
  assert.equal(mapXboxControllerAction("x", { inPlayer: true }).keyCode, 10252);
  assert.equal(mapXboxControllerAction("y", { inPlayer: true }).keyCode, 83);
  assert.equal(mapXboxControllerAction("view", { inPlayer: true }).keyCode, 84);
});

test("Xbox A on editable text field opens native on-screen keyboard and applies result", async () => {
  const events = [];
  const input = {
    tagName: "INPUT",
    type: "search",
    value: "old",
    placeholder: "Search movies",
    disabled: false,
    readOnly: false,
    isConnected: true,
    getAttribute: (name) => (name === "aria-label" ? "" : null),
    dispatchEvent(event) {
      events.push({ type: event.type, key: event.key || null, keyCode: event.keyCode || null });
      return true;
    }
  };
  const fakeDoc = {
    activeElement: input,
    body: createFakeTarget(),
    querySelector: () => null
  };

  assert.equal(findEditableFieldForXboxKeyboard(fakeDoc), input);
  assert.deepEqual(getXboxTextInputDescriptor(input, fakeDoc), {
    label: "Search movies",
    kind: "search",
    value: "old"
  });

  let requested = null;
  const outcome = await dispatchXboxControllerInput("select", {
    documentRef: fakeDoc,
    inPlayer: false,
    requestTextInput: async (descriptor) => {
      requested = descriptor;
      return { text: "Inception", submitted: true };
    }
  });

  assert.equal(outcome.handled, true);
  assert.equal(outcome.openedKeyboard, true);
  assert.deepEqual(requested, { label: "Search movies", kind: "search", value: "old" });
  assert.equal(input.value, "Inception");
  assert.deepEqual(
    events.map((e) => `${e.type}:${e.key || ""}`),
    ["input:", "change:", "keydown:Enter", "keyup:Enter"]
  );
});

test("applyXboxTextEntryResult updates without submitting when user confirmed OK without Enter", () => {
  const events = [];
  const input = {
    value: "",
    isConnected: true,
    dispatchEvent(event) {
      events.push(event.type);
      return true;
    }
  };
  applyXboxTextEntryResult(input, { text: "https://addon.example", submitted: false });
  assert.equal(input.value, "https://addon.example");
  assert.deepEqual(events, ["input", "change"]);
});

test("xboxAdapter bridges WebView2 input events to DOM keyboard events", async (t) => {
  const listeners = [];
  const posted = [];
  const target = createFakeTarget();
  const classes = new Set();

  globalThis.__NUVIO_PLATFORM__ = "xbox";
  globalThis.chrome = {
    webview: {
      postMessage: (msg) => posted.push(msg),
      addEventListener: (name, fn) => {
        if (name === "message") listeners.push(fn);
      },
      removeEventListener: (name, fn) => {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      }
    }
  };
  globalThis.document = {
    documentElement: {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      }
    },
    body: {
      classList: { add: () => {} },
      dispatchEvent: (e) => target.dispatchEvent(e)
    },
    activeElement: target,
    getElementById: (id) => (id === "player" ? { style: { display: "block" } } : null),
    querySelector: () => null
  };
  Platform.current = null;
  XboxBridge.resetForTests();

  t.after(() => {
    XboxBridge.resetForTests();
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.chrome;
    delete globalThis.document;
    Platform.current = null;
  });

  Platform.init();
  assert.equal(Platform.getName(), "xbox");
  assert.equal(Platform.isXbox(), true);
  assert.equal(Platform.isTv(), true);
  assert.equal(posted[0].type, "app.hello");

  // Simulate UWP ControllerBridge sending RB while player is active
  listeners.forEach((fn) => fn({ data: { type: "input", action: "rb", repeat: true } }));
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(target.dispatched[0].key, "MediaFastForward");
  assert.equal(target.dispatched[0].keyCode, 417);
  assert.equal(target.dispatched[0].repeat, true);
  assert.equal(target.dispatched[1].type, "keyup");
});
