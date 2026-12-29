import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const mkv = require("../services/webos/src/audioTranscodeMatroska.js");
const { ac3RateFor } = require("../services/webos/src/audioTranscodeSource.js");

const el = (id, payload) => Buffer.concat([Buffer.from(id), mkv.size(payload.length, 4), payload]);
// A FLAC frame of 4096 samples (block size code 12), padded to `bytes`.
function flacFrame(bytes) {
  const b = Buffer.alloc(bytes);
  Buffer.from([0xff, 0xf8, 0xc9, 0x08, 0x00]).copy(b);
  return b;
}
function simpleBlock(track, relative, frame) {
  const head = Buffer.from([0x80 | track, 0, 0, 0x80]);
  head.writeInt16BE(relative, 1);
  return el([0xa3], Buffer.concat([head, frame]));
}
// One Cluster at 0 ms: FLAC blocks of 85.33 ms whose sizes are given in order.
function cluster(sizes, lastInGroup = false) {
  const blocks = sizes.map((bytes, i) => {
    const block = simpleBlock(2, Math.round((i * 4096) / 48), flacFrame(bytes));
    if (!lastInGroup || i !== sizes.length - 1) return block;
    const inner = Buffer.concat([Buffer.from([0xa1]), block.subarray(1)]);
    return el([0xa0], Buffer.concat([inner, el([0x9b], Buffer.from([85]))]));
  });
  return el([0x1f, 0x43, 0xb6, 0x75], Buffer.concat([el([0xe7], Buffer.from([0])), ...blocks]));
}
const ac3 = (bytes) => {
  const b = Buffer.alloc(bytes);
  b[0] = 0x0b;
  b[1] = 0x77;
  return b;
};
function writtenTimes(out) {
  const c = mkv.children(out, 0, out.length)[0];
  return mkv
    .children(out, c.dataStart, c.dataEnd)
    .filter((e) => e.id === 0xa3)
    .map((e) => out.readInt16BE(e.dataStart + 1));
}

test("reads FLAC block sizes from fixed and explicit codes", () => {
  assert.equal(mkv.flacSamples(Buffer.from([0xff, 0xf8, 0xc9, 0x08, 0x00, 0])), 4096);
  assert.equal(mkv.flacSamples(Buffer.from([0xff, 0xf8, 0x59, 0x08, 0x00, 0])), 4608);
  // Code 7 after a two-byte UTF-8 frame number: 16-bit size minus one.
  assert.equal(
    mkv.flacSamples(Buffer.from([0xff, 0xf8, 0x79, 0x08, 0xc2, 0x80, 0x03, 0xff, 0])),
    1024
  );
  assert.equal(mkv.flacSamples(Buffer.from([0xff, 0xf8, 0x69, 0x08, 0x05, 0x7f, 0])), 128);
  assert.throws(() => mkv.flacSamples(Buffer.from([0x7f, 0xfe, 0x80, 0x01, 0, 0])), /flac-header/);
});

test("picks the highest AC3 rate whose frame fits the smallest source block", () => {
  assert.equal(ac3RateFor(5000), 640);
  assert.equal(ac3RateFor(1884 + 7), 448); // ffmpeg DTS, 1411 kb/s stereo
  assert.equal(ac3RateFor(2013 + 7), 448); // DTS core, 1509 kb/s
  assert.equal(ac3RateFor(1006 + 7), 224); // DTS core, 768 kb/s
  assert.equal(ac3RateFor(500), undefined);
});

test("lowers the AC3 rate when laced blocks cannot hold the audio they replace", () => {
  const laced = (bytes, frames) => ({ bytes, frames, samples: 512 });
  assert.equal(ac3RateFor(4104, laced(9224, 9)), 512); // 768 kb/s, nine frames (#2673)
  assert.equal(ac3RateFor(8060, laced(18120, 9)), 640); // 1509 kb/s has room to spare
  assert.equal(ac3RateFor(1031, laced(9224, 9)), 224); // still fits the smallest block
  assert.equal(ac3RateFor(3064, laced(3064, 9)), 640); // no rate does: as without laces
});

