import assert from "node:assert/strict";
import { test } from "node:test";
import { createSingleServerPlaylists } from "./liveHlsServer.js";
import { createLiveStartPlaylistLoader } from "./liveHlsStart.js";

const playlist = (sequence, count = 3) =>
  `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n` +
  Array.from({ length: count }, (_, i) => `#EXTINF:10,\n${sequence + i}.ts\n`).join("");
const answer = (sequence, server = "a") => ({
  url: `https://${server}/l.m3u8`,
  data: playlist(sequence)
});

test("two servers answering the same address in turn are not mixed (#2702)", () => {
  const keep = createSingleServerPlaylists();
  const first = answer(5363);
  assert.equal(keep("l", first), first);
  assert.deepEqual(keep("l", answer(0, "b")), first, "lower numbering");
  assert.deepEqual(keep("l", answer(9000, "b")), first, "higher numbering");
  const later = answer(5371);
  assert.equal(keep("l", later), later, "a slow server may skip");
  assert.deepEqual(keep("l", answer(4, "b")), later);
  assert.equal(keep("l", later), later, "an unchanged playlist passes");
  const other = answer(4, "b");
  assert.equal(keep("audio", other), other, "every playlist address is separate");
  assert.equal(createSingleServerPlaylists()("l", other), other, "reopening starts over");
});

test("a master playlist and an empty answer pass through", () => {
  const keep = createSingleServerPlaylists();
  keep("l", answer(10));
  for (const data of ["#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8\n", "", undefined]) {
    const response = { url: "u", data };
    assert.equal(keep("l", response), response);
  }
});

test("the live loader of one player keeps to one server", () => {
  const answers = [answer(5363), answer(0, "b")];
  class Base {
    load(context, config, callbacks) {
      callbacks.onSuccess(answers.shift(), {}, context, null);
    }
  }
  const Loader = createLiveStartPlaylistLoader(Base);
  const received = [];
  // hls.js makes a new loader for every playlist request. The first one asks for the
  // channel, the next ones for the address it was redirected to.
  for (const context of [
    { type: "manifest", url: "https://channel/play" },
    { type: "level", url: "https://a/l.m3u8" }
  ]) {
    new Loader().load(context, {}, { onSuccess: (response) => received.push(response) });
  }
  assert.equal(received[1].url, "https://a/l.m3u8");
  assert.equal(received[1].data, received[0].data);
});
