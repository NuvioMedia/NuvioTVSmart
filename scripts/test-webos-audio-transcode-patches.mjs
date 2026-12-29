import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const patches = require("../services/webos/src/audioTranscodePatches.js");
const {
  createUnits,
  createReadAhead,
  createSourceRequest,
  planPrepare
} = require("../services/webos/src/audioTranscodeUnits.js");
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
        createRangeAgents: () => agents,
        destroyRangeAgents() {},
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
      createReadAhead,
      createSourceRequest,
      planPrepare: () => null,
      withRetry: (ctx, request) => request()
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

test("compact prepared units do not store the zero padding of a slot", () => {
  const out = Buffer.alloc(1200, 0x55);
  out.fill(0, 100, 900);
  out.fill(0x77, 100, 180);
  const entry = patches.compact({ slots: [{ e: { start: 100, declaredDataEnd: 900 } }] }, out);
  assert.equal(entry.pool.length, 80);
  for (const [from, to] of [
    [0, 1200],
    [150, 170],
    [150, 300],
    [180, 900],
    [400, 1000]
  ]) {
    const source = Buffer.alloc(1200, 0x55);
    patches.apply(entry, source, from, to);
    const expected = Buffer.alloc(1200, 0x55);
    out.copy(expected, from, from, to);
    assert.deepEqual(source, expected, `${from}-${to}`);
  }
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
  return { cues, units };
}

test("eviction skips pinned and not yet served prepared units", () => {
  const prepared = { prepared: true, bytes: 10 };
  const full = Buffer.alloc(4);
  assert.equal(patches.evictable(prepared, 0, new Set([0]), Infinity), false);
  assert.equal(patches.evictable(prepared, 1, new Set(), 1), false);
  assert.equal(patches.evictable(prepared, 0, new Set(), 1), true);
  assert.equal(patches.evictable(full, 1, new Set(), 0), true);
});

function planned(cues, units, ...times) {
  const { start, untilMs } = planPrepare(cues, ...times);
  return units.filter((u) => u.start === start || (u.start > start && u.timeMs < untilMs));
}

test("prepare keeps the cue at/before the target and the next cue interval", () => {
  const { cues, units } = ordinaryUnits();
  const list = planned(cues, units, 15000, 15000, 60000);
  assert.deepEqual(
    list.map((u) => u.timeMs),
    [10000, 20000]
  );
});

test("prepare collects every split unit of an oversized cue interval", () => {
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
  const list = planned(cues, units, 5000, 15000, 60000);
  assert.deepEqual(
    list.map((u) => u.start),
    [10, 400, 700, 1000, 1400]
  );
});

test("prepare read-ahead stops at the bounded window and the cue end", () => {
  const cues = Array.from({ length: 8 }, (_, i) => ({
    timeMs: i * 1000,
    start: 10 + i * 100
  }));
  const units = cues.map((cue, i) => ({
    start: cue.start,
    end: cues[i + 1] ? cues[i + 1].start : 810,
    timeMs: cue.timeMs
  }));
  const list = planned(cues, units, 2000, 3000, 60000);
  assert.equal(list[list.length - 1].timeMs, 4000);
});

test("single-Cluster units are read in order from a few large requests", async () => {
  const cluster = 1700000;
  const count = 24;
  const total = cluster * count;
  const file = Buffer.alloc(total, 7);
  for (let i = 0; i < count; i++) {
    const o = i * cluster;
    file.writeUInt32BE(0x1f43b675, o);
    file.writeUInt32BE(0x10000000 + cluster - 8, o + 4);
    file.set([0xe7, 0x82, i >> 8, i, 0xec, 0x10 | ((cluster - 18) >> 24)], o + 8);
    file.writeUIntBE(cluster - 18, o + 14, 3);
    file.writeUInt32BE(i, o + cluster - 4);
  }
  const requests = [];
  const fetchRange = async (start, end) => {
    requests.push([start, end]);
    return { buffer: file.subarray(start, end + 1) };
  };
  const units = createUnits([{ timeMs: 0, start: 0 }], total, fetchRange);
  const reader = createReadAhead(fetchRange, total);
  let unit = await units.at(0, {});
  for (let i = 0; i < count; i++) {
    assert.deepEqual([unit.start, unit.end, unit.timeMs], [i * cluster, (i + 1) * cluster, i]);
    const next = await units.at(unit.end, {}, reader.peek);
    const bytes = await reader.read(unit.start, unit.end - 1);
    assert.ok(bytes.equals(file.subarray(unit.start, unit.end)), `unit ${i}`);
    unit = next;
  }
  assert.equal(unit, null);
  assert.ok(requests.length < count, `${requests.length} requests for ${count} units`);
  // Data that was already dropped is still readable.
  assert.ok((await reader.read(0, 99)).equals(file.subarray(0, 100)));
});

test("read-ahead keeps every socket busy while finished blocks wait their turn", async () => {
  const pending = [];
  const reader = createReadAhead((start, end) => {
    const size = end - start + 1;
    return new Promise((resolve) => pending.push(() => resolve({ buffer: Buffer.alloc(size) })));
  }, 1e9);
  const read = reader.read(0, 99);
  pending.shift()();
  await read;
  // Three more blocks are ready but not used yet: four requests still run.
  assert.ok(pending.length - 3 >= 4, `${pending.length} requests ahead`);
});

test("read-ahead covers whole cue intervals above one block, not small ones", async () => {
  const reader = createReadAhead(
    async (start, end) => ({ buffer: Buffer.alloc(end - start + 1) }),
    1e9
  );
  const small = { start: 0, end: 3e6 };
  assert.equal(reader.covers(small), false);
  assert.equal(reader.covers({ start: 0, end: 6e6 }), true);
  assert.equal(reader.covers({ ...small, split: true }), true);
  await reader.read(0, 6e6 - 1);
  assert.equal(reader.covers(small), true);
});

function makeResponse() {
  const res = new EventEmitter();
  res.setHeader = () => {};
  res.writeHead = (status) => {
    res.status = status;
    res.headersSent = true;
  };
  res.chunks = [];
  res.write = (bytes) => {
    res.chunks.push(bytes);
    return true;
  };
  res.end = (bytes) => {
    if (bytes) res.write(bytes);
  };
  return res;
}

function preparedDtsFixture({
  ahead = 60,
  format = "dts",
  requestRange = async () => ({ buffer: Buffer.from([1, 2, 3, 4]) })
} = {}) {
  const file = new URL("../services/webos/src/audioTranscode.js", import.meta.url);
  const localRequire = createRequire(file);
  const module = { exports: {} };
  const sandbox = {
    module,
    Buffer,
    // Retry delays are not worth waiting for in a test.
    setTimeout: (run, ms) => setTimeout(run, Math.min(ms, 250)),
    ahead,
    format,
    __dirname: ".",
    require(name) {
      if (name === "./bitmapSubtitles")
        return {
          matroska: {
            createRangeRequestContext() {
              return { cancelled: false, requests: new Set() };
            },
            requestRange,
            cancelRequestContext(ctx) {
              ctx.cancelled = true;
            }
          }
        };
      if (name === "./audioTranscodeMatroska")
        return {
          project: (_, frames) => ({ used: frames.length, out: Buffer.from([5, 6, 7, 8]) })
        };
      return localRequire(name);
    }
  };
  vm.runInNewContext(
    readFileSync(file, "utf8") +
      `
    source = {request: (start, end, max, ctx) => t.requestRange("", start, end, max, 0, ctx), format, ahead, frameBytes: 2560};
    header = Buffer.alloc(4);
    meta = {totalSize: 12, cuesOffset: 12};
    requestContext = {cancelled: false};
    sessionId = "fixture";
    const s = createGeneration({start: 4, end: 8, timeMs: 0});
    s.units.set(1, {start: 8, end: 12, timeMs: 32});
    s.cache.set(0, {prepared: true, bytes: 0, ranges: [], pool: Buffer.alloc(0)});
    s.contexts.set(1, Promise.resolve({clockReady: true, last: 104 * 32}));
    s.index = 1;
    s.anchor = 0;
    s.seekHold = true;
    s.pinned.add(0);
    s.raw.push(Buffer.from([9]));
    for (let i = 0; i < 75; i++) s.frames.push(Buffer.alloc(2560));
    module.exports.fixture = {handleRequest, s, supplyFrames: () => {
      for (let i = 0; i < 29; i++) s.frames.push(Buffer.alloc(2560));
      wake();
    }};
  `,
    sandbox
  );
  const { handleRequest, s, supplyFrames } = module.exports.fixture;
  const requests = [];
  return {
    s,
    supplyFrames,
    get(route, range) {
      const res = makeResponse();
      const done = handleRequest(
        { method: "GET", url: "/audio-transcode/fixture/" + route, headers: { range } },
        res
      );
      requests.push(done);
      return { res, done };
    },
    async stop() {
      module.exports.stop();
      await Promise.all(requests);
    }
  };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a temporary source error is retried, a permanent one is not", async () => {
  const failWith = (statusCode, times) => {
    let calls = 0;
    const requestRange = async () => {
      if (calls++ < times)
        throw Object.assign(new Error("HTTP " + statusCode), { details: { statusCode } });
      return { buffer: Buffer.from([1, 2, 3, 4]) };
    };
    return { requestRange, calls: () => calls };
  };
  const read = async (source) => {
    const f = preparedDtsFixture({ requestRange: source.requestRange });
    try {
      const { res, done } = f.get("media.mkv", "bytes=4-7");
      await done;
      return { body: Buffer.concat(res.chunks), error: f.s.error };
    } finally {
      await f.stop();
    }
  };
  const busy = failWith(500, 2);
  assert.deepEqual(await read(busy), { body: Buffer.from([1, 2, 3, 4]), error: null });
  assert.equal(busy.calls(), 3);
  const down = failWith(503, Infinity);
  assert.equal((await read(down)).error, "HTTP 503");
  assert.equal(down.calls(), 4, "a source that stays down still fails");
  const gone = failWith(404, Infinity);
  assert.equal((await read(gone)).error, "HTTP 404");
  assert.equal(gone.calls(), 1);
});

