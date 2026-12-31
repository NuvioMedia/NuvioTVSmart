import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { userAgent: "Mozilla/5.0 (SMART-TV; Linux; Tizen 9.0) Chrome/120.0", language: "en" }
});
globalThis.HTMLElement = class HTMLElement {};
globalThis.HTMLCanvasElement = class HTMLCanvasElement {
  toBlob() {}
};
const classList = { add() {}, remove() {}, contains: () => false, toggle: () => false };
globalThis.document = {
  documentElement: { dataset: {}, style: { setProperty() {} }, classList },
  body: { classList },
  getElementById: () => ({ style: {}, classList }),
  createElement: () => ({}),
  head: { appendChild() {} },
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = { addEventListener() {}, removeEventListener() {}, navigator, tizen: {} };
globalThis.tizen = window.tizen;
// The scaled copy never arrives.
globalThis.createImageBitmap = async () => ({});
globalThis.fetch = () => new Promise(() => {});

const { Router, StreamBadgeSettingsStore } = await import("./streamScreen.js");
const { requestAddonLogo } = await import("../../../core/media/addonLogoCache.js");
const { createStreamScreenMethods02 } =
  await import("./streamScreenMethods-02-measure-stream-virtual-rows.js");
const { createStreamScreenMethods03 } = await import("./streamScreenMethods-03-mount.js");

function returnFromPlayer(addonLogo) {
  let renders = 0;
  const screen = {
    ...createStreamScreenMethods02(),
    ...createStreamScreenMethods03(),
    bindStreamParty() {},
    stopStreamVirtualization() {},
    cancelAutoPlaySelectionWait() {},
    cancelAutoPlayHardTimeout() {},
    initializeDirectAutoPlayFlow() {},
    maybeAutoResumeStream() {},
    maybeAutoPlayStream() {},
    render: () => (renders += 1)
  };
  void screen.mount(
    {},
    {
      isBackNavigation: true,
      previousRoute: "player",
      restoredState: { streams: [{ addonName: "Demo", addonLogo }], streamSearchCompleted: true }
    }
  );
  return new Promise((resolve) => setTimeout(() => resolve(renders), 20));
}

test("returning from the player waits only for logos that cannot be shown yet", async () => {
  Router.getCurrent = () => "stream";
  StreamBadgeSettingsStore.snapshot = () => ({ showAddonLogo: true });

  const shown = "https://cdn.example.com/shown.png";
  await requestAddonLogo(shown);
  assert.equal(await returnFromPlayer(shown), 1);
  assert.equal(await returnFromPlayer("https://cdn.example.com/unknown.png"), 0);
});