test("fits the SimpleBlock id, header and trailing Void in the source block", () => {
  assert.equal(ac3RateFor(2567), 576);
  assert.equal(ac3RateFor(2568), 576);
  assert.equal(ac3RateFor(2569), 640);
  for (const n of [2567, 2568, 2569]) {
    const frame = ac3(ac3RateFor(n) * 4);
    const slot = { e: { start: 0, declaredDataEnd: n }, cluster: 0, clock: 0, pts: 0, end: 32 };
    const ctx = { b: Buffer.alloc(n), slots: [slot], trackNumber: 2 };
    const { out, used } = mkv.project(ctx, [frame], 0, 0, frame.length, false);
    assert.equal(used, 1);
    const block = mkv.children(out, 0, out.length)[0];
    assert.equal(block.declaredDataEnd, frame.length + 5 + mkv.size(frame.length + 4).length);
  }
});

test("does not overfill a slot shared by several AC3 frames", () => {
  const frameBytes = 2560;
  const perBlock = frameBytes + 5 + mkv.size(frameBytes + 4).length;
  const slots = (size) => [
    { e: { start: 0, declaredDataEnd: size }, cluster: 0, clock: 0, pts: 0, end: 64 }
  ];
  const frames = [ac3(frameBytes), ac3(frameBytes)];
  assert.equal(
    mkv.project(
      { b: Buffer.alloc(2 * perBlock + 2), slots: slots(2 * perBlock + 2), trackNumber: 2 },
      frames,
      0,
      0,
      frameBytes,
      false
    ).used,
    2
  );
  assert.throws(
    () =>
      mkv.project(
        { b: Buffer.alloc(2 * perBlock + 1), slots: slots(2 * perBlock + 1), trackNumber: 2 },
        frames,
        0,
        0,
        frameBytes,
        false
      ),
    /slot-capacity/
  );
});

test("treats a cue interval after the last audio packet as empty and leaves it intact", () => {
  const video = simpleBlock(1, 0, Buffer.from([1, 2, 3]));
  const crc = el([0xbf], Buffer.from([0, 0, 0, 0]));
  const b = el([0x1f, 0x43, 0xb6, 0x75], Buffer.concat([el([0xe7], Buffer.from([0])), crc, video]));
  const ctx = mkv.parse(b, 0, 2, "dts", 48000);
  assert.equal(ctx.first, null);
  assert.equal(ctx.last, null);
  assert.equal(ctx.sourceSamples, 0);
  assert.equal(ctx.input.length, 0);
  assert.equal(ctx.slots.length, 0);
  const { out, used } = mkv.project(ctx, [], 0, 0, 512, false);
  assert.equal(used, 0);
  assert.deepEqual(out, b);
});

test("writes AC3 frames of the session size, the last one in place of a BlockGroup", () => {
  const b = cluster(Array(12).fill(9000), true);
  const ctx = mkv.parse(b, 0, 2, "flac", 48000);
  assert.equal(ctx.slots.length, 12);
  assert.equal(Math.round(ctx.last), 1024);
  const frames = Array.from({ length: 32 }, () => ac3(1024));
  const { out, used } = mkv.project(ctx, frames, ctx.first, 0, 1024, true);
  assert.equal(used, 32);
  assert.deepEqual(
    writtenTimes(out),
    Array.from({ length: 32 }, (_, i) => i * 32)
  );
  assert.equal(out.length, b.length);
});

test("moves the last frame into an earlier Cluster when a small tail Cluster has no room", () => {
  // #2103: TrueHD Atmos 7.1 stores 3 s of audio in a large Cluster and a
  // 20 ms tail Cluster. The last 32 ms AC3 frame belongs to the tail, which
  // has no room, while the large Cluster still has free slots.
  const frameBytes = 2560;
  const slotBytes = frameBytes + 5 + mkv.size(frameBytes + 4).length;
  const large = 40 * slotBytes + 2;
  const tail = 4;
  const slots = [
    {
      e: { start: 0, declaredDataEnd: large },
      cluster: 0,
      clock: 0,
      pts: 0,
      end: 1000,
      sampleCount: 0
    },
    {
      e: { start: large, declaredDataEnd: large + tail },
      cluster: 1,
      clock: 1000,
      pts: 1000,
      end: 1030,
      sampleCount: 0
    }
  ];
  const ctx = { b: Buffer.alloc(large + tail), slots, trackNumber: 2 };
  const frames = Array.from({ length: 33 }, () => ac3(frameBytes));
  const { out, used } = mkv.project(ctx, frames, 0, 0, frameBytes, false);
  assert.equal(used, 33);
  assert.equal(out.length, ctx.b.length);
  const blocks = mkv.children(out, 0, large).filter((e) => e.id === 0xa3);
  assert.equal(blocks.length, 33);
  assert.equal(out.readInt16BE(blocks[32].dataStart + 1), 1024);
});

