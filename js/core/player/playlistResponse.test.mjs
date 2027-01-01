import assert from "node:assert/strict";
import test from "node:test";
import { inspectPlaylist, videoSignature, guardPlaylistTransfer } from "./playlistResponse.js";
import { formatAudioCodecName } from "./audioTrackCodecMetadata.js";

test("a server ignoring Range is stopped after the MP4 signature, even across chunks", async (t) => {
  let cancelled = false;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    assert.equal(options.headers.Range, "bytes=0-383");
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(Uint8Array.of(0, 0, 0, 24, 102));
          c.enqueue(Uint8Array.of(116, 121, 112));
        },
        cancel() {
          cancelled = true;
        }
      })
    );
  });
  assert.equal(await inspectPlaylist("https://example.test/a.m3u8", {}, true), "video/mp4");
  assert.ok(cancelled);
  assert.equal(videoSignature(Uint8Array.of(26, 69, 223, 163)), "video/x-matroska");
});

test("playlist renewal rejects embedded markers and caps the decoded body", async (t) => {
  const valid = "#EXTM3U\n#EXTINF:2,\nà.ts";
  const replies = ["binary #EXTM3U", valid, valid + "x".repeat(8388608)];
  t.mock.method(globalThis, "fetch", async () => new Response(replies.shift()));
  assert.equal(await inspectPlaylist("url"), null);
  assert.equal((await inspectPlaylist("url")).text, valid);
  assert.equal(await inspectPlaylist("url"), null);
});

test("playlist guard leaves binary fragments alone", () => {
  let stopped = 0;
  const xhr = {
    addEventListener(name, fn) {
      this.progress = fn;
    },
    abort() {
      stopped++;
    },
    responseType: "arraybuffer"
  };
  guardPlaylistTransfer(xhr);
  xhr.progress({ loaded: 20000000 });
  assert.equal(stopped, 0);
  xhr.responseType = "text";
  xhr.responseText = "not a playlist";
  xhr.progress({ loaded: 1024 });
  assert.equal(stopped, 1);
});

test("DTS variants have distinct audio labels", () => {
  assert.equal(formatAudioCodecName("DTS-HD MA"), "DTS-HD MA");
  assert.equal(formatAudioCodecName("DTS:X"), "DTS:X");
  assert.equal(formatAudioCodecName("A_DTS"), "DTS");
});

test("legacy XHR recognizes MKV when a server ignores Range and stops mid-transfer", async () => {
  const { ReadableStream, XMLHttpRequest } = globalThis;
  let aborted = false;
  try {
    globalThis.ReadableStream = undefined;
    globalThis.XMLHttpRequest = class {
      open() {}
      overrideMimeType() {}
      setRequestHeader() {}
      send() {
        this.status = 200;
        this.responseText = String.fromCharCode(0x1a, 0x45, 0xf7df, 0xf7a3) + "x".repeat(8192);
        this.onprogress({ loaded: this.responseText.length });
      }
      abort() {
        aborted = true;
        this.onabort();
      }
    };
    assert.equal(await inspectPlaylist("movie.m3u8", {}, true), "video/x-matroska");
    assert.ok(aborted);
  } finally {
    Object.assign(globalThis, { ReadableStream, XMLHttpRequest });
  }
});