test("an AVPlay Range can receive the first unprepared DTS unit before release", async () => {
  const f = preparedDtsFixture();
  const worker = f.get("input?g=1");
  try {
    await f.get("media.mkv", "bytes=4-7").done;
    assert.equal(worker.res.status, undefined, "a cached read must leave the worker held");

    const original = f.get("media.mkv", "bytes=4-11");
    const retry = f.get("media.mkv", "bytes=8-11");
    await turn();
    assert.equal(f.s.wanted, 104);
    assert.equal(f.s.frames.length, 75);
    assert.equal(worker.res.status, 200, "the native read is waiting for the worker");
    assert.deepEqual(Buffer.concat(worker.res.chunks), Buffer.from([9]));

    original.res.emit("close");
    assert.equal(f.s.seekReaders, 1, "the retry still needs the worker");
    f.supplyFrames();
    await Promise.all([original.done, retry.done]);
    assert.deepEqual(Buffer.concat(original.res.chunks), Buffer.from([1, 2, 3, 4]));
    assert.deepEqual(Buffer.concat(retry.res.chunks), Buffer.from([5, 6, 7, 8]));
    assert.equal(f.s.processed, 1, "overlapping reads share the same conversion");
    assert.ok(f.s.seekHold && f.s.pinned.has(0));
    assert.equal(f.s.seekReaders, 0);
    assert.equal(retry.res.listenerCount("close"), 1);
  } finally {
    await f.stop();
  }
});