test("leaves out TrueHD frames only when they are digital silence", () => {
  // #2103: 40 ms of TrueHD silence takes less than one 640 kb/s AC3 frame.
  const frameBytes = 2560;
  const project = (audible) => {
    const slots = [800, 800, 40000].map((bytes, i, all) => {
      const start = all.slice(0, i).reduce((n, x) => n + x, 0);
      const pts = i * 1000;
      const end = pts + (i === 2 ? 64 : 1000);
      return { e: { start, declaredDataEnd: start + bytes }, cluster: 0, clock: 0, pts, end };
    });
    const ctx = { b: Buffer.alloc(41600), slots, trackNumber: 2, format: "truehd" };
    const frames = Array.from({ length: 65 }, (_, i) => {
      const frame = ac3(frameBytes);
      if (audible || i >= 62) frame[9] = i;
      return frame;
    });
    return mkv.project(ctx, frames, 0, 0, frameBytes, false);
  };
  const { out, used } = project(false);
  assert.equal(used, 65);
  // The audio that resumes at 2000 ms keeps its own timestamps.
  const written = mkv
    .children(out, 1600, 41600)
    .filter((e) => e.id === 0xa3)
    .map((e) => out.readInt16BE(e.dataStart + 1));
  assert.ok(written.includes(2016) && written.includes(2048), String(written));
  assert.throws(() => project(true), /slot-capacity/);
});

test("lends the blocks of an unusable DTS track to the TrueHD track around them", () => {
  // #2103: DTS blocks cut the TrueHD audio into pieces too small for AC3.
  const unit = Buffer.alloc(100);
  unit.writeUInt16BE(50, 0);
  const blocks = [];
  for (let i = 0; i < 38; i++) {
    blocks.push(simpleBlock(2, Math.round((i * 40) / 48), unit));
    if (i % 12 === 11) blocks.push(simpleBlock(3, Math.round((i * 40) / 48), Buffer.alloc(1000)));
  }
  const parse = (spare) =>
    mkv.parse(
      el([0x1f, 0x43, 0xb6, 0x75], Buffer.concat([el([0xe7], Buffer.from([0])), ...blocks])),
      0,
      2,
      "truehd",
      48000,
      spare
    );
  const split = parse([]);
  assert.equal(split.slots.length, 4);
  assert.throws(() => mkv.project(split, [ac3(2560)], 0, 0, 2560, false), /slot-capacity/);
  const joined = parse([3]);
  assert.equal(joined.slots.length, 1);
  assert.equal(joined.input.length, 38);
  assert.equal(joined.last, split.last);
  assert.deepEqual(writtenTimes(mkv.project(joined, [ac3(2560)], 0, 0, 2560, false).out), [0]);
});

test("leaves out the frames of digital silence, not the audio that resumes after it", () => {
  // 6.8 s of 20-byte blocks (silence), then 1.7 s of audio at about 850 kb/s:
  // the Cluster holds fewer frames than it spans.
  const b = cluster([...Array(80).fill(20), ...Array(20).fill(9000)]);
  const ctx = mkv.parse(b, 0, 2, "flac", 48000);
  const count = Math.ceil((ctx.last - 0.5) / 32);
  const frames = Array.from({ length: count }, () => ac3(1024));
  const { out, used } = mkv.project(ctx, frames, ctx.first, 0, 1024, true);
  assert.equal(used, count);
  const times = writtenTimes(out);
  const resume = Math.round((80 * 4096) / 48);
  // Every frame from the resumption on is written, at its own time.
  for (let t = Math.ceil(resume / 32) * 32; t < ctx.last - 32; t += 32)
    assert.ok(times.includes(t), `${t}`);
  assert.ok(times[0] >= resume - 232);
  // DTS keeps the strict path: no room is an error, not a gap.
  assert.throws(() => mkv.project(ctx, frames, ctx.first, 0, 1024, false), /slot-capacity/);
});
