import assert from "node:assert/strict";
import test from "node:test";

let storedSettings = { p2pEnabled: true, torrentProfile: "ULTRA_FAST" };
globalThis.localStorage = {
  getItem: (key) => (key === "torrentSettings" ? JSON.stringify(storedSettings) : null),
  setItem() {},
  removeItem() {}
};
globalThis.__NUVIO_PLATFORM__ = "webos";
globalThis.webOS = {
  service: {
    request(serviceUrl, options = {}) {
      if (options.method === "status") {
        options.onSuccess({
          returnValue: true,
          url: "http://127.0.0.1:2710",
          settingsReachable: true,
          settingsBody: "{}"
        });
      }
      return { cancel() {} };
    }
  }
};

const {
  TORRENT_PROFILES,
  TorrentSettingsStore,
  getTorrentProfileEngineOptions,
  getTorrentProfilePreloadBytes
} = await import("../js/data/local/torrentSettingsStore.js");
const { buildDirectCreateBody } =
  await import("../js/core/p2p/webOsEngineFsResolverHelpers-02-describe-error.js");
const { waitForEngineFsPreload } =
  await import("../js/core/p2p/webOsEngineFsResolverHelpers-03-wait-for-engine-fs-ready.js");
const { Platform } = await import("../js/platform/index.js");
Platform.getWebOsMajorVersion = () => 6;
const { WebOsEngineFsResolver } = await import("../js/core/p2p/webosEngineFsResolver.js");

const infoHash = "a".repeat(40);
const addonTracker = "udp://addon.example:1337/announce";

test("Ultra fast mirrors the TorrServer cache, connections, upload and read ahead settings", () => {
  assert.ok(TORRENT_PROFILES.includes("ULTRA_FAST"));
  assert.equal(TorrentSettingsStore.get().torrentProfile, "ULTRA_FAST");
  assert.equal(getTorrentProfilePreloadBytes("ULTRA_FAST"), 64 * 1024 * 1024);

  const body = buildDirectCreateBody({ infoHash, trackerSources: [addonTracker] });
  assert.equal(body.connections, 50);
  assert.equal(body.uploads, 0);
  assert.equal(body.buffer, Math.round(128 * 1024 * 1024 * 0.95));
  assert.deepEqual(body.circularBuffer, { type: "memory", size: 128 * 1024 * 1024 });
  assert.deepEqual(body.swarmCap, { minPeers: 5, maxBuffer: 0.95 });
  assert.deepEqual(body.growler, { flood: 0, pulse: Number.MAX_SAFE_INTEGER });
  assert.deepEqual(body.peerSearch.sources, [
    `dht:${infoHash}`,
    ...body.peerSearch.sources.slice(1)
  ]);
  assert.ok(body.peerSearch.sources.includes(`tracker:${addonTracker}`));
});

test("the other profiles keep their existing create body", () => {
  storedSettings = { p2pEnabled: true, torrentProfile: "BALANCED" };
  assert.equal(getTorrentProfileEngineOptions("BALANCED"), null);
  assert.equal(getTorrentProfilePreloadBytes("BALANCED"), 0);
  const body = buildDirectCreateBody({ infoHash, hasExplicitFileIdx: true });
  assert.equal(body.connections, undefined);
  assert.equal(body.uploads, undefined);
  assert.equal(body.circularBuffer, undefined);
  assert.equal(body.growler, undefined);
});

test("initial preload holds an open-ended range and stops once half the cache is downloaded", async () => {
  const originalFetch = globalThis.fetch;
  let rangeHeader = null;
  let cancelled = false;
  let statsCalls = 0;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/stats.json")) {
      statsCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({ downloaded: 4096, streamLen: 4096 })
      };
    }
    rangeHeader = options.headers?.Range;
    return {
      ok: true,
      status: 206,
      body: {
        getReader: () => ({
          cancel: async () => {
            cancelled = true;
          }
        })
      }
    };
  };
  try {
    const result = await waitForEngineFsPreload(
      `http://127.0.0.1:2710/${infoHash}/2?tr=${encodeURIComponent(`dht:${infoHash}`)}`,
      8192
    );
    assert.equal(rangeHeader, "bytes=0-");
    assert.equal(statsCalls, 1);
    assert.equal(cancelled, true);
    assert.deepEqual(result, { ready: true, downloaded: 4096, target: 4096 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Ultra fast sends the engine options and preloads before resolving the stream", async () => {
  storedSettings = { p2pEnabled: true, torrentProfile: "ULTRA_FAST" };
  const originalFetch = globalThis.fetch;
  const calls = [];
  let statsCalls = 0;
  let cancelled = false;
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    calls.push({
      href,
      method: options.method || "GET",
      range: options.headers?.Range || null,
      body: options.body
    });
    if (href.includes("/create")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            infoHash,
            guessedFileIdx: 1,
            files: [{ name: "video.mkv", length: 256 * 1024 * 1024 }]
          })
      };
    }
    if (href.endsWith("/stats.json")) {
      statsCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({ downloaded: 64 * 1024 * 1024, streamLen: 256 * 1024 * 1024 })
      };
    }
    return {
      ok: true,
      status: 206,
      body: {
        getReader: () => ({
          cancel: async () => {
            cancelled = true;
          }
        })
      }
    };
  };
  try {
    const result = await WebOsEngineFsResolver.resolve({ infoHash, fileIdx: 1 });
    assert.equal(result.status, "success");
    const createCall = calls.find((call) => call.href.includes("/create"));
    assert.ok(createCall);
    const createBody = JSON.parse(createCall.body);
    assert.equal(createBody.connections, 50);
    assert.equal(createBody.uploads, 0);
    assert.equal(createBody.circularBuffer.size, 128 * 1024 * 1024);
    assert.ok(createBody.peerSearch.sources.includes(`dht:${infoHash}`));
    const preloadCall = calls.find(
      (call) => call.method === "GET" && call.href.includes(`/${infoHash}/1?`)
    );
    assert.ok(preloadCall);
    assert.equal(preloadCall.range, "bytes=0-");
    assert.ok(preloadCall.href.includes(`tr=${encodeURIComponent(`dht:${infoHash}`)}`));
    assert.equal(statsCalls, 1);
    assert.equal(cancelled, true);
  } finally {
    if (originalFetch === undefined) {
      delete globalThis.fetch;
    } else {
      globalThis.fetch = originalFetch;
    }
  }
});