test("a unit read early waits for room instead of failing the conversion", async () => {
  const f = preparedDtsFixture();
  try {
    f.s.seekHold = false;
    f.s.raw.length = 0;
    f.s.wanted = 104;
    f.s.nextInput = 2;
    f.s.units.set(2, { start: 8, end: 12, timeMs: 64 });
    f.s.contexts.get(1).bytes = 24 * 1024 * 1024;
    const worker = f.get("input?g=1");
    await turn();
    assert.equal(f.s.error, null);
    assert.equal(worker.res.status, undefined);
  } finally {
    await f.stop();
  }
});

test("a Range that catches up with the seek being prepared gets the converted unit", async () => {
  const f = preparedDtsFixture();
  try {
    f.s.compact = true;
    f.s.contexts.set(
      1,
      Promise.resolve({
        clockReady: true,
        last: 104 * 32,
        slots: [{ e: { start: 0, declaredDataEnd: 2 } }]
      })
    );
    const read = f.get("media.mkv", "bytes=4-11");
    await turn();
    f.supplyFrames();
    await read.done;
    assert.equal(f.s.error, null);
    // Source bytes with the converted audio slot (5, 6) written over them.
    assert.deepEqual(Buffer.concat(read.res.chunks), Buffer.from([1, 2, 3, 4, 5, 6, 3, 4]));
  } finally {
    await f.stop();
  }
});

