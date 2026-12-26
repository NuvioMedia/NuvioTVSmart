import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BufferSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output
} from "../node_modules/mediabunny/dist/modules/src/index.js";
import { prepareSampleTable } from "./mp4SampleTable.ts";

const FRAMES = 1500;
async function movie(reordered) {
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target: new BufferTarget()
  });
  const video = new EncodedVideoPacketSource("vp9");
  const audio = new EncodedAudioPacketSource("opus");
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  await output.start();
  const config = { codec: "vp09.00.10.08", codedWidth: 64, codedHeight: 64 };
  const sound = { codec: "opus", sampleRate: 48000, numberOfChannels: 2 };
  // Decoded as 0 3 1 2: every third frame is needed by the two shown before it.
  const shown = (frame) => {
    const place = frame % 30;
    if (!reordered || place === 0 || place > 27) return frame;
    return frame + [2, -1, -1][(place - 1) % 3];
  };
  for (let frame = 0; frame < FRAMES; frame += 1) {
    const type = frame % 30 ? "delta" : "key";
    const data = new Uint8Array(10 + (frame % 7));
    await video.add(new EncodedPacket(data, type, shown(frame) / 25, 1 / 25), {
      decoderConfig: config
    });
    await audio.add(new EncodedPacket(new Uint8Array(5 + (frame % 3)), "key", frame / 25, 1 / 25), {
      decoderConfig: sound
    });
  }
  await output.finalize();
  return output.target.buffer;
}

async function tracks(buffer) {
  const input = new Input({ formats: [MP4], source: new BufferSource(buffer) });
  return input.getTracks();
}
const table = (track) => {
  const internal = track._backing.internalTrack;
  return internal.demuxer.getSampleTableForTrack(internal);
};

for (const reordered of [true, false]) {
  test(`the prepared table matches the original, reordered frames: ${reordered}`, async () => {
    const buffer = await movie(reordered);
    const [plain, prepared] = [await tracks(buffer), await tracks(buffer)];
    let turns = 0;
    for (const [index, track] of prepared.entries()) {
      await prepareSampleTable(track, async () => Boolean(++turns));
      assert.ok(track._backing.internalTrack.sampleTable, "the table is ready before it is needed");
      assert.deepEqual(table(track), table(plain[index]));
    }
    assert.equal(table(prepared[0]).sampleCompositionTimeOffsets.length > 0, reordered);
    assert.ok(turns > 6, "long lists are read in several turns");
  });
}

test("closing at any moment leaves no half-read table", async () => {
  const buffer = await movie(true);
  const [complete] = await tracks(buffer);
  let turns = 0;
  await prepareSampleTable(complete, async () => Boolean(++turns));
  for (let stop = 1; stop <= turns; stop += 1) {
    const [track] = await tracks(buffer);
    let left = stop;
    await prepareSampleTable(track, async () => --left > 0);
    assert.equal(track._backing.internalTrack.sampleTable, null);
    assert.equal(Object.hasOwn(track._backing.internalTrack.demuxer, "traverseBox"), false);
  }
});

test("other containers are left alone", async () => {
  await prepareSampleTable(undefined, async () => true);
  await prepareSampleTable({ _backing: { internalTrack: { demuxer: {} } } }, async () => true);
});
