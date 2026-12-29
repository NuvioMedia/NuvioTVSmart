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
  let exits = 0;
  globalThis.Hisense_Exit = () => exits++;
  Platform.exitApp();
  assert.equal(exits, 1);
});
