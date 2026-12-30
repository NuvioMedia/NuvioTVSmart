import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  APP_ICON_OPTIONS,
  APP_ICON_SETTINGS_KEY,
  getAppIconOption,
  getAppIconOptionById,
  normalizeAppIconOption,
  setAppIconOption
} from "./appIconSettings.js";

function withStorage(run) {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value))
  };
  try {
    return run(storage);
  } finally {
    delete globalThis.localStorage;
  }
}

test("app icon selection persists globally and falls back to original", () => {
  withStorage((storage) => {
    assert.equal(getAppIconOption(), "original");
    assert.equal(setAppIconOption("rose_gold"), "rose_gold");
    assert.equal(storage.get(APP_ICON_SETTINGS_KEY), "rose_gold");
    assert.equal(getAppIconOption(), "rose_gold");
    assert.equal(setAppIconOption("unknown"), "original");
    assert.equal(normalizeAppIconOption(" GRAPHITE "), "graphite");
    assert.equal(getAppIconOptionById("copper").labelFallback, "Copper");
  });
});

test("every app icon option ships splash, icon and banner assets", () => {
  assert.equal(APP_ICON_OPTIONS.length, 6);
  for (const option of APP_ICON_OPTIONS) {
    for (const field of ["icon", "banner", "splashIcon", "splashAnimation"]) {
      const path = fileURLToPath(new URL(`../../../${option[field]}`, import.meta.url));
      assert.equal(existsSync(path), true, `${option.id} missing ${option[field]}`);
    }
    // boot-guard.js swaps the extension for engines before Chromium 66.
    const sheet = option.splashAnimation.replace(".webp", ".jpg");
    assert.equal(existsSync(fileURLToPath(new URL(`../../../${sheet}`, import.meta.url))), true);
  }
});
