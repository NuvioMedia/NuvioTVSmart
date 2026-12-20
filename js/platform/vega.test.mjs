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

test("Vega video element drives the native player", async (t) => {
  const { vegaAdapter } = await import("./adapters/vegaAdapter.js");
  const sent = [];
  const classes = new Set();
  globalThis.ReactNativeWebView = { postMessage: (message) => sent.push(JSON.parse(message)) };
  globalThis.document = {
    documentElement: {
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) }
    }
  };
  t.after(() => {
    delete globalThis.ReactNativeWebView;
    delete globalThis.document;
    delete globalThis.__NUVIO_VEGA_PLAYER__;
    delete globalThis.__NUVIO_VEGA_KEY__;
  });
  const video = new EventTarget();
  const events = [];
  for (const name of ["loadedmetadata", "playing", "pause", "seeked", "error"]) {
    video.addEventListener(name, () => events.push(name));
  }
  vegaAdapter.prepareVideoElement(video);
  const native = (event, state = {}, extra = {}) =>
    globalThis.__NUVIO_VEGA_PLAYER__(sent.at(-1).session, {
      event,
      state: { time: 0, duration: 60, readyState: 4, paused: false, ...state },
      ...extra
    });

  video.loadNativeSource("https://example.com/a.mkv", "", { Referer: "https://example.com/" });
  const open = sent.find((message) => message.op === "open");
  assert.equal(open.headers.Referer, "https://example.com/");
  assert.equal(classes.has("vega-native-video"), true);

  const started = video.play();
  const tracks = [
    { language: "it", enabled: true },
    { language: "en", enabled: false }
  ];
  native("loadedmetadata", {}, { tracks });
  native("playing");
  await started;
  // Reopening the file for another audio track must not restart the page flow.
  native("loadedmetadata", {}, { tracks });
  assert.deepEqual(events, ["loadedmetadata", "playing"]);

  video.audioTracks[1].enabled = true;
  assert.equal(video.audioTracks[0].enabled, false);
  assert.deepEqual([sent.at(-1).op, sent.at(-1).index], ["audio", 1]);

  video.currentTime = 10;
  video.currentTime = 30;
  native("seeked", { time: 10 }, { time: 10 });
  assert.equal(video.seeking, true);
  native("seeked", { time: 30 }, { time: 30 });
  assert.equal(video.seeking, false);
  assert.equal(video.currentTime, 30);

  video.pause();
  native("timeupdate", { time: 31, paused: false });
  assert.equal(video.paused, true);

  const stale = sent.at(-1).session;
  video.removeAttribute("src");
  assert.equal(sent.at(-1).op, "close");
  assert.equal(classes.size, 0);
  globalThis.__NUVIO_VEGA_PLAYER__(stale, { event: "error", state: {} });
  assert.equal(events.includes("error"), false);
});

test("Vega OK edits a text field and the keyboard text reaches the page", async (t) => {
  const { vegaAdapter } = await import("./adapters/vegaAdapter.js");
  const sent = [];
  const keys = [];
  const inputs = [];
  class KeyEvent extends Event {
    constructor(type, init) {
      super(type, init);
      Object.assign(this, { key: init.key, repeat: init.repeat });
    }
  }
  const body = new EventTarget();
  const field = Object.assign(new EventTarget(), {
    value: "",
    type: "text",
    isConnected: true,
    matches: () => true
  });
  for (const target of [body, field]) {
    target.addEventListener("keydown", (event) => keys.push([event.key, event.repeat]));
  }
  field.addEventListener("input", () => inputs.push(field.value));
  globalThis.KeyboardEvent = KeyEvent;
  globalThis.ReactNativeWebView = { postMessage: (message) => sent.push(JSON.parse(message)) };
  globalThis.document = { body, activeElement: body };
  t.after(() => {
    for (const name of ["KeyboardEvent", "ReactNativeWebView", "document"]) delete globalThis[name];
    for (const name of ["KEY", "TEXT", "PLAYER"]) delete globalThis[`__NUVIO_VEGA_${name}__`];
  });
  vegaAdapter.prepareVideoElement(new EventTarget());
  const key = globalThis.__NUVIO_VEGA_KEY__;

  key("down", false);
  key("down", false);
  key("down", true);
  key("skip_forward", false);
  key("unknown", false);
  assert.deepEqual(keys.splice(0), [
    ["ArrowDown", false],
    ["ArrowDown", true],
    ["MediaFastForward", false]
  ]);

  globalThis.document.activeElement = field;
  key("select", false);
  key("select", true);
  assert.equal(sent.at(-1).type, "keyboard");
  assert.deepEqual(keys, []);
  globalThis.__NUVIO_VEGA_TEXT__("mat", false);
  globalThis.__NUVIO_VEGA_TEXT__("mat", true);
  assert.deepEqual(inputs, ["mat"]);
  assert.deepEqual(keys, [["Enter", undefined]]);
});

