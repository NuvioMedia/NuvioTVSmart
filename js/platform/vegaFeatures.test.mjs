import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  }
};
globalThis.document = {
  addEventListener() {},
  dispatchEvent: () => true,
  getElementById: () => null,
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {} }),
  documentElement: { style: {}, dataset: {}, classList: { contains: () => false, add() {} } },
  body: { classList: { contains: () => false } }
};
globalThis.window = { addEventListener() {}, location: { href: "" } };

const { Platform } = await import("./index.js");
const { vegaAdapter } = await import("./adapters/vegaAdapter.js");
const { webosAdapter } = await import("./adapters/webosAdapter.js");
const { tizenAdapter } = await import("./adapters/tizenAdapter.js");
const { browserAdapter } = await import("./adapters/browserAdapter.js");
const { createPlayerScreenMethods74 } =
  await import("../ui/screens/player/playerScreenMethods-74-automatic-subtitle-sync.js");

afterEach(() => {
  Platform.current = null;
  delete globalThis.ReactNativeWebView;
});

test("Vega exit asks the shell to end the app", () => {
  const sent = [];
  globalThis.ReactNativeWebView = { postMessage: (message) => sent.push(JSON.parse(message)) };
  Platform.current = vegaAdapter;
  Platform.exitApp();
  assert.deepEqual(sent, [{ type: "exit" }]);
});

test("AutoSync runs on every TV platform and not in a browser", () => {
  const reaches = (adapter) => {
    Platform.current = adapter;
    let reached = false;
    const screen = {
      ...createPlayerScreenMethods74(),
      getAutomaticSubtitleSyncSettings: () => ({ enabled: true }),
      isLivePlayback() {
        reached = true;
        return true;
      }
    };
    screen.maybeRunAutomaticSubtitleSync({ url: "https://example.test/a.srt", lang: "it" });
    return reached;
  };
  assert.deepEqual([webosAdapter, tizenAdapter, vegaAdapter, browserAdapter].map(reaches), [
    true,
    true,
    true,
    false
  ]);
});
