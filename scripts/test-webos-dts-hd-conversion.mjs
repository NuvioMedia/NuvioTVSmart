import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const transcode = require("../services/webos/src/audioTranscode.js");

const CORE_BYTES = 2012; // 1509 kb/s
const CLUSTER_FRAMES = 96; // 512 samples each: 1024 ms, 32 AC3 frames

function el(id, ...parts) {
  const payload = Buffer.concat(parts);
  const n = payload.length;
  return Buffer.concat([
    Buffer.from(id),
    Buffer.from([0x10 | (n >> 24), (n >> 16) & 255, (n >> 8) & 255, n & 255]),
    payload
  ]);
}
const uint = (n) => Buffer.from([(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const float = (n) => {
  const b = Buffer.alloc(4);
  b.writeFloatBE(n);
  return b;
};
// A DTS frame whose header declares the core size, followed by `bytes` in all.
function dtsFrame(bytes, core = CORE_BYTES) {
  const b = Buffer.alloc(bytes);
  b.writeUInt32BE(0x7ffe8001, 0);
  const blocks = 512 / 32 - 1,
    size = core - 1;
  b[4] = blocks >> 6;
  b[5] = ((blocks & 63) << 2) | (size >> 12);
  b[6] = (size >> 4) & 255;
  b[7] = (size & 15) << 4;
  return b;
}
function simpleBlock(track, relative, payload) {
  const head = Buffer.from([0x80 | track, 0, 0, 0x80]);
  head.writeInt16BE(relative, 1);
  return el([0xa3], head, payload);
}
// DTS frames of equal size in one block, as mkvmerge laces them.
function lacedBlock(track, relative, frames) {
  const head = Buffer.from([0x80 | track, 0, 0, 0x84, frames.length - 1]);
  head.writeInt16BE(relative, 1);
  return el([0xa3], head, ...frames);
}
const dtsClusters = (frameSizes) =>
  frameSizes.map((bytes) =>
    Array.from({ length: CLUSTER_FRAMES }, (_, j) =>
      simpleBlock(2, Math.round((j * 512) / 48), dtsFrame(bytes))
    )
  );
// One Cluster of `clusterMs` per entry of `audio`, which holds its audio blocks.
function file(audio, codecs = ["A_DTS"], clusterMs = 1024) {
  const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], uint(1000000)));
  const tracks = el(
    [0x16, 0x54, 0xae, 0x6b],
    el([0xae], el([0xd7], uint(1)), el([0x83], uint(1)), el([0x86], Buffer.from("V_TEST"))),
    ...codecs.map((codec, i) =>
      el(
        [0xae],
        el([0xd7], uint(i + 2)),
        el([0x83], uint(2)),
        el([0x86], Buffer.from(codec)),
        el([0xe1], el([0xb5], float(48000)), el([0x9f], uint(6)))
      )
    )
  );
  const clusters = audio.map((blocks, i) =>
    el(
      [0x1f, 0x43, 0xb6, 0x75],
      el([0xe7], uint(Math.round(i * clusterMs))),
      simpleBlock(1, 0, Buffer.alloc(100)),
      ...blocks
    )
  );
  const seekHead = (position) =>
    el(
      [0x11, 0x4d, 0x9b, 0x74],
      el(
        [0x4d, 0xbb],
        el([0x53, 0xab], Buffer.from([0x1c, 0x53, 0xbb, 0x6b])),
        el([0x53, 0xac], uint(position))
      )
    );
  let position = seekHead(0).length + info.length + tracks.length;
  const cues = [];
  clusters.forEach((cluster, i) => {
    cues.push(
      el(
        [0xbb],
        el([0xb3], uint(Math.round(i * clusterMs))),
        el([0xb7], el([0xf7], uint(1)), el([0xf1], uint(position)))
      )
    );
    position += cluster.length;
  });
  return Buffer.concat([
    el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], Buffer.from("matroska"))),
    el(
      [0x18, 0x53, 0x80, 0x67],
      seekHead(position),
      info,
      tracks,
      ...clusters,
      el([0x1c, 0x53, 0xbb, 0x6b], ...cues)
    )
  ]);
}
const listen = (server) =>
  new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))
  );

