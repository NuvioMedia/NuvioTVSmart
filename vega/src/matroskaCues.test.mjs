import assert from "node:assert/strict";
import { test } from "node:test";
import { readOnlyVideoCues, readVideoCues } from "./matroskaCues.ts";

const element = (id, ...parts) => {
  const body = Buffer.concat(parts.map((part) => Buffer.from(part)));
  // Two bytes of size, as real files mix widths.
  return Buffer.concat([
    Buffer.from(id),
    Buffer.from([0x40 | (body.length >> 8), body.length & 255]),
    body
  ]);
};
const position = (track, cluster) =>
  element(
    [0xb7],
    element([0xf7], [track]),
    element([0xf0], [9]),
    element([0xf1], cluster),
    element([0x53, 0x78], [1])
  );
const point = (time, ...positions) => element([0xbb], element([0xb3], time), ...positions);
const index = Buffer.concat([
  element([0xbf], [1, 2, 3, 4]),
  point([0], position(1, [0x10]), position(3, [0x10])),
  point([0x03, 0xe8], position(3, [0x20])),
  element([0xec], [0, 0]),
  point([0x07, 0xd0], position(3, [0x30]), position(1, [0x01, 0x00, 0x00]))
]);
const video = [
  { time: 0, trackId: 1, clusterPosition: 116 },
  { time: 2000, trackId: 1, clusterPosition: 65636 }
];

test("only the video entries of the index are read", () => {
  const framed = Buffer.concat([Buffer.from([0xbb]), index, Buffer.from([0xbb])]);
  assert.deepEqual(readVideoCues(framed, 1, framed.length - 1, new Set([1]), 100), video);
});

test("bytes that are not a plain index are refused", () => {
  const read = (bytes) => readVideoCues(bytes, 0, bytes.length, new Set([1]), 100);
  assert.equal(read(index.subarray(0, index.length - 3)), null);
  assert.equal(read(Buffer.from([0xbb, 0xff, 0xb3, 0x81, 0])), null);
  assert.equal(read(element([0x11, 0x4d, 0x9b, 0x74], [1])), null);
  assert.equal(read(Buffer.alloc(8)), null);
});

test("the original reader keeps everything but a usable video index", () => {
  let original = 0;
  const demuxer = {
    elementNestingDepth: 0,
    currentSegment: {
      cuesSeen: true,
      dataStartPos: 100,
      cuePoints: [],
      tracks: [
        { id: 1, info: { type: "video" } },
        { id: 3, info: { type: "audio" } }
      ]
    },
    readContiguousElements: () => ++original
  };
  const slice = { bytes: index, bufferPos: 0, remainingLength: index.length, end: 777 };
  readOnlyVideoCues(demuxer);
  assert.equal(demuxer.readContiguousElements(slice), 777);
  assert.deepEqual(demuxer.currentSegment.cuePoints, video);
  assert.equal(original, 0);

  // Only audio or subtitles are indexed: their entries are still needed.
  demuxer.currentSegment.tracks[0].id = 2;
  demuxer.readContiguousElements(slice);
  // Reading the rest of the file has no segment being opened.
  demuxer.currentSegment = null;
  demuxer.readContiguousElements(slice);
  assert.equal(original, 2);
  readOnlyVideoCues(undefined);
});