test("closing the last waiting Range drops its DTS input demand", async () => {
  const f = preparedDtsFixture();
  try {
    const read = f.get("media.mkv", "bytes=8-11");
    await turn();
    assert.equal(f.s.seekReaders, 1);
    read.res.emit("close");
    assert.equal(f.s.seekReaders, 0);
    const worker = f.get("input?g=1");
    await turn();
    assert.equal(worker.res.status, undefined);
    await f.get("release?g=1").done;
    await worker.done;
    f.supplyFrames();
    await read.done;
    assert.equal(f.s.seekReaders, 0);
  } finally {
    await f.stop();
  }
});

test("a generation with a video-only tail serves the source bytes and ends input", async () => {
  const size = (n) => Buffer.from([0x80 | n]);
  const el = (id, ...parts) => {
    const payload = Buffer.concat(parts);
    return Buffer.concat([Buffer.from(id), size(payload.length), payload]);
  };
  const body = el(
    [0x1f, 0x43, 0xb6, 0x75],
    el([0xe7], Buffer.from([0])),
    el([0xa3], Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), Buffer.from([1, 2, 3])]))
  );
  const file = new URL("../services/webos/src/audioTranscode.js", import.meta.url);
  const localRequire = createRequire(file);
  const module = { exports: {} };
  const counters = { reads: 0 };
  const sandbox = {
    module,
    Buffer,
    setTimeout,
    counters,
    __dirname: ".",
    require(name) {
      if (name === "./bitmapSubtitles")
        return {
          matroska: {
            createRangeRequestContext() {
              return { cancelled: false, requests: new Set() };
            },
            requestRange: async (_, start, end) => {
              counters.reads++;
              return { buffer: body.subarray(start, end + 1) };
            },
            cancelRequestContext(ctx) {
              ctx.cancelled = true;
            }
          }
        };
      return localRequire(name);
    }
  };
  vm.runInNewContext(
    readFileSync(file, "utf8") +
      `
    source = {request: (start, end, max, ctx) => t.requestRange("", start, end, max, 0, ctx), ahead: null, frameBytes: 512, format: "dts", sampleRate: 48000, codecPrivate: null, trackNumber: 2, passthrough: false};
    header = Buffer.alloc(0);
    cues = [{timeMs: 0, start: 0}];
    meta = {totalSize: ${body.length}, cuesOffset: ${body.length}, timecodeScaleNs: 1000000};
    units = {at: async (pos) => (pos === 0 ? {start: 0, end: ${body.length}, timeMs: 0} : null)};
    sessionId = "tail";
    requestContext = {cancelled: false, requests: new Set()};
    const s = createGeneration({start: 0, end: ${body.length}, timeMs: 0});
    module.exports.fixture = {handleRequest, s};
  `,
    sandbox
  );
  const { handleRequest, s } = module.exports.fixture;
  try {
    const res = makeResponse();
    await handleRequest(
      {
        method: "GET",
        url: "/audio-transcode/tail/media.mkv",
        headers: { range: `bytes=0-${body.length - 1}` }
      },
      res
    );
    assert.equal(res.status, 206);
    assert.deepEqual(Buffer.concat(res.chunks), body);
    const input = makeResponse();
    await handleRequest(
      { method: "GET", url: "/audio-transcode/tail/input?g=1", headers: {} },
      input
    );
    assert.equal(input.status, 204);
    assert.equal(Buffer.concat(input.chunks).length, 0);
    assert.equal(s.error, null);
    assert.equal(counters.reads, 1);
  } finally {
    module.exports.stop();
  }
});

