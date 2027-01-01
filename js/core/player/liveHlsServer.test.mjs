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

const window = (sequence, from, count, key = "") => ({
  url: "u",
  data:
    `#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n${key}` +
    Array.from(
      { length: count },
      (_, i) => `#EXTINF:11.5,\n/hls/sign${sequence}-${i}/84752_${from + i}.ts?t=${sequence}\n`
    ).join("")
});
const firstNumber = (response) => Number(/MEDIA-SEQUENCE:(\d+)/.exec(response.data)[1]);

test("segments sent again with new numbers keep their old ones (#2702)", () => {
  let time = 0;
  const keep = createSingleServerPlaylists(() => time);
  const ask = (at, ...args) => {
    time = at;
    return firstNumber(keep("l", window(...args)));
  };
  // The numbers of the log: 1, 2-3, 4-7, 8-12.
  assert.equal(ask(0, 1, 0, 1), 1);
  assert.equal(ask(18, 2, 0, 2), 1);
  assert.equal(ask(36, 4, 0, 4), 1);
  assert.equal(ask(48, 8, 0, 5), 1);
  assert.equal(ask(54, 8, 0, 5), 1, "the same playlist again");
  assert.equal(ask(60, 9, 1, 5), 2, "normal numbering goes on from there");
  assert.equal(ask(72, 14, 2, 5), 3);
  assert.equal(ask(74, 3, 50, 5), 3, "the other server is still ignored");
  assert.equal(ask(84, 19, 90, 5), 8, "another source is new video");
});

test("new windows and keys that depend on the number are left alone", () => {
  let time = 0;
  const keep = createSingleServerPlaylists(() => time);
  keep("loop", window(1, 0, 3));
  time = 35;
  assert.equal(firstNumber(keep("loop", window(4, 0, 3))), 4, "a channel that loops its files");
  const key = '#EXT-X-KEY:METHOD=AES-128,URI="k"\n';
  keep("key", window(1, 0, 3, key));
  time = 40;
  assert.equal(firstNumber(keep("key", window(4, 0, 3, key))), 4);
  const unnamed = (sequence) => ({
    url: "u",
    data: window(sequence, 0, 3).data.replace(/84752_\d+/g, "segment")
  });
  keep("same name", unnamed(1));
  time = 45;
  assert.equal(firstNumber(keep("same name", unnamed(4))), 4);
});