// Plays the whole file through the service with an encoder that answers with
// AC3 frames of the bitrate the service asked for.
async function convert(source, trackNumber = 2) {
  const origin = http.createServer((req, res) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range);
    const end = Math.min(Number(to), source.length - 1);
    res.writeHead(206, { "Content-Range": `bytes ${from}-${end}/${source.length}` });
    res.end(source.subarray(Number(from), end + 1));
  });
  const service = http.createServer((req, res) => {
    if (!transcode.handle(req, res)) res.writeHead(404).end();
  });
  const [originUrl, serviceUrl] = [await listen(origin), await listen(service)];
  try {
    const session = await transcode.createSession({ url: `${originUrl}/a.mkv`, trackNumber });
    const base = serviceUrl + session.path;
    const media = fetch(`${base}/media.mkv`)
      .then((r) => r.arrayBuffer())
      .then(
        (b) => b.byteLength,
        () => 0
      );
    const control = () => fetch(`${base}/control?time=0`).then((r) => r.json());
    let state = await control();
    while (!state.g) state = await control();
    const frame = Buffer.alloc(session.bitrate * 4);
    frame[0] = 11;
    frame[1] = 119;
    let sent = 0;
    // Frames that differ: only identical ones, digital silence, may be left out.
    const batch = () =>
      Buffer.concat(
        Array.from({ length: 8 }, () => {
          frame.writeUInt32BE(++sent, 4);
          return Buffer.from(frame);
        })
      );
    // After a failure the service leaves the encoder waiting: stop with it.
    const encoder = new AbortController();
    const watch = setInterval(async () => {
      if ((await control()).error) encoder.abort();
    }, 50);
    try {
      for (;;) {
        const input = await fetch(`${base}/input?g=${state.g}`, { signal: encoder.signal });
        if (input.status !== 200) break;
        await input.arrayBuffer();
        for (let i = 0; i < 4; i++)
          await fetch(`${base}/output?g=${state.g}`, {
            method: "POST",
            body: batch(),
            signal: encoder.signal
          });
      }
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    } finally {
      clearInterval(watch);
    }
    state = await control();
    const { bitrate, listedIndex, listedCount } = session;
    return { bitrate, listedIndex, listedCount, error: state.error, served: await media };
  } finally {
    transcode.stop();
    origin.close();
    service.close();
    service.closeAllConnections();
    origin.closeAllConnections();
  }
}

test("a DTS-HD track keeps converting when its blocks shrink in a quiet passage", async () => {
  const source = file(dtsClusters([3500, 3500, 2200, 2100, 3500]));
  const result = await convert(source);
  assert.equal(result.error, null);
  assert.equal(result.served, source.length);
  assert.equal(result.bitrate, 448, "the frame fits the 1509 kb/s core alone");
});

test("a laced DTS track converts when the last block of a Cluster is short (#2673)", async () => {
  // 768 kb/s: ten blocks of nine frames, then one of four. At 640 kb/s a block of
  // nine holds just its own 96 ms of AC3 and the short one 32 of its 42.7 ms.
  const frame = dtsFrame(1024, 1024);
  const sizes = [...Array(10).fill(9), 4];
  const ms = (frames) => (frames * 512) / 48;
  const perCluster = 94;
  const clusters = Array.from({ length: 12 }, (_, i) => {
    const start = Math.round(ms(i * perCluster));
    let done = i * perCluster;
    return sizes.map((n) => {
      const block = lacedBlock(2, Math.round(ms(done)) - start, Array(n).fill(frame));
      done += n;
      return block;
    });
  });
  const source = file(clusters, ["A_DTS"], ms(perCluster));
  const result = await convert(source);
  assert.equal(result.error, null);
  assert.equal(result.served, source.length);
  assert.equal(result.bitrate, 512);
});

test("the service tells where the TV lists the converted track (#2673)", async () => {
  // Audio tracks 2 to 6; the TV leaves out the three DTS ones that stay as they are.
  const blocks = Array.from({ length: CLUSTER_FRAMES }, (_, j) =>
    simpleBlock(4, Math.round((j * 512) / 48), dtsFrame(CORE_BYTES))
  );
  const source = file([blocks, blocks], ["A_DTS", "A_DTS", "A_DTS", "A_DTS", "A_AC3"]);
  const result = await convert(source, 4);
  assert.equal(result.error, null);
  assert.equal(result.listedIndex, 0);
  assert.equal(result.listedCount, 2);
});

