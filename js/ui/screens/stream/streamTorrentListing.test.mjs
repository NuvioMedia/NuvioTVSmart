import assert from "node:assert/strict";
import test from "node:test";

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
globalThis.HTMLElement = class HTMLElement {};
globalThis.HTMLImageElement = class HTMLImageElement {};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: {
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  navigator: { language: "en-US", languages: ["en-US"] }
};
globalThis.webOS = {
  service: {
    request() {
      return { cancel() {} };
    }
  }
};
globalThis.webOSSystem = { deviceInfo: "webOS 22" };

const { Platform } = await import("../../../platform/index.js");
const { DirectDebridResolver } = await import("../../../core/debrid/directDebridResolver.js");
const { TorrentSettingsStore } = await import("../../../data/local/torrentSettingsStore.js");
const { flattenStreams } = await import("./streamScreenHelpers-02-flatten-streams.js");
const { createStreamScreenMethods10 } = await import("./streamScreenMethods-10-play-stream.js");

Platform.current = { name: "webos" };

const torrentStream = {
  id: "torrent-1",
  name: "Torrentio 1080p",
  title: "Chernobyl S01E01 1080p",
  infoHash: "1c0787265557649b8c160f3f1eb53be322139b0e",
  fileIdx: 0,
  sources: ["tracker:udp://tracker.example:1337/announce"],
  addonName: "Torrentio",
  url: null
};
const magnetStream = {
  id: "magnet-1",
  title: "Comet magnet",
  url: "magnet:?xt=urn:btih:2c0787265557649b8c160f3f1eb53be322139b0e",
  addonName: "Comet"
};

test("Torrentio and Comet torrent streams stay listed while P2P and Debrid are off", () => {
  TorrentSettingsStore.setP2pEnabled(false);
  assert.equal(TorrentSettingsStore.get().p2pEnabled, false);
  assert.equal(DirectDebridResolver.isTorrentStream(torrentStream), true);
  assert.equal(DirectDebridResolver.isTorrentStream(magnetStream), true);
  assert.equal(
    DirectDebridResolver.isTorrentStream({ url: "https://cdn.example.test/video.mkv" }),
    false
  );
  assert.equal(
    DirectDebridResolver.isTorrentStream({
      clientResolve: { type: "debrid", service: "torbox", isCached: true }
    }),
    false
  );

  const flattened = flattenStreams({
    status: "success",
    data: [
      { addonName: "Torrentio", streams: [torrentStream] },
      { addonName: "Comet", streams: [magnetStream] }
    ]
  });
  assert.deepEqual(
    flattened.map((stream) => stream.addonName),
    ["Torrentio", "Comet"]
  );
});

test("playing a torrent asks for P2P consent instead of opening an empty player", async () => {
  TorrentSettingsStore.setP2pEnabled(false);
  const methods = createStreamScreenMethods10();
  const consentCalls = [];
  const ctx = {
    ...methods,
    loadToken: 1,
    params: { itemId: "tt7366338", itemType: "series", videoId: "tt7366338:1:1" },
    cancelAutoPlayCountdown() {},
    cancelAutoPlaySelectionWait() {},
    getFilteredStreams: () => [torrentStream]
  };
  assert.equal(ctx.shouldAskP2pConsent(torrentStream), true);
  ctx.openP2pConsentDialog = (streamId, options) => {
    consentCalls.push({ streamId, options });
  };

  await ctx.playStream(torrentStream.id, { autoSelected: true });

  assert.equal(consentCalls.length, 1);
  assert.equal(consentCalls[0].streamId, torrentStream.id);
  assert.equal(consentCalls[0].options.autoSelected, true);
});

test("enabling P2P from the consent dialog persists the setting and continues playback", () => {
  TorrentSettingsStore.setP2pEnabled(false);
  const methods = createStreamScreenMethods10();
  const plays = [];
  let destroyed = 0;
  const ctx = {
    ...methods,
    pendingP2pPlay: { streamId: "torrent-1", options: { autoSelected: true } },
    p2pConsentDialog: {
      destroy() {
        destroyed += 1;
      }
    },
    playStream(streamId, options) {
      plays.push({ streamId, options });
      return Promise.resolve();
    }
  };

  ctx.finishP2pConsent(true);

  assert.equal(TorrentSettingsStore.get().p2pEnabled, true);
  assert.equal(destroyed, 1);
  assert.equal(ctx.p2pConsentDialog, null);
  assert.equal(ctx.pendingP2pPlay, null);
  assert.deepEqual(plays, [{ streamId: "torrent-1", options: { autoSelected: true } }]);
});
