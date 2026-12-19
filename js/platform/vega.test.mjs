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

test("Vega plugin requests cross the native bridge and settle once", async (t) => {
  const { VegaPluginService } = await import("./vega/vegaPluginService.js");
  const sent = [];
  globalThis.ReactNativeWebView = { postMessage: (message) => sent.push(JSON.parse(message)) };
  t.after(() => {
    delete globalThis.ReactNativeWebView;
    delete globalThis.__NUVIO_VEGA_PLUGIN_REPLY__;
  });
  assert.equal((await VegaPluginService.health()).networkBoundary, true);

  const reply = VegaPluginService.fetch({ requestId: "a", url: "https://example.com/" });
  assert.deepEqual([sent[0].type, sent[0].id], ["plugin-fetch", "a"]);
  globalThis.__NUVIO_VEGA_PLUGIN_REPLY__("a", { status: 200, bodyBase64: "cGnDuQ==" });
  assert.equal((await reply).body, "più");

  const latin = VegaPluginService.fetch({ requestId: "l" });
  globalThis.__NUVIO_VEGA_PLUGIN_REPLY__("l", {
    headers: { "content-type": "text/html; charset=ISO-8859-1" },
    bodyBase64: "cGn5"
  });
  assert.equal((await latin).body, "più");

  const controller = new AbortController();
  const aborted = VegaPluginService.fetch({ requestId: "b" }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(aborted, /cancelled/);
  assert.deepEqual(sent.at(-1), { type: "plugin-cancel", id: "b" });

  await assert.rejects(VegaPluginService.fetch({ requestId: "c" }, { timeoutMs: 1 }), /timed out/);
  await VegaPluginService.cancel({ requestId: "c" });
  assert.equal(sent.filter((entry) => entry.type === "plugin-cancel").length, 2);
});

test("Vega opens only plain HTTPS HLS live streams in the native player", (t) => {
  const sent = [];
  globalThis.__NUVIO_PLATFORM__ = "vega";
  globalThis.ReactNativeWebView = { postMessage: (message) => sent.push(JSON.parse(message)) };
  t.after(() => {
    delete globalThis.__NUVIO_PLATFORM__;
    delete globalThis.ReactNativeWebView;
    Platform.current = null;
  });
  Platform.init();
  const url = "https://example.com/live.m3u8";
  const params = (stream = {}, extra = {}) => ({
    itemType: "tv",
    streamUrl: url,
    preferredStreamId: "live",
    streamCandidates: [{ id: "live", url, ...stream }],
    ...extra
  });
  assert.equal(Platform.openLiveStream(params()), true);
  assert.equal(sent[0].url, url);
  assert.equal(Platform.openLiveStream(params({ clearKeys: {} })), false);
  assert.equal(Platform.openLiveStream(params({ headers: { Referer: "x" } })), false);
  assert.equal(Platform.openLiveStream(params({}, { itemType: "movie" })), false);
  assert.equal(Platform.openLiveStream(params({}, { season: 1 })), false);
  assert.equal(sent.length, 1);
});
