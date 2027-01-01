import assert from "node:assert/strict";
import { test } from "node:test";
import { createLiveStartPlaylistLoader, withAndroidLiveStart } from "./liveHlsStart.js";

const playlist = (count, { tags = "", duration = 10 } = {}) =>
  `#EXTM3U\n#EXT-X-TARGETDURATION:10\n${tags}` +
  Array.from({ length: count }, (_, sn) => `#EXTINF:${duration},\n${sn}.ts\n`).join("");
const startOf = (text) => /^#EXT-X-START:TIME-OFFSET=(.+)$/m.exec(withAndroidLiveStart(text))?.[1];

test("a live channel starts at the segment three target durations from the end, like Android (#2702)", () => {
  assert.equal(startOf(playlist(5)), "20.000");
  // 30 s from the end falls inside a segment: Media3 takes the start of that segment.
  assert.equal(startOf(playlist(10, { duration: 4 })), "8.000");
  assert.equal(startOf(playlist(2)), "0.000");
  assert.equal(
    startOf(playlist(5, { tags: "#EXT-X-SERVER-CONTROL:PART-HOLD-BACK=1.0,HOLD-BACK=40.0\n" })),
    "10.000"
  );
});

test("playlists that decide the start themselves or are not live are left alone", () => {
  for (const text of [
    playlist(5, { tags: "#EXT-X-START:TIME-OFFSET=-5\n" }),
    `${playlist(5)}#EXT-X-ENDLIST\n`,
    "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8\n"
  ]) {
    assert.equal(withAndroidLiveStart(text), text);
  }
});

test("the loader rewrites the playlist and passes the rest through", () => {
  class Base {
    load(context, config, callbacks) {
      callbacks.onSuccess({ data: playlist(5) }, "stats", context, "xhr");
    }
  }
  const received = [];
  new (createLiveStartPlaylistLoader(Base))().load(
    "context",
    {},
    { onSuccess: (response, ...rest) => received.push(response.data, ...rest) }
  );
  assert.deepEqual(received, [withAndroidLiveStart(playlist(5)), "stats", "context", "xhr"]);
});