test("a TrueHD track converts between the blocks of a DTS track", async () => {
  // 12 TrueHD units (10 ms), then a DTS block: no TrueHD piece holds an AC3 frame.
  const cluster = [];
  const count = (1024 * 48) / 40;
  for (let i = 0; i < count; i++) {
    const unit = Buffer.alloc(150);
    unit.writeUInt16BE(75, 0);
    if (i % 128 === 0) unit.writeUInt32BE(0xf8726fba, 4);
    const time = Math.floor((i * 40) / 48);
    cluster.push(simpleBlock(2, time, unit));
    if (i % 12 === 11) cluster.push(simpleBlock(3, time, dtsFrame(CORE_BYTES)));
  }
  const source = file([cluster, cluster, cluster], ["A_TRUEHD", "A_DTS"]);
  const result = await convert(source);
  assert.equal(result.error, null);
  assert.equal(result.served, source.length);
});

test("a seek back before the opening position is converted, not held or silenced", async () => {
  const source = file(dtsClusters(Array(24).fill(2012)));
  const origin = http.createServer((req, res) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range);
    const end = Math.min(Number(to), source.length - 1);
    res.writeHead(206, { "Content-Range": `bytes ${from}-${end}/${source.length}` });
    res.end(source.subarray(Number(from), end + 1));
  });
  const service = http.createServer((req, res) => {
    if (!transcode.handle(req, res)) res.writeHead(404).end();
  });
  const [originUrl, serviceUrl] = [await listen(origin), await listen(service)];
  const over = new AbortController();
  try {
    const session = await transcode.createSession({
      url: `${originUrl}/a.mkv`,
      trackNumber: 2,
      startSeconds: 15
    });
    const base = serviceUrl + session.path;
    const marked = Buffer.alloc(session.bitrate * 4, 0x5a);
    marked[0] = 11;
    marked[1] = 119;
    // An encoder that follows the generations, like the worker does.
    const encoder = (async () => {
      let sent = 0;
      while (!over.signal.aborted) {
        const { g } = await fetch(`${base}/control?time=0`).then((r) => r.json());
        const input = g && (await fetch(`${base}/input?g=${g}`, { signal: over.signal }));
        if (!input || input.status !== 200) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          continue;
        }
        await input.arrayBuffer();
        for (let i = 0; i < 4; i++) {
          const frames = Array.from({ length: 8 }, () => {
            marked.writeUInt32BE(++sent, 4);
            return Buffer.from(marked);
          });
          await fetch(`${base}/output?g=${g}`, {
            method: "POST",
            body: Buffer.concat(frames),
            signal: over.signal
          });
        }
      }
    })().catch(() => {});
    const read = async (from) => {
      const reader = new AbortController();
      const started = Date.now();
      const response = await fetch(`${base}/media.mkv`, {
        headers: { Range: `bytes=${from}-` },
        signal: reader.signal
      });
      const stream = response.body.getReader();
      const parts = [];
      for (let size = 0; size < 100000;) {
        const { value, done } = await stream.read();
        if (done) break;
        parts.push(Buffer.from(value));
        size += value.length;
      }
      const ms = Date.now() - started;
      reader.abort();
      return { ms, converted: Buffer.concat(parts).includes(Buffer.alloc(64, 0x5a)) };
    };
    const cluster = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
    const starts = [];
    for (let at = source.indexOf(cluster); at >= 0; at = source.indexOf(cluster, at + 4))
      starts.push(at);
    assert.equal((await read(starts[1])).converted, false, "the opening read gets silence");
    assert.equal((await read(starts[14])).converted, true, "the position is converted");
    const back = await read(starts[4]);
    assert.equal(back.converted, true, "a seek back is converted");
    assert.ok(back.ms < 1000, `a seek back waited ${back.ms} ms`);
    over.abort();
    await encoder;
  } finally {
    over.abort();
    transcode.stop();
    origin.close();
    service.close();
    service.closeAllConnections();
    origin.closeAllConnections();
  }
});

