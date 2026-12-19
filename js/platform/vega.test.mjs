import assert from "node:assert/strict";
import { test } from "node:test";
import { Platform } from "./index.js";

test("Vega wrapper uses web playback and TV remote navigation", (t) => {
  t.after(() => {
    delete globalThis.__NUVIO_PLATFORM__;
    Platform.current = null;
  });
  globalThis.__NUVIO_PLATFORM__ = "vega";
  const adapter = Platform.init();
  assert.equal(Platform.getName(), "vega");
  assert.equal(Platform.getDeviceLabel(), "Amazon Vega OS");
  assert.equal(adapter.getCapabilities().nativeVideo, true);
  assert.equal(Platform.isTizen(), false);
  assert.equal(Platform.isWebOS(), false);
  assert.equal(adapter.isBackEvent({ key: "BrowserBack" }), true);
  assert.equal(adapter.normalizeKey({ key: "ArrowRight" }).keyCode, 39);
});

test("Vega loads packaged translations without requesting local JSON", async (t) => {
  const { I18n } = await import("../i18n/index.js?vega");
  t.after(() => {
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.document;
  });
  const paths = [];
  globalThis.__NUVIO_PLATFORM__ = "vega";
  globalThis.document = {
    createElement: () => ({ remove() {} }),
    head: {
      appendChild(script) {
        paths.push(script.src);
        script.messages = { test_key: "Prova" };
        script.onload();
      }
    }
  };
  await I18n.init("it");
  assert.deepEqual(paths, ["res/i18n/it.js"]);
  assert.equal(I18n.t("test_key"), "Prova");
});