test("video-only Clusters end the audio only when they span enough time", async () => {
  // #2103: at 100 Mb/s two Clusters in a row can hold only video, so counting
  // them ended the conversion while the next Cluster still had audio.
  const file = new URL("../services/webos/src/audioTranscode.js", import.meta.url);
  const localRequire = createRequire(file);
  const firstInputAfterGap = async (stepMs) => {
    const module = { exports: {} };
    const sandbox = {
      module,
      Buffer,
      setTimeout,
      __dirname: ".",
      require(name) {
        if (name === "./bitmapSubtitles")
          return {
            matroska: {
              createRangeRequestContext: () => ({ cancelled: false }),
              requestRange: async (_, start, end) => ({
                buffer: Buffer.from(
                  Uint8Array.from({ length: end - start + 1 }, (_value, i) => start + i)
                )
              }),
              cancelRequestContext() {}
            }
          };
        if (name === "./audioTranscodeMatroska")
          return {
            // Units 0 and 4 have audio, 1 to 3 only video.
            parse: (b) =>
              b[0] % 4
                ? { first: null, last: null, input: [], slots: [] }
                : {
                    first: b[0] * stepMs,
                    last: (b[0] + 4) * stepMs,
                    input: [Buffer.from([b[0] + 1])],
                    slots: []
                  }
          };
        return localRequire(name);
      }
    };
    vm.runInNewContext(
      readFileSync(file, "utf8") +
        `
      source = {request: (start, end, max, ctx) => t.requestRange("", start, end, max, 0, ctx), ahead: null, frameBytes: 2560, format: "flac", sampleRate: 48000, codecPrivate: null, trackNumber: 2};
      cues = [{timeMs: 0, start: 0}];
      meta = {totalSize: 100, cuesOffset: 100};
      units = {at: async (pos) => ({start: pos, end: pos + 1, timeMs: pos * ${stepMs}})};
      requestContext = {cancelled: false};
      const s = createGeneration({start: 0, end: 1, timeMs: 0});
      s.wanted = 1;
      s.expectedPts = null;
      module.exports.fixture = {input, s};
    `,
      sandbox
    );
    const { input, s } = module.exports.fixture;
    try {
      assert.deepEqual([...(await input(s))], [1]);
      // The audio of unit 0 ends where unit 1 starts.
      s.expectedPts = stepMs;
      const next = [...(await input(s))];
      return { next, contexts: s.contexts.size };
    } finally {
      module.exports.stop();
    }
  };
  const short = await firstInputAfterGap(5);
  assert.deepEqual(short.next, [5]);
  assert.ok(short.contexts <= 4, `kept ${short.contexts} units`);
  const long = await firstInputAfterGap(6000);
  assert.deepEqual(long.next, []);
});