test("what a heavy file prepared at the opening position waits for the player", async () => {
  // 6 MB per second of video: a few of these fill the 24 MB of the conversion.
  const heavy = simpleBlock(1, 0, Buffer.alloc(6 * 1024 * 1024));
  const source = file(dtsClusters(Array(10).fill(2012)).map((blocks) => [...blocks, heavy]));
  const origin = http.createServer((req, res) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range);
    const end = Math.min(Number(to), source.length - 1);
    res.writeHead(206, { "Content-Range": `bytes ${from}-${end}/${source.length}` });
    res.end(source.subarray(Number(from), end + 1));
  });
  const service = http.createServer((req, res) => {
    if (!transcode.handle(req, res)) res.writeHead(404).end();
  });
  const [originUrl, serviceUrl] = [await listen(origin), await listen(service)];
  const over = new AbortController();
  try {
    const session = await transcode.createSession({
      url: `${originUrl}/a.mkv`,
      trackNumber: 2,
      startSeconds: 3.5
    });
    const base = serviceUrl + session.path;
    const control = () => fetch(`${base}/control`).then((r) => r.json());
    const frame = Buffer.alloc(session.bitrate * 4);
    frame[0] = 11;
    frame[1] = 119;
    const { g } = await control();
    let sent = 0;
    const encoder = (async () => {
      for (;;) {
        const input = await fetch(`${base}/input?g=${g}`, { signal: over.signal });
        if (input.status !== 200) return;
        await input.arrayBuffer();
        for (let i = 0; i < 4; i++) {
          const frames = Array.from({ length: 8 }, () => {
            frame.writeUInt32BE(++sent, 4);
            return Buffer.from(frame);
          });
          const body = Buffer.concat(frames);
          await fetch(`${base}/output?g=${g}`, { method: "POST", body, signal: over.signal });
        }
      }
    })().catch(() => {});
    for (let i = 0; i < 100 && (await control()).processed < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    // The encoder goes on reading ahead while the player is still opening the file.
    await new Promise((resolve) => setTimeout(resolve, 500));

    const cluster = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
    let position = -1;
    for (let i = 0; i <= 3; i++) position = source.indexOf(cluster, position + 1);
    const response = await fetch(`${base}/media.mkv`, {
      headers: { Range: `bytes=${position}-` },
      signal: over.signal
    });
    const stream = response.body.getReader();
    for (let size = 0; size < 20 * 1024 * 1024;) {
      const { value, done } = await stream.read();
      assert.equal(done, false);
      size += value.length;
    }
    assert.equal((await control()).g, g, "the conversion does not start again");
    over.abort();
    await encoder;
  } finally {
    over.abort();
    transcode.stop();
    origin.close();
    service.close();
    service.closeAllConnections();
    origin.closeAllConnections();
  }
});

test("a seek drops what the opening was still downloading", async () => {
  const source = file(dtsClusters(Array(24).fill(2012)));
  const cluster = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
  const cues = source.lastIndexOf(Buffer.from([0x1c, 0x53, 0xbb, 0x6b]));
  let position = -1;
  for (let i = 0; i <= 14; i++) position = source.indexOf(cluster, position + 1);
  const downloads = [];
  let seeking = false;
  const origin = http.createServer((req, res) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range);
    const end = Math.min(Number(to), source.length - 1);
    res.writeHead(206, { "Content-Range": `bytes ${from}-${end}/${source.length}` });
    if (seeking || Number(from) <= position || Number(from) >= cues)
      return res.end(source.subarray(Number(from), end + 1));
    // A block of the read-ahead, on a slow connection.
    const download = { closed: false };
    downloads.push(download);
    res.on("close", () => (download.closed = true));
    res.write(source.subarray(Number(from), Number(from) + 1000));
  });
  const service = http.createServer((req, res) => {
    if (!transcode.handle(req, res)) res.writeHead(404).end();
  });
  const [originUrl, serviceUrl] = [await listen(origin), await listen(service)];
  const seek = new AbortController();
  try {
    const url = `${originUrl}/a.mkv`;
    transcode.open(url, 15);
    const session = await transcode.createSession({ url, trackNumber: 2, startSeconds: 15 });
    for (let i = 0; i < 100 && !downloads.length; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    const early = downloads.slice();
    assert.ok(early.length, "the opening reads ahead");
    assert.ok(early.every((download) => !download.closed));
    seeking = true;
    fetch(`${serviceUrl}${session.path}/media.mkv`, {
      headers: { Range: `bytes=${source.lastIndexOf(cluster)}-` },
      signal: seek.signal
    }).catch(() => {});
    for (let i = 0; i < 100 && !early.every((download) => download.closed); i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(early.every((download) => download.closed));
  } finally {
    seek.abort();
    transcode.stop();
    origin.close();
    service.close();
    service.closeAllConnections();
    origin.closeAllConnections();
  }
});

test("DTS-HD conversion finds the core beyond an unreadable first lace", async () => {
  const clusters = dtsClusters([3500, 3500, 3500]);
  clusters[0].splice(0, 2, lacedBlock(2, 0, [Buffer.alloc(3500), dtsFrame(3500)]));
  const source = file(clusters);
  const result = await convert(source);
  assert.equal(result.error, null);
  assert.equal(result.served, source.length);
});
