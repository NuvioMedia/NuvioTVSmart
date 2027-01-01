import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { createPlayerControllerMethods13 } =
  await import("../js/core/player/playerControllerMethods-13-resolve-remote-media-source-type.js");

test("live playlists may change segment paths and take as long as segments to answer (#2340)", () => {
  const config = createPlayerControllerMethods13().buildHlsConfig.call({
    normalizePlaybackHeaders: (headers) => headers,
    isLivePlaybackItemType: () => true
  });
  assert.equal(config.ignorePlaylistParsingErrors, true);
  assert.equal(
    config.playlistLoadPolicy.default.maxTimeToFirstByteMs,
    config.fragLoadPolicy.default.maxTimeToFirstByteMs
  );
});

test("a live channel stopped at a small hole is moved past it (#2702)", () => {
  const nudgeOffset = (live) =>
    createPlayerControllerMethods13().buildHlsConfig.call({
      normalizePlaybackHeaders: (headers) => headers,
      isLivePlaybackItemType: () => live
    }).nudgeOffset;
  // From the log: stopped at 34.5, the next video starts at 34.68.
  assert.ok(34.5 + nudgeOffset(true) > 34.68);
  assert.equal(nudgeOffset(false), undefined, "movies keep the hls.js default");
});
