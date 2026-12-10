import test from "node:test";
import assert from "node:assert/strict";

const { isLiveContinueWatchingItem } = await import("./liveContinueWatching.js");

test("live channels and live-type rows never reach Continue Watching", () => {
  for (const contentType of ["channel", "channels", "live", "tvchannel", "tvchannels", "stream"]) {
    assert.equal(isLiveContinueWatchingItem({ contentType }), true, contentType);
  }
  assert.equal(isLiveContinueWatchingItem({ type: "CHANNEL", season: 1, episode: 2 }), true);
});

test("an unnumbered tv row is live, an episodic tv row stays a series", () => {
  assert.equal(isLiveContinueWatchingItem({ contentType: "tv" }), true);
  assert.equal(
    isLiveContinueWatchingItem({ contentType: "tv", season: null, episode: null }),
    true
  );
  assert.equal(isLiveContinueWatchingItem({ contentType: "tv", season: 1, episode: 1 }), false);
  assert.equal(isLiveContinueWatchingItem({ contentType: "tv", season: 0, episode: 1 }), false);
});

test("movies, series and cloud library rows are untouched", () => {
  assert.equal(isLiveContinueWatchingItem({ contentType: "movie" }), false);
  assert.equal(isLiveContinueWatchingItem({ contentType: "series", season: 2, episode: 4 }), false);
  assert.equal(isLiveContinueWatchingItem({ contentType: "anime" }), false);
  assert.equal(isLiveContinueWatchingItem({ contentType: "cloud" }), false);
});
