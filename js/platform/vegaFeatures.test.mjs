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

const { createPlayerScreenMethods37 } =
  await import("../ui/screens/player/playerScreenMethods-37-should-defer-engine-fs-startup-stall.js");
const { supportsTvWebAudioAmplification } =
  await import("../ui/screens/player/playerScreenHelpers-10-format-subtitle-track-display.js");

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

test("Vega waits for a slow stream like the other TVs and hides audio amplification", () => {
  const limits = (adapter) => {
    Platform.current = adapter;
    const player = createPlayerScreenMethods37();
    return {
      startup: player.getPlaybackStallTimeoutMs({ startup: true }),
      rebuffer: player.getPlaybackStallTimeoutMs(),
      amplification: supportsTvWebAudioAmplification()
    };
  };
  assert.deepEqual(limits(vegaAdapter), {
    startup: 45000,
    rebuffer: 15000,
    amplification: false
  });
  assert.equal(limits(webosAdapter).startup, 45000);
  assert.equal(limits(tizenAdapter).amplification, false);
  assert.deepEqual(limits(browserAdapter), { startup: 18000, rebuffer: 9000, amplification: true });
});

test("phone pages and Usenet use the services of the Vega shell", async (t) => {
  const { installVegaFetch } = await import("./vega/vegaFetch.js");
  const { PluginServiceClient } = await import("./pluginServiceClient.js");
  const { UsenetResolver } = await import("../core/usenet/usenetResolver.js");
  Platform.current = vegaAdapter;
  globalThis.Worker = class {};
  const companion = [];
  globalThis.ReactNativeWebView = {
    postMessage(text) {
      const { id, method, parameters } = JSON.parse(text);
      companion.push({ method, parameters });
      const answer =
        method === "mediaService"
          ? { url: "http://127.0.0.1:4000/token" }
          : { status: 410, json: { returnValue: false } };
      queueMicrotask(() => globalThis.__NUVIO_VEGA_COMPANION_REPLY__(id, answer));
    }
  };
  const created = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith("/nzb/create")) created.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ key: "k1", sessions: [] }));
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.Worker;
  });
  installVegaFetch();

  const { port } = await PluginServiceClient.ensureReady({ force: true });
  const phone = await fetch(`http://127.0.0.1:${port}/phone-config`, {
    method: "POST",
    body: JSON.stringify({ action: "read", token: "t" })
  });
  assert.equal(phone.status, 410);
  assert.deepEqual(companion[0], {
    method: "phoneService",
    parameters: { route: "/phone-config", payload: { action: "read", token: "t" } }
  });

  const result = await UsenetResolver.resolve(
    { nzbUrl: "https://example.test/a.nzb", servers: ["nntps://news.example.test/8"] },
    { season: 1, episode: 2 }
  );
  assert.equal(result.stream.url, "http://127.0.0.1:4000/token/nzb/stream?key=k1");
  assert.deepEqual(companion[1], { method: "mediaService", parameters: { memoryMiB: 144 } });
  const [request] = created;
  assert.deepEqual([request.season, request.episode], [1, 2]);
  assert.equal(request.config.profile, "balanced");
  assert.equal(request.config.cacheNzb, true);
  assert.match(request.headers["User-Agent"], /^Nuvio/);
});
