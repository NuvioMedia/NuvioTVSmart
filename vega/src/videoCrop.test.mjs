import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [new URL("videoCrop.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm"
});
const { replaceSequenceHeader } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64")
);

const starts = (...parts) => new Uint8Array(parts.flatMap((part) => Array.from(part)));

test("H.264 configuration records replace only the SPS payload", () => {
  const original = starts(
    [1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 5],
    [0x67, 1, 2, 3, 4],
    [1, 0, 2, 0x68, 9]
  );
  const annex = starts([0, 0, 0, 1], [0x67, 7, 8, 9, 10], [0, 0, 0, 1], [0x68, 9]);
  const result = replaceSequenceHeader(original, annex, false);
  assert.deepEqual(
    Array.from(result),
    [1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 5, 0x67, 7, 8, 9, 10, 1, 0, 2, 0x68, 9]
  );
  assert.equal(result.length, 18);
});

test("HEVC configuration records update a single SPS array entry", () => {
  const header = new Uint8Array(23);
  header[0] = 1;
  header[22] = 2;
  const original = starts(header, [32, 0, 1, 0, 2, 0x40, 1], [33, 0, 1, 0, 3, 0x42, 1, 2]);
  const annex = starts(
    [0, 0, 0, 1],
    [0x40, 9],
    [0, 0, 0, 1],
    [0x42, 1, 7, 8, 9],
    [0, 0, 0, 1],
    [0x44, 1]
  );
  // VPS is type 32 (0x40), SPS type 33 (0x42), PPS type 34 (0x44).
  const result = replaceSequenceHeader(original, annex, true);
  assert.deepEqual(Array.from(result), [
    ...header,
    32,
    0,
    1,
    0,
    2,
    0x40,
    1,
    33,
    0,
    1,
    0,
    5,
    0x42,
    1,
    7,
    8,
    9
  ]);
});

test("malformed configuration records are rejected instead of corrupted", () => {
  const original = starts([1, 0x64, 0, 0x1f, 0xff, 0xe1, 0, 2], [0x67, 1]);
  const annex = starts([0, 0, 0, 1], [0x67, 2, 3]);
  assert.equal(replaceSequenceHeader(new Uint8Array([0]), annex, false), null);
  assert.equal(replaceSequenceHeader(original, starts([0, 0, 0, 1], [0x68, 1]), false), null);
  assert.equal(
    replaceSequenceHeader(
      original,
      starts([0, 0, 0, 1], [0x67, 2], [0, 0, 0, 1], [0x67, 3]),
      false
    ),
    null
  );
  assert.equal(replaceSequenceHeader(original, annex, true), null);
});
