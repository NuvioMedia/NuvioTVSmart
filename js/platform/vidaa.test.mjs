import assert from "node:assert/strict";
import { test } from "node:test";
import { Platform } from "./index.js";

test("VIDAA is opt-in and keeps text editing separate from remote navigation", (t) => {
  t.after(() => {
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.Hisense_Exit;
    Platform.current = null;
  });
  assert.equal(Platform.getName(), "browser");
  Platform.current = null;
  globalThis.__NUVIO_PLATFORM__ = "vidaa";
  Platform.init();
  assert.equal(Platform.getName(), "vidaa");
  assert.equal(Platform.isTv(), true);
  assert.equal(Platform.isBrowser(), false);
  assert.equal(Platform.getCapabilities().tizenAvplay, false);
  assert.equal(Platform.normalizeKey({ keyCode: 8 }).isBack, true);
  assert.equal(Platform.normalizeKey({ keyCode: 8, target: { tagName: "INPUT" } }).isBack, false);
  assert.equal(Platform.normalizeKey({ keyCode: 23 }).isEnter, true);
  assert.equal(Platform.normalizeKey({ keyCode: 427 }).keyCode, 417);
  assert.equal(Platform.normalizeKey({ keyCode: 428 }).keyCode, 412);
  const toggle = Platform.normalizeKey({ key: "MediaPlayPause", keyCode: 463 });
  assert.equal(toggle.originalKeyCode, 463);
  assert.equal(toggle.keyCode, 10252);
  assert.equal(toggle.isBack, false);
  for (const code of [13, 37, 38, 39, 40, 415, 19, 417, 412]) {
    assert.equal(Platform.normalizeKey({ keyCode: code }).keyCode, code);
  }
  let exits = 0;
  globalThis.Hisense_Exit = () => exits++;
  Platform.exitApp();
  assert.equal(exits, 1);
});

test("Only the embedded test session returns to its host diagnostics", (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "location", descriptor);
    else delete globalThis.location;
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.__NUVIO_VIDAA_PREVIEW__;
    Platform.current = null;
  });
  let target = null;
  globalThis.__NUVIO_PLATFORM__ = "vidaa";
  globalThis.__NUVIO_VIDAA_PREVIEW__ = true;
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: {
      pathname: "/smart/index.html",
      replace: (url) => {
        target = url;
      }
    }
  });
  Platform.exitApp();
  assert.equal(target, "/");
});
