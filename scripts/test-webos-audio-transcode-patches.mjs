import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const patches = require("../services/webos/src/audioTranscodePatches.js");
const { planPrepare } = require("../services/webos/src/audioTranscodeUnits.js");
const { matroska } = require("../services/webos/src/bitmapSubtitles.js");

test("audio conversion playback generations reuse one keep-alive connection", async () => {
  const audioPath = require.resolve("../services/webos/src/audioTranscode.js");
  delete require.cache[audioPath];
  let contextsCreated = 0;
  const recordedContexts = [];
  const agents = { fakeKeepAliveAgent: true };
  const rangeContext = () => {
    contextsCreated += 1;
    return {
      cancelled: false,
      requests: new Set(),
      agents,
      id: contextsCreated
    };
  };
  const unit = { start: 0, end: 64, timeMs: 0 };
  const stubs = {
    "./bitmapSubtitles": {
      matroska: {
        createRangeRequestContext: rangeContext,
        cancelRequestContext(context) {
          context.cancelled = true;
          context.agents = null;
        },
        requestRange(url, start, end, maxBytes, redirects, context) {
          recordedContexts.push(context);
          return Promise.reject(new Error("stop-after-context"));
        }
      }
    },
    "./audioTranscodeSource": {
      prepare: async () => ({
        header: Buffer.alloc(0),
        meta: { totalSize: 1024, cuesOffset: 512, timecodeScaleNs: 1000000 },
        cues: [{ timeMs: 0, start: 0 }],
        trackNumber: 1,
        trackIndex: 0,
        format: "dts",
        frameBytes: 2560,
        sampleRate: 48000,
        codecPrivate: null,
        downmix: false,
        bitrate: 640
      }),
      prepareCompatible: async () => {
        throw new Error("not used");
      }
    },
    "./audioTranscodeMatroska": {
      parse: () => ({ slots: [], input: [], first: 0, last: 0, sourceSamples: 0 }),
      project: () => ({ out: Buffer.alloc(0), used: 0 })
    },
    "./audioTranscodeUnits": {
      createUnits: () => ({ at: async () => unit }),
      planPrepare: async () => []
    },
    "./audioTranscodePatches": {
      compact: (ctx, out) => ({ prepared: true, length: out.length, bytes: out.length }),
      entryBytes: (entry) => entry.length,
      evictable: () => true,
      apply: () => {}
    },
    "./audioTranscodeClock": {
      reconcileDtsClock: async () => {}
    }
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent && parent.filename === audioPath && Object.hasOwn(stubs, request)) {
      return stubs[request];
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let audioTranscode;
  try {
    audioTranscode = require(audioPath);
  } finally {
    Module._load = originalLoad;
  }

  try {
    const session = await audioTranscode.createSession({
      url: "http://127.0.0.1/movie.mkv",
      trackNumber: 1
    });
    const ended = new Promise((resolve) => {
      const res = new EventEmitter();
      res.headersSent = false;
      res.setHeader = () => {};
      res.writeHead = () => {
        res.headersSent = true;
      };
      res.end = () => resolve(res);
      res.write = () => true;
      audioTranscode.handle(
        {
          url: `/audio-transcode/${session.id}/media.mkv`,
          method: "GET",
          headers: { range: "bytes=0-" }
        },
        res
      );
    });
    await ended;
    assert.equal(recordedContexts.length, 1);
    assert.equal(contextsCreated, 2, "playback generation must open its own range context");
    assert.notEqual(recordedContexts[0].id, 1, "generation must not reuse the prepare context");
    assert.equal(
      recordedContexts[0].agents,
      agents,
      "generation range reads must share a keep-alive agent"
    );
  } finally {
    audioTranscode.stop();
    delete require.cache[audioPath];
  }
});

test("audio conversion range reads reuse one keep-alive connection", async () => {
  let connections = 0;
  const server = http.createServer((req, res) => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
    const start = Number(match?.[1] || 0);
    const end = Number(match?.[2] || start);
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/512`,
      "Content-Length": String(end - start + 1)
    });
    res.end(Buffer.alloc(end - start + 1, 0x41));
  });
  server.on("connection", () => {
    connections += 1;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const context = matroska.createRangeRequestContext();
  try {
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}/movie.mkv`;
    for (let index = 0; index < 4; index += 1) {
      const start = index * 64;
      const result = await matroska.requestRange(url, start, start + 63, 64, 0, context);
      assert.equal(result.buffer.length, 64);
    }
    assert.equal(connections, 1, "consecutive ranges must reuse the keep-alive socket");
  } finally {
    matroska.cancelRequestContext(context);
    assert.equal(context.agents, null, "cancelling the context releases its keep-alive agents");
    await new Promise((resolve) => server.close(resolve));
  }
});

test("compact prepared units only keep rewritten audio slots", () => {
  const out = Buffer.alloc(1200, 0x55);
  const slots = [
    { e: { start: 100, declaredDataEnd: 220 } },
    { e: { start: 600, declaredDataEnd: 700 } }
  ];
  for (let i = 100; i < 220; i++) out[i] = i & 0xff;
  for (let i = 600; i < 700; i++) out[i] = (i * 3) & 0xff;
  const entry = patches.compact({ slots }, out);
  assert.equal(entry.prepared, true);
  assert.equal(entry.length, out.length);
  assert.equal(entry.pool.length, 220);
  assert.ok(entry.bytes >= entry.pool.length);
  const source = Buffer.alloc(1200, 0x55);
  patches.apply(entry, source, 50, 800);
  assert.deepEqual(source, out);
  const partial = Buffer.alloc(1200, 0x55);
  patches.apply(entry, partial, 200, 650);
  assert.deepEqual(partial.subarray(0, 200), Buffer.alloc(200, 0x55));
  assert.deepEqual(partial.subarray(200, 220), out.subarray(200, 220));
  assert.deepEqual(partial.subarray(220, 600), Buffer.alloc(380, 0x55));
  assert.deepEqual(partial.subarray(600, 650), out.subarray(600, 650));
  assert.deepEqual(partial.subarray(650), Buffer.alloc(550, 0x55));
});

function ordinaryUnits() {
  const cues = [
    { timeMs: 0, start: 10 },
    { timeMs: 10000, start: 1010 },
    { timeMs: 20000, start: 2010 },
    { timeMs: 30000, start: 3010 }
  ];
  const units = cues.map((cue, i) => ({
    start: cue.start,
    end: cues[i + 1] ? cues[i + 1].start : 4010,
    timeMs: cue.timeMs
  }));
  const at = async (pos) => units.find((u) => pos >= u.start && pos < u.end) || null;
  return { cues, units, at, cuesOffset: 4010 };
}

test("eviction skips pinned and not yet served prepared units", () => {
  const prepared = { prepared: true, bytes: 10 };
  const full = Buffer.alloc(4);
  assert.equal(patches.evictable(prepared, 0, new Set([0]), Infinity), false);
  assert.equal(patches.evictable(prepared, 1, new Set(), 1), false);
  assert.equal(patches.evictable(prepared, 0, new Set(), 1), true);
  assert.equal(patches.evictable(full, 1, new Set(), 0), true);
});

test("prepare keeps the cue at/before the target and the next cue interval", async () => {
  const { cues, at, cuesOffset } = ordinaryUnits();
  const list = await planPrepare(cues, cuesOffset, { at }, 15000, {}, 15000, 60000);
  assert.deepEqual(
    list.map((u) => u.timeMs),
    [10000, 20000]
  );
});

test("prepare collects every split unit of an oversized cue interval", async () => {
  const cues = [
    { timeMs: 0, start: 10 },
    { timeMs: 10000, start: 1000 },
    { timeMs: 20000, start: 2000 }
  ];
  const units = [
    { start: 10, end: 400, timeMs: 0 },
    { start: 400, end: 700, timeMs: 3000 },
    { start: 700, end: 1000, timeMs: 6000 },
    { start: 1000, end: 1400, timeMs: 10000 },
    { start: 1400, end: 2000, timeMs: 15000 },
    { start: 2000, end: 2400, timeMs: 20000 }
  ];
  const at = async (pos) => units.find((u) => pos >= u.start && pos < u.end) || null;
  const list = await planPrepare(cues, 2400, { at }, 5000, {}, 15000, 60000);
  assert.deepEqual(
    list.map((u) => u.start),
    [10, 400, 700, 1000, 1400]
  );
});

test("prepare read-ahead stops at the bounded window and the cue end", async () => {
  const cues = Array.from({ length: 8 }, (_, i) => ({
    timeMs: i * 1000,
    start: 10 + i * 100
  }));
  const units = cues.map((cue, i) => ({
    start: cue.start,
    end: cues[i + 1] ? cues[i + 1].start : 810,
    timeMs: cue.timeMs
  }));
  const at = async (pos) => units.find((u) => pos >= u.start && pos < u.end) || null;
  const list = await planPrepare(cues, 810, { at }, 2000, {}, 3000, 60000);
  assert.equal(list[list.length - 1].timeMs, 4000);
});
