import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");

test("older webOS prefers native HLS only for simple playlists", (t) => {
  let version = 4;
  t.mock.method(Platform, "isWebOS", () => true);
  t.mock.method(Platform, "isTizen", () => false);
  t.mock.method(Platform, "getWebOsMajorVersion", () => version);
  const candidates = (options = {}) =>
    PlayerController.getPlaybackEngineCandidates.call(
      {
        ...PlayerController,
        canPlayNatively: () => true,
        canUseAvPlay: () => false,
        canUseHlsJs: () => true,
        canUseDashJs: () => false,
        ...options
      },
      "https://example.org/video.m3u8",
      "application/vnd.apple.mpegurl"
    );
  assert.deepEqual(candidates(), ["native-hls", "hls.js"]);
  for (const options of [
    { currentPlaybackHeaders: { Referer: "https://example.org" } },
    { currentClearKeys: {} },
    { expiringHlsSession: {} },
    { canPlayNatively: () => false }
  ])
    assert.equal(candidates(options)[0], "hls.js");
  version = 5;
  assert.equal(candidates()[0], "hls.js");
});

test("VIDAA prefers the TV native HLS player and keeps hls.js as fallback", (t) => {
  t.mock.method(Platform, "isWebOS", () => false);
  t.mock.method(Platform, "isTizen", () => false);
  t.mock.method(Platform, "getName", () => "vidaa");
  t.mock.method(Platform, "getWebOsMajorVersion", () => 0);
  const candidates = (options = {}) =>
    PlayerController.getPlaybackEngineCandidates.call(
      {
        ...PlayerController,
        canPlayNatively: () => true,
        canUseAvPlay: () => false,
        canUseHlsJs: () => true,
        canUseDashJs: () => false,
        ...options
      },
      "https://example.org/video.m3u8",
      "application/vnd.apple.mpegurl"
    );
  assert.deepEqual(candidates(), ["native-hls", "hls.js"]);
  assert.equal(
    candidates({ currentPlaybackHeaders: { Referer: "https://example.org" } })[0],
    "hls.js"
  );
});
