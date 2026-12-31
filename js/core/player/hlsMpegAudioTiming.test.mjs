import assert from "node:assert/strict";
import { test } from "node:test";
import { createMpegAudioBufferController } from "./hlsMpegAudioTiming.js";

// hls.js queues the append and sets the offset to the start of the segment when it runs.
function offsetsFor(container, appends) {
  const offsets = [];
  class Base {
    constructor() {
      this.tracks = { audio: { container } };
    }
    onBufferAppending(_event, { type, frag }) {
      this.updateTimestampOffset({}, frag.start, 0.1, type, frag.sn, 0);
    }
    updateTimestampOffset(_sourceBuffer, offset) {
      offsets.push(offset);
    }
  }
  const controller = new (createMpegAudioBufferController({
    DefaultConfig: { bufferController: Base }
  }))();
  appends.forEach((data) => controller.onBufferAppending("", data));
  return offsets;
}

const segment = (sn, audioStart) => ({
  sn,
  start: sn * 10,
  elementaryStreams: { audio: audioStart === null ? null : { startPTS: audioStart } }
});

test("MP2 audio is placed at its own time, not at the start of the segment (#2702)", () => {
  const appends = [
    { type: "audio", frag: segment(0, 0.49) },
    { type: "video", frag: segment(0, 0.49) },
    { type: "audio", frag: segment(1, 10.49) },
    { type: "audio", frag: segment(2, null) }
  ];
  assert.deepEqual(offsetsFor("audio/mpeg", appends), [0.49, 0, 10.49, 20]);
  assert.deepEqual(offsetsFor("audio/mp4", appends), [0, 0, 10, 20]);
});

test("without a buffer controller to extend, hls.js keeps its own", () => {
  assert.equal(createMpegAudioBufferController(null), null);
  assert.equal(createMpegAudioBufferController({ DefaultConfig: {} }), null);
});
