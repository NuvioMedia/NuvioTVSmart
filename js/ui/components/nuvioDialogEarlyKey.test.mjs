import assert from "node:assert/strict";
import test from "node:test";

// The first focus is set two frames after the dialog is mounted. A key pressed before that must not be undone.

function makeEl() {
  const classes = new Set();
  return {
    dataset: {},
    children: [],
    childNodes: [],
    style: {},
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name)
    },
    setAttribute() {},
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener() {},
    focus() {}
  };
}

const windowListeners = {};
let frames = [];
globalThis.document = { body: makeEl(), createElement: makeEl, addEventListener() {} };
globalThis.window = { addEventListener: (type, fn) => (windowListeners[type] = fn) };
globalThis.requestAnimationFrame = (callback) => frames.push(callback);

const { NuvioDialog } = await import("./nuvioDialog.js");

function runFrame() {
  const due = frames;
  frames = [];
  due.forEach((callback) => callback());
}

function focusedAfterOpening({ pressDown = false, ...options } = {}) {
  frames = [];
  const buttons = ["one", "two", "three"].map((key) => ({ key, label: key }));
  const dialog = new NuvioDialog({ title: "t", buttons, ...options }).mount(makeEl());
  if (pressDown) {
    windowListeners.keydown({ keyCode: 40, preventDefault() {}, stopPropagation() {} });
  }
  runFrame();
  runFrame();
  return dialog._buttonEls
    .filter((el) => el.classList.contains("focused"))
    .map((el) => el.dataset.key);
}

test("Down pressed before the first focus is set keeps its button", () => {
  assert.deepEqual(focusedAfterOpening({ pressDown: true }), ["two"]);
  assert.deepEqual(focusedAfterOpening({ pressDown: true, fullscreen: true }), ["two"]);
});

test("without a key the dialog focuses the button it was asked to", () => {
  assert.deepEqual(focusedAfterOpening(), ["one"]);
  assert.deepEqual(focusedAfterOpening({ initialFocusIndex: 2 }), ["three"]);
});
