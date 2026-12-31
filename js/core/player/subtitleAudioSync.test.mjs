import assert from "node:assert/strict";
import test from "node:test";
import { createVideoAudioSpeechSampler } from "./subtitleAudioSync.js";

test("every playback on the same video element can sample its audio", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const captured = new Set();
  const connections = new Map();
  const node = (name) => ({
    connect: (target) => connections.set(name, target),
    disconnect: () => connections.delete(name)
  });
  const speakers = {};
  globalThis.AudioContext = class {
    state = "running";
    destination = speakers;
    createAnalyser() {
      return { ...node("analyser"), getFloatTimeDomainData: (buffer) => buffer.fill(0.5) };
    }
    createMediaElementSource(video) {
      if (captured.has(video)) throw new Error("InvalidStateError");
      captured.add(video);
      return node("source");
    }
  };
  t.after(() => delete globalThis.AudioContext);

  const video = { paused: false, ended: false, currentTime: 1 };
  for (let playback = 0; playback < 3; playback += 1) {
    const sampler = createVideoAudioSpeechSampler(() => video);
    assert.equal(sampler.start(), true);
    t.mock.timers.tick(120);
    assert.deepEqual(sampler.frames(), [{ timeMs: 1000, rms: 0.5 }]);
    sampler.stop();
    assert.equal(sampler.isAvailable(), true);
    // The element stays audible for a later video that does not sample.
    assert.ok(connections.has("source"));
    assert.equal(connections.get("analyser"), speakers);
  }
});
