import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { prepareCompatible } = require("../services/webos/src/audioTranscodeSource.js");
const { matroska } = require("../services/webos/src/bitmapSubtitles.js");

function size(n) {
  return Buffer.from([0x10, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
}
function el(id, ...parts) {
  const payload = Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p) : p)));
  return Buffer.concat([Buffer.from(id), size(payload.length), payload]);
}
const uint = (n) => Buffer.from([n]);
function track(number, type, codecId) {
  return el([0xae], el([0xd7], uint(number)), el([0x83], uint(type)), el([0x86], codecId));
}
function file(codecs) {
  const info = el(
    [0x15, 0x49, 0xa9, 0x66],
    el([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40]))
  );
  const tracks = el(
    [0x16, 0x54, 0xae, 0x6b],
    track(1, 1, "V_MPEGH/ISO/HEVC"),
    ...codecs.map((codec, i) => track(i + 2, 2, codec))
  );
  const cluster = el([0x1f, 0x43, 0xb6, 0x75], el([0xe7], uint(0)));
  const seekHeadLength = 8 + 6 + 10 + 10;
  const cuesPosition = seekHeadLength + info.length + tracks.length + cluster.length;
  const seekHead = el(
    [0x11, 0x4d, 0x9b, 0x74],
    el(
      [0x4d, 0xbb],
      el([0x53, 0xab], Buffer.from([0x1c, 0x53, 0xbb, 0x6b])),
      el([0x53, 0xac], Buffer.from([0, 0, cuesPosition >> 8, cuesPosition & 255]))
    )
  );
  assert.equal(seekHead.length, seekHeadLength);
  const cues = el(
    [0x1c, 0x53, 0xbb, 0x6b],
    el([0xbb], el([0xb3], uint(0)), el([0xb7], el([0xf7], uint(1)), el([0xf1], uint(0))))
  );
  const segment = el([0x18, 0x53, 0x80, 0x67], seekHead, info, tracks, cluster, cues);
  return Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], "matroska")), segment]);
}

async function serve(body, run) {
  const server = http.createServer((req, res) => {
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(req.headers.range);
    const s = Number(start),
      e = Math.min(Number(end), body.length - 1);
    res.writeHead(206, {
      "Content-Range": `bytes ${s}-${e}/${body.length}`,
      "Content-Length": e - s + 1
    });
    res.end(body.subarray(s, e + 1));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run(`http://127.0.0.1:${server.address().port}/media.mkv`);
  } finally {
    server.close();
  }
}

test("removes FLAC and Opus entries in place when another audio track remains", async () => {
  const source = file(["A_AAC", "A_OPUS", "A_FLAC"]);
  const prepared = await serve(source, (url) => prepareCompatible(url, null));
  const patched = Buffer.concat([prepared.header, source.subarray(prepared.header.length)]);
  assert.equal(patched.length, source.length);
  const tracks = matroska.parseHeader(patched, patched.length).tracks;
  assert.deepEqual(
    tracks.map((t) => [t.number, t.type, t.codecId]),
    [
      [1, 1, "V_MPEGH/ISO/HEVC"],
      [2, 2, "A_AAC"]
    ]
  );
  // Everything after the Tracks element is served unchanged.
  assert.equal(prepared.header.length, source.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75])));
});

test("removes DTS and TrueHD entries when another audio track remains", async () => {
  const source = file(["A_DTS", "A_TRUEHD", "A_AAC"]);
  const prepared = await serve(source, (url) => prepareCompatible(url, null));
  const patched = Buffer.concat([prepared.header, source.subarray(prepared.header.length)]);
  assert.deepEqual(
    matroska.parseHeader(patched, patched.length).tracks.map((t) => [t.number, t.codecId]),
    [
      [1, "V_MPEGH/ISO/HEVC"],
      [4, "A_AAC"]
    ]
  );
});

test("refuses files whose audio is compatible and reports Opus-only audio", async () => {
  await assert.rejects(
    serve(file(["A_AAC"]), (url) => prepareCompatible(url, null)),
    /compatible-audio/
  );
  assert.deepEqual(await serve(file(["A_OPUS"]), (url) => prepareCompatible(url, null)), {
    convert: { unsupportedAudio: true }
  });
});

test("names the first convertible track to convert when no audio track plays as is", async () => {
  assert.deepEqual(
    await serve(file(["A_OPUS", "A_FLAC", "A_FLAC"]), (url) => prepareCompatible(url, null)),
    { convert: { trackNumber: 3, trackIndex: 1 } }
  );
  assert.deepEqual(
    await serve(file(["A_OPUS", "A_TRUEHD", "A_DTS"]), (url) => prepareCompatible(url, null)),
    { convert: { trackNumber: 3, trackIndex: 1 } }
  );
});
