import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";

const storage = new Map();
const originalLocalStorage = globalThis.localStorage;
const originalFetch = globalThis.fetch;

globalThis.localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");
const { WebOsPlaybackProxy } = await import("../../platform/webos/webosPlaybackProxy.js");
const { WebOsPlaybackBuffer } = await import("../../platform/webos/webosPlaybackBuffer.js");

const originalIsTizen = Platform.isTizen;
const originalIsWebOS = Platform.isWebOS;
const originalProxyRequires = WebOsPlaybackProxy.requiresProxy;
const originalProxyResolve = WebOsPlaybackProxy.resolve;
const originalBufferMethods = {
  isSupported: WebOsPlaybackBuffer.isSupported,
  getRequestedMb: WebOsPlaybackBuffer.getRequestedMb,
  canBufferSource: WebOsPlaybackBuffer.canBufferSource,
  resolve: WebOsPlaybackBuffer.resolve,
  stop: WebOsPlaybackBuffer.stop
};

afterEach(() => {
  Platform.isTizen = originalIsTizen;
  Platform.isWebOS = originalIsWebOS;
  WebOsPlaybackProxy.requiresProxy = originalProxyRequires;
  WebOsPlaybackProxy.resolve = originalProxyResolve;
  Object.assign(WebOsPlaybackBuffer, originalBufferMethods);
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.localStorage = originalLocalStorage;
});

test("webOS staged native playback validates playbackUrl after proxy rewrites currentPlaybackUrl", async () => {
  const requestedUrl = "https://addon.example/stream/movie.mkv";
  const proxiedUrl = "http://127.0.0.1:2710/proxy/proxied.mkv";
  const stagedCalls = [];
  let attemptPlayArgs = null;

  Platform.isTizen = () => false;
  Platform.isWebOS = () => true;
  WebOsPlaybackProxy.requiresProxy = () => true;
  WebOsPlaybackProxy.resolve = async () => ({
    proxied: true,
    status: "ready",
    baseUrl: "http://127.0.0.1:2710",
    headerNames: ["Referer"],
    url: proxiedUrl
  });
  globalThis.fetch = async () => {
    throw new TypeError("direct head failed");
  };

  const controller = Object.create(PlayerController);
  Object.assign(controller, {
    video: {
      canPlayType: () => "probably",
      pause() {},
      removeAttribute() {},
      load() {},
      querySelectorAll: () => [],
      addEventListener() {},
      dispatchEvent() {}
    },
    flushCurrentProgress: async () => {},
    stopWebOsDtsAudioTranscode() {},
    applyStartupAudioGateToVideo() {},
    stopWebOsServiceKeepAlive() {},
    stopWebOsPlaybackKeepAlive() {},
    startWebOsPlaybackKeepAlive() {},
    startWebOsServiceKeepAlive() {},
    syncWebOsPlaybackKeepAwake() {},
    syncPlaybackKeepAwake() {},
    clearWebOsTrackSelections() {},
    choosePlaybackEngine: () => "native-file",
    ensureAdaptiveLibrariesForSource: async () => {},
    canUseAvPlay: () => false,
    isLivePlaybackItemType: () => false,
    rememberPlaybackEngineAttempt() {},
    teardownAdaptiveInstances() {},
    teardownAvPlay() {},
    resetNativeMediaState() {},
    startProgressSaving() {},
    normalizeMimeType: (type) => String(type || "").toLowerCase(),
    isEngineFsPlaybackUrl: () => false,
    applyWebOsStagedNativeSource(url, engine) {
      stagedCalls.push({ url, engine });
    },
    prepareWebOsStagedNativePlayback: async () => {},
    attemptVideoPlay(args) {
      attemptPlayArgs = args;
    }
  });

  await controller.play(requestedUrl, {
    itemType: "movie",
    mediaSourceType: "video/x-matroska",
    requestHeaders: { Referer: "https://addon.example/" }
  });

  assert.equal(controller.currentPlaybackUrl, proxiedUrl);
  assert.deepEqual(stagedCalls, [{ url: proxiedUrl, engine: "native-file" }]);
  assert.ok(
    attemptPlayArgs,
    "attemptVideoPlay must run when playbackUrl matches currentPlaybackUrl"
  );
  assert.equal(controller.isPlaying, true);
});

