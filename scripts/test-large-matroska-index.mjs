import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const subtitles = require("../services/webos/src/bitmapSubtitles.js");

function uint(value, width) {
  const out = Buffer.alloc(width);
  for (let index = width - 1; index >= 0; index -= 1) {
    out[index] = value % 256;
    value = Math.floor(value / 256);
  }
  return out;
}

function element(id, ...parts) {
  const body = Buffer.concat(parts);
  const idBytes = Buffer.from(id, "hex");
  const size =
    body.length < 127
      ? Buffer.from([0x80 | body.length])
      : Buffer.concat([Buffer.from([0x08]), uint(body.length, 4)]);
  return Buffer.concat([idBytes, size, body]);
}

const track = (number, codec) =>
  element(
    "ae",
    element("d7", uint(number, 1)),
    element("83", uint(0x11, 1)),
    element("86", Buffer.from(codec))
  );

// A sparse MKV: header, one Cluster with a line of track 3, then the Cues.
function buildFile(pointCount) {
  const clusterPosition = 4096;
  const line = Buffer.from("0,0,Default,,0,0,0,,Hello");
  const timecode = element("e7", uint(1000, 4));
  const block = element(
    "a0",
    element("a1", Buffer.from([0x83, 0, 0, 0]), line),
    element("9b", uint(2000, 2))
  );
  const cluster = element("1f43b675", timecode, block);
  const point = (time, number, relative) =>
    element(
      "bb",
      element("b3", uint(time, 4)),
      element(
        "b7",
        element("f7", uint(number, 1)),
        element("f1", uint(clusterPosition, 5)),
        element("f0", uint(relative, 4)),
        element("b2", uint(2000, 2))
      )
    );
  const points = [point(1000, 3, timecode.length)];
  for (let index = 1; index < pointCount; index += 1) {
    points.push(point(600000 + index, 4 + (index % 7), index));
  }
  const cues = element("1c53bb6b", Buffer.concat(points));
  const cuesPosition = 8192;
  const children = Buffer.concat([
    element(
      "114d9b74",
      element(
        "4dbb",
        element("53ab", Buffer.from("1c53bb6b", "hex")),
        element("53ac", uint(cuesPosition, 4))
      )
    ),
    element("1654ae6b", ...[3, 4, 5, 6, 7, 8, 9, 10].map((number) => track(number, "S_TEXT/ASS")))
  ]);
  const segment = Buffer.alloc(cuesPosition + cues.length, 0);
  children.copy(segment);
  // Void up to the Cluster, so the header walk stays valid.
  Buffer.concat([Buffer.from([0xec, 0x08]), uint(clusterPosition - children.length - 6, 4)]).copy(
    segment,
    children.length
  );
  cluster.copy(segment, clusterPosition);
  cues.copy(segment, cuesPosition);
  return { file: element("18538067", segment), cuesSize: cues.length };
}

async function withServer(file, run) {
  const server = http.createServer((req, res) => {
    const [, from, to] = req.headers.range.match(/bytes=(\d+)-(\d+)/).map(Number);
    const body = file.subarray(from, to + 1);
    res.writeHead(206, {
      "Content-Range": `bytes ${from}-${from + body.length - 1}/${file.length}`,
      "Content-Length": body.length
    });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}/video.mkv`);
  } finally {
    subtitles.clearBitmapSubtitleCaches();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("an ASS track plays from an MKV whose index is over 8 MB", async () => {
  const { file, cuesSize } = buildFile(400000);
  assert.ok(cuesSize > 8 * 1024 * 1024 && cuesSize < 16 * 1024 * 1024, `index ${cuesSize}`);
  await withServer(file, async (url) => {
    const prepared = await subtitles.prepareBitmapSubtitleSource({ url });
    assert.equal(prepared.cueCount, 400000);
    const window = await subtitles.getEmbeddedTextSubtitleWindow({
      url,
      trackNumber: 3,
      startSeconds: 0,
      endSeconds: 60,
      includeAssBody: true
    });
    assert.match(JSON.stringify(window), /Hello/);
    // Switching track reads that track's own positions.
    const timeline = await subtitles
      .getEmbeddedTextSubtitleTimeline({ url, trackNumber: 3 })
      .then((payload) => payload.cues);
    assert.deepEqual(timeline, [{ startMs: 1000, durationMs: 2000 }]);
    await assert.rejects(subtitles.getEmbeddedTextSubtitleTimeline({ url, trackNumber: 4 }), {
      code: "TIMELINE_TOO_LARGE"
    });
    assert.equal(
      (await subtitles.getEmbeddedTextSubtitleTimeline({ url, trackNumber: 3 })).cueCount,
      1
    );
  });
});

test("an index over 16 MB is still refused", async () => {
  const { file, cuesSize } = buildFile(600000);
  assert.ok(cuesSize > 16 * 1024 * 1024, `index ${cuesSize}`);
  await withServer(file, async (url) => {
    await assert.rejects(subtitles.prepareBitmapSubtitleSource({ url }), {
      code: "CUES_TOO_LARGE"
    });
  });
});