test("worker finishes a generation with no audio without loading FFmpeg", async () => {
  const source = readFileSync(
    new URL("../services/webos/runtime/dts/worker.js", import.meta.url),
    "utf8"
  );
  const messages = [];
  class FakeXHR {
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    send() {
      assert.match(this.url, /\/input\?g=1$/);
      this.status = 204;
      this.response = new ArrayBuffer(0);
    }
  }
  const sandbox = {
    XMLHttpRequest: FakeXHR,
    performance: { now: () => 0 },
    btoa: (value) => Buffer.from(value).toString("base64"),
    postMessage: (message) => messages.push(message),
    WebAssembly: {},
    setTimeout,
    importScripts() {
      throw Error("must not load FFmpeg");
    },
    fetch() {
      throw Error("must not fetch");
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  await sandbox.onmessage({
    data: { base: "http://127.0.0.1:1", path: "/audio-transcode/tail", g: 1 }
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ret, 0);
  assert.equal(messages[0].error, undefined);
});

test("the DTS read-ahead exception is limited to the Tizen path", async () => {
  for (const options of [{ ahead: null }, { format: "truehd" }]) {
    const f = preparedDtsFixture(options);
    try {
      const worker = f.get("input?g=1");
      f.get("media.mkv", "bytes=8-11");
      await turn();
      assert.equal(worker.res.status, undefined);
      f.supplyFrames();
    } finally {
      await f.stop();
    }
  }
});

test("eager read-ahead starts with small blocks and covers small intervals", async () => {
  const sizes = [];
  const reader = createReadAhead(
    async (start, end) => {
      sizes.push(end - start + 1);
      return { buffer: Buffer.alloc(end - start + 1) };
    },
    1e9,
    true
  );
  assert.equal(reader.covers({ start: 0, end: 3e6 }), true);
  await reader.read(0, 99);
  assert.ok(sizes.every((size) => size === 1024 * 1024));
  for (let at = 0; at < 80; at++) await reader.read(at * 1048576, at * 1048576 + 1048575);
  assert.equal(sizes.at(-1), 4 * 1024 * 1024);
});

test("a source request keeps the resolved address until it stops working", async () => {
  const calls = [];
  let expired = false;
  const request = createSourceRequest("http://addon/play", async (url) => {
    calls.push(url);
    if (url === "http://cdn/1" && expired)
      throw Object.assign(new Error("gone"), { details: { statusCode: 403 } });
    return { finalUrl: expired ? "http://cdn/2" : "http://cdn/1" };
  });
  await request(0, 1, 2, {});
  await request(2, 3, 2, {});
  expired = true;
  await request(4, 5, 2, {});
  assert.equal(request.resolvedUrl(), "http://cdn/2");
  assert.deepEqual(calls, [
    "http://addon/play",
    "http://cdn/1",
    "http://cdn/1",
    "http://addon/play"
  ]);
});

test("a rate limit is not answered with another request at once", async () => {
  let calls = 0;
  const request = createSourceRequest(
    "http://addon/play",
    async () => {
      calls++;
      throw Object.assign(new Error("slow down"), { details: { statusCode: 429 } });
    },
    "http://cdn/1"
  );
  await assert.rejects(request(0, 1, 2, {}), /slow down/);
  assert.equal(calls, 1);
  assert.equal(request.resolvedUrl(), "http://addon/play");
});

test("frames spared by the first unit pass through a unit without room for them", async () => {
  const file = new URL("../services/webos/src/audioTranscode.js", import.meta.url);
  const localRequire = createRequire(file);
  const module = { exports: {} };
  const written = [];
  // Room for this many frames in each unit: the second one only fits its own.
  const room = [100, 2, 100];
  const sandbox = {
    module,
    Buffer,
    setTimeout,
    __dirname: ".",
    require(name) {
      if (name !== "./audioTranscodeMatroska") return localRequire(name);
      return {
        project(ctx, frames, anchor, firstFrame) {
          if (frames.length > room[ctx.index]) throw Error("slot-capacity");
          frames.forEach((_, i) => written.push(firstFrame + i));
          return { used: frames.length, out: Buffer.alloc(1) };
        }
      };
    }
  };
  vm.runInNewContext(
    readFileSync(file, "utf8") +
      `
    source = {ahead: null, format: "dts", frameBytes: 1, lastResortTracks: []};
    header = Buffer.alloc(0);
    meta = {totalSize: 9, cuesOffset: 9};
    requestContext = {cancelled: false, requests: new Set()};
    const s = createGeneration({start: 0, end: 1, timeMs: 0});
    s.anchor = 0;
    s.frames = Array.from({length: 62}, () => Buffer.alloc(1));
    [40, 42, 62].forEach((end, index) => {
      s.units.set(index, {start: index, end: index + 1, timeMs: 0});
      s.contexts.set(index, Promise.resolve({
        index, first: 0, last: end * 32, clockReady: true, b: Buffer.alloc(1),
        slots: Array.from({length: 30}, () => ({}))
      }));
    });
    module.exports.fixture = {buildConverted, s};
  `,
    sandbox
  );
  const { buildConverted, s } = module.exports.fixture;
  try {
    const counts = [];
    for (let i = 0; i < 3; i++) {
      await buildConverted(s, i);
      counts.push(s.frameIndex);
    }
    assert.deepEqual(counts, [37, 39, 62]);
    assert.deepEqual(
      written,
      Array.from({ length: 62 }, (_, i) => i)
    );
  } finally {
    module.exports.stop();
  }
});