test("Vega repeats blocked reads natively and never sends a write twice", async (t) => {
  const { installVegaFetch } = await import("./vega/vegaFetch.js");
  const sent = [];
  globalThis.ReactNativeWebView = {
    postMessage: (text) => {
      const message = JSON.parse(text);
      sent.push(message.payload);
      queueMicrotask(() =>
        globalThis.__NUVIO_VEGA_PLUGIN_REPLY__(message.id, {
          status: message.payload.method === "DELETE" ? 204 : 401,
          headers: { "content-type": "application/json" },
          bodyBase64: btoa('{"error":"bad_token"}')
        })
      );
    }
  };
  t.after(() => {
    delete globalThis.ReactNativeWebView;
    delete globalThis.__NUVIO_VEGA_PLUGIN_REPLY__;
  });
  const web = [];
  const scope = {
    fetch: async (url) => {
      web.push(String(url));
      if (String(url).includes("open.example")) return new Response("ok");
      throw new TypeError("Failed to fetch");
    }
  };
  installVegaFetch(scope);
  assert.equal(await (await scope.fetch("https://open.example/a")).text(), "ok");
  assert.equal(sent.length, 0);

  const headers = { Authorization: "Bearer x" };
  const blocked = await scope.fetch("https://closed.example/user", { headers });
  assert.equal(blocked.status, 401);
  assert.deepEqual(await blocked.json(), { error: "bad_token" });
  assert.equal(sent[0].headers.authorization, "Bearer x");
  await scope.fetch("https://closed.example/again");
  assert.equal(web.length, 2);

  await scope.fetch("https://open.example/form", {
    method: "POST",
    body: new URLSearchParams({ magnet: "a b" })
  });
  assert.equal(web.length, 2);
  assert.equal(sent.at(-1).body, "magnet=a+b");
  assert.match(sent.at(-1).headers["content-type"], /x-www-form-urlencoded/);
  assert.equal((await scope.fetch("https://open.example/x", { method: "DELETE" })).status, 204);
});

test("Vega resume identifiers are scoped to one source and profile", async (t) => {
  const { resumeId } = await import("./vega/vegaResume.js");
  let profile = "1";
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => profile }
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const url = "https://example.test/secret/token/movie";
  const id = resumeId(url);
  assert.match(id, /^[a-f0-9]+$/);
  assert.equal(id, resumeId(url));
  assert.notEqual(id, resumeId(url + "2"));
  profile = "2";
  assert.notEqual(id, resumeId(url));
});

test("Vega video element forwards native audio levels and zoom mode", async (t) => {
  const { vegaAdapter } = await import("./adapters/vegaAdapter.js");
  const sent = [];
  const classes = new Set();
  globalThis.ReactNativeWebView = { postMessage: (message) => sent.push(JSON.parse(message)) };
  globalThis.document = {
    documentElement: {
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) }
    }
  };
  t.after(() => {
    delete globalThis.ReactNativeWebView;
    delete globalThis.document;
    delete globalThis.__NUVIO_VEGA_PLAYER__;
  });
  const video = new EventTarget();
  vegaAdapter.prepareVideoElement(video);
  const batches = [];
  video.setAudioLevelListener((batch) => batches.push(batch));
  assert.equal(sent.length, 0);
  assert.equal(video.canMeasureAudio(), false);
  video.loadNativeSource("https://example.com/a.mkv");
  const open = sent.find((message) => message.op === "open");
  assert.equal(open.sampling, true);
  const native = (event, state = {}, extra = {}) =>
    globalThis.__NUVIO_VEGA_PLAYER__(open.session, {
      event,
      state: { time: 0, duration: 60, readyState: 4, paused: false, ...state },
      ...extra
    });
  native(
    "timeupdate",
    { canMeasureAudio: true },
    {
      audioLevels: [{ timeMs: 250, rms: 0.2 }]
    }
  );
  assert.equal(video.canMeasureAudio(), true);
  assert.deepEqual(batches, [[{ timeMs: 250, rms: 0.2 }]]);

  video.currentTime = 5;
  native(
    "timeupdate",
    { canMeasureAudio: true },
    {
      audioLevels: [{ timeMs: 300, rms: 0.1 }]
    }
  );
  assert.equal(batches.length, 1);
  native("seeked", { time: 5, canMeasureAudio: true }, { time: 5 });
  native(
    "timeupdate",
    { canMeasureAudio: true },
    {
      audioLevels: [{ timeMs: 500, rms: 0.3 }]
    }
  );
  assert.equal(batches.length, 2);

  video.setNativeAspect("SLIGHT_ZOOM");
  assert.deepEqual(sent.at(-1), {
    type: "player",
    session: open.session,
    op: "aspect",
    mode: "SLIGHT_ZOOM"
  });
  video.setAudioLevelListener(null);
  assert.deepEqual(sent.at(-1), {
    type: "player",
    session: open.session,
    op: "meter",
    enable: false
  });
});

test("Vega AutoSync sampler consumes native audio level frames", async (t) => {
  globalThis.__NUVIO_PLATFORM__ = "vega";
  t.after(() => delete globalThis.__NUVIO_PLATFORM__);
  const { createVideoAudioSpeechSampler } = await import("../core/player/subtitleAudioSync.js");
  const video = {
    available: true,
    listener: null,
    canMeasureAudio() {
      return this.available;
    },
    setAudioLevelListener(listener) {
      this.listener = listener;
    }
  };
  const sampler = createVideoAudioSpeechSampler(() => video);
  assert.equal(sampler.isAvailable(), true);
  assert.equal(sampler.start(), true);
  assert.equal(typeof video.listener, "function");
  for (let index = 0; index < 40; index += 1) {
    video.listener([{ timeMs: index * 50, rms: index >= 10 && index < 20 ? 0.25 : 0.001 }]);
  }
  const frames = sampler.frames();
  assert.ok(frames.length >= 12 && frames.length <= 16);
  assert.ok(frames.every((frame, index) => index === 0 || frame.timeMs > frames[index - 1].timeMs));
  const timeline = sampler.timeline();
  assert.ok(timeline.intervals.length >= 1);
  assert.ok(timeline.intervals[0].startTimeMs >= 300);
  assert.ok(timeline.intervals[0].startTimeMs <= 700);
  sampler.reset();
  assert.deepEqual(sampler.frames(), []);
  sampler.stop();
  assert.equal(video.listener, null);
  video.available = false;
  assert.equal(sampler.isAvailable(), false);
});