test("webOS native playback swaps to the configured playback buffer and stops it on teardown", async () => {
  const requestedUrl = "https://addon.example/stream/movie.mkv";
  const fallbackUrl = "https://addon.example/stream/movie.mkv";
  const bufferedUrl =
    "http://127.0.0.1:2710/playback-buffer/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/media.mkv";
  const stagedCalls = [];
  const resolveCalls = [];
  const stopped = [];

  Platform.isTizen = () => false;
  Platform.isWebOS = () => true;
  WebOsPlaybackProxy.requiresProxy = () => false;
  WebOsPlaybackProxy.resolve = async (url) => ({
    proxied: false,
    status: "not-required",
    url
  });
  WebOsPlaybackBuffer.isSupported = () => true;
  WebOsPlaybackBuffer.getRequestedMb = () => 128;
  WebOsPlaybackBuffer.canBufferSource = () => true;
  WebOsPlaybackBuffer.resolve = async (url, headers, options) => {
    resolveCalls.push({ url, headers, options });
    return {
      status: "success",
      url: bufferedUrl,
      sessionId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      bufferMb: 128,
      requestedMb: 128
    };
  };
  WebOsPlaybackBuffer.stop = (id) => stopped.push(id);

  const controller = Object.create(PlayerController);
  Object.assign(controller, {
    video: {
      canPlayType: () => "probably",
      pause() {},
      removeAttribute() {},
      load() {},
      querySelectorAll: () => [],
      addEventListener() {},
      dispatchEvent() {}
    },
    flushCurrentProgress: async () => {},
    stopWebOsDtsAudioTranscode() {},
    applyStartupAudioGateToVideo() {},
    stopWebOsServiceKeepAlive() {},
    stopWebOsPlaybackKeepAlive() {},
    startWebOsPlaybackKeepAlive() {},
    startWebOsServiceKeepAlive() {},
    syncWebOsPlaybackKeepAwake() {},
    syncPlaybackKeepAwake() {},
    clearWebOsTrackSelections() {},
    choosePlaybackEngine: () => "native-file",
    ensureAdaptiveLibrariesForSource: async () => {},
    canUseAvPlay: () => false,
    isLivePlaybackItemType: () => false,
    rememberPlaybackEngineAttempt() {},
    teardownAdaptiveInstances() {},
    teardownAvPlay() {},
    resetNativeMediaState() {},
    startProgressSaving() {},
    normalizeMimeType: (type) => String(type || "").toLowerCase(),
    isEngineFsPlaybackUrl: () => false,
    applyWebOsStagedNativeSource(url, engine) {
      stagedCalls.push({ url, engine });
    },
    prepareWebOsStagedNativePlayback: async () => {},
    attemptVideoPlay() {}
  });

  await controller.play(requestedUrl, {
    itemType: "movie",
    mediaSourceType: "video/x-matroska",
    requestHeaders: { Referer: "https://referrer.example/" }
  });
  assert.equal(resolveCalls.length, 1);
  assert.equal(resolveCalls[0].url, requestedUrl);
  assert.equal(resolveCalls[0].options.fallbackUrl, fallbackUrl);
  assert.equal(resolveCalls[0].options.sourceType, "video/x-matroska");
  assert.equal(controller.currentPlaybackUrl, bufferedUrl);
  assert.equal(controller.webOsPlaybackBufferSessionId, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  assert.deepEqual(stagedCalls, [{ url: bufferedUrl, engine: "native-file" }]);

  controller.stopWebOsPlaybackBuffer();
  assert.deepEqual(stopped, ["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]);
  assert.equal(controller.webOsPlaybackBufferSessionId, "");
});

test("only local EngineFS links count as torrent playback", () => {
  const hash = "a".repeat(40);
  for (const base of ["http://127.0.0.1:11470", "http://localhost:11470"]) {
    assert.equal(PlayerController.isEngineFsPlaybackUrl(`${base}/${hash}/2`), true);
    assert.equal(PlayerController.isEngineFsPlaybackUrl(`${base}/${hash}/2/movie.mkv?tr=x`), true);
  }
  for (const base of [
    "https://addon.example/stremio/torz/config/_/strem/tt1/tb",
    "https://addon.example"
  ]) {
    assert.equal(PlayerController.isEngineFsPlaybackUrl(`${base}/${hash}/0/movie.mkv`), false);
  }
});
