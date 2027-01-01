import assert from "node:assert/strict";
import { test } from "node:test";
import { nudgeStuckLiveBuffer } from "./hlsStuckBuffer.js";

const Hls = {
  Events: { ERROR: "error", DESTROYING: "destroying" },
  ErrorTypes: { MEDIA_ERROR: "mediaError" },
  ErrorDetails: { BUFFER_STALLED_ERROR: "bufferStalledError" }
};

function setup(t, { end = 215, ...state } = {}) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const handlers = { error: [], destroying: [] };
  const hls = {
    fatal: [],
    on: (event, handler) => handlers[event].push(handler),
    trigger(event, data) {
      if (data?.fatal) this.fatal.push(data.details);
      handlers[event].forEach((handler) => handler(event, data));
    }
  };
  const seeks = [];
  let time = 203.6;
  const video = {
    readyState: 4,
    paused: false,
    seeking: false,
    end,
    get currentTime() {
      return time;
    },
    set currentTime(value) {
      seeks.push(Number(value.toFixed(1)));
      time = value;
    },
    get buffered() {
      return { length: 1, start: () => 180, end: () => this.end };
    },
    play: (seconds) => (time += seconds),
    ...state
  };
  nudgeStuckLiveBuffer(hls, Hls, video);
  const stall = () => hls.trigger("error", { details: "bufferStalledError", fatal: false });
  return { hls, video, seeks, stall, tick: (ms) => t.mock.timers.tick(ms) };
}

test("a live channel stuck with video ready is nudged and plays on (#2702)", (t) => {
  const { hls, video, seeks, stall, tick } = setup(t, { end: 203.7 });
  stall();
  tick(10000);
  assert.deepEqual(seeks, [], "no video ready yet");
  video.end = 215;
  tick(2000);
  assert.deepEqual(seeks, [203.7]);
  video.play(0.5);
  tick(20000);
  assert.deepEqual(seeks, [203.7]);
  assert.deepEqual(hls.fatal, []);
});

test("a channel that never moves again ends with a fatal stall", (t) => {
  const { hls, seeks, stall, tick } = setup(t);
  stall();
  tick(30000);
  assert.deepEqual(seeks, [203.7, 203.9, 204.2]);
  assert.deepEqual(hls.fatal, ["bufferStalledError"]);
});

test("a pause, a stall that ends by itself and a closed channel are left alone", (t) => {
  for (const change of [
    ({ video }) => (video.paused = true),
    ({ video }) => video.play(0.3),
    ({ hls }) => hls.trigger("destroying")
  ]) {
    const player = setup(t);
    player.stall();
    change(player);
    player.tick(30000);
    assert.deepEqual(player.seeks, []);
    assert.deepEqual(player.hls.fatal, []);
    t.mock.timers.reset();
  }
});
