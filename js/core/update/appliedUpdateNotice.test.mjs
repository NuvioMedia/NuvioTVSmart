import assert from "node:assert/strict";
import test from "node:test";
import { Platform } from "../../platform/index.js";

test("an update applied in the background shows its notices on return, once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const entry = { version: "1.10.0", title: "1.10.0", notes: "", shellChanged: true, auto: true };
  let state = { active: entry };
  const elements = [];
  const visibility = new Set();
  const makeElement = () => {
    const classes = new Set();
    const element = {
      style: { setProperty() {}, removeProperty() {} },
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name),
        toggle() {}
      },
      setAttribute() {},
      addEventListener() {},
      appendChild() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ height: 0 })
    };
    elements.push(element);
    return element;
  };
  globalThis.window = globalThis;
  globalThis.addEventListener = () => {};
  // Offline: the scheduled release check stays out of this test.
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.document = {
    hidden: true,
    documentElement: makeElement(),
    body: makeElement(),
    createElement: makeElement,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => type === "visibilitychange" && visibility.add(fn),
    removeEventListener: (type, fn) => visibility.delete(fn)
  };
  globalThis.NuvioUpdateLoader = {
    fromUpdate: true,
    running: "1.10.0",
    read: () => ({ ...state }),
    write: (next) => {
      state = next;
      return true;
    }
  };
  Platform.current = { name: "tizen" };
  const setHidden = (hidden) => {
    document.hidden = hidden;
    [...visibility].forEach((fn) => fn());
  };
  const shown = (id) =>
    elements.some((element) => element.id === id && element.classList.contains("is-visible"));

  const { initUpdateController } = await import("./updateController.js");
  initUpdateController({ currentVersion: "1.10.0" });
  t.mock.timers.tick(10000);
  assert.equal(state.announced, undefined);
  assert.equal(shown("app-update-toast"), false);

  setHidden(false);
  assert.equal(state.announced, "1.10.0");
  assert.equal(shown("app-update-toast"), true);
  assert.equal(shown("app-update-banner-host"), true);
  t.mock.timers.tick(3000);
  assert.equal(shown("app-update-toast"), false);

  setHidden(true);
  setHidden(false);
  assert.equal(shown("app-update-toast"), false);
});
