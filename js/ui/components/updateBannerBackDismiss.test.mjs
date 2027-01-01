import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (await readFile(new URL("./updateBanner.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

function fakeElement() {
  return {
    className: "",
    style: {},
    dataset: {},
    listeners: {},
    children: [],
    scrollHeight: 0,
    clientHeight: 0,
    scrollTop: 0,
    tabIndex: -1,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    setAttribute() {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

let lastDialog = null;
class StubDialog {
  constructor(options) {
    this.options = options;
    lastDialog = this;
  }
  mount() {}
  _dismiss(reason) {
    this.dismissed = reason;
    this.options.onDismiss?.(reason);
  }
}

let overlayHandler = null;
const document = {
  body: fakeElement(),
  createElement: fakeElement,
  createTextNode: () => fakeElement(),
  addEventListener() {}
};
const context = vm.createContext({
  document,
  window: { clearInterval() {}, clearTimeout() {}, setInterval() {}, setTimeout() {} },
  I18n: { t: (_key, _params, { fallback }) => fallback },
  FocusEngine: { setOverlayHandler: (handler) => (overlayHandler = handler) },
  focusWithoutScroll() {},
  NuvioDialog: StubDialog,
  requestAnimationFrame() {},
  setTimeout() {}
});
vm.runInContext(
  `${source}
  globalThis.__initUpdateBanner = initUpdateBanner;
  globalThis.__openReleaseNotes = openReleaseNotes;
  globalThis.__setRenderArgs = (args) => { renderArgs = args; };`,
  context
);

test("webOS Back dismisses the release notes dialog", () => {
  context.__initUpdateBanner();
  context.__setRenderArgs({
    state: {
      update: {
        tag: "2.0.0",
        title: "Nuvio TV 2.0.0",
        notes: "Release notes"
      }
    }
  });
  context.__openReleaseNotes();
  assert.equal(overlayHandler.consumeBackRequest(), true);
  assert.equal(lastDialog.dismissed, "back");
  assert.equal(overlayHandler.consumeBackRequest(), false);
});
