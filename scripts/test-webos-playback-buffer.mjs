import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playbackBuffer = require("../services/webos/src/playbackBuffer.js");
const { resolveBufferMb, parseMeminfoMb, parseRangeHeader, inspectHead } = playbackBuffer._test;

let localServer = null;
let localBase = "";

test.before(async () => {
  localServer = http.createServer((req, res) => {
    if (!playbackBuffer.handle(req, res)) {
      res.writeHead(404, { "Content-Length": "0" });
      res.end();
    }
  });
  await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
  localBase = `http://127.0.0.1:${localServer.address().port}`;
});

test.after(async () => {
  playbackBuffer._test.stopAll();
  await new Promise((resolve) => localServer.close(resolve));
});

const PATTERN = Buffer.from(Array.from({ length: 251 }, (_, index) => index));
const TOTAL = 8 * 1024 * 1024;
const CAPACITY = 4 * 1024 * 1024;

function content(start, length) {
  const offset = start % PATTERN.length;
  const repeated = Buffer.concat([
    PATTERN.subarray(offset),
    ...Array(Math.ceil((offset + length) / PATTERN.length)).fill(PATTERN)
  ]);
  return repeated.subarray(0, length);
}

function parseRequestRange(header, total) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(String(header || ""));
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  if (!Number.isFinite(start) || start < 0 || end < start || start >= total) return null;
  return { start, end };
}

async function startOrigin(handler) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    url(pathname) {
      return `http://127.0.0.1:${port}${pathname}`;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

function serveMedia(req, res, start, end, extraHeaders = {}) {
  const body = content(start, end - start + 1);
  res.writeHead(206, {
    "Content-Type": "video/x-matroska",
    "Content-Range": `bytes ${start}-${end}/${TOTAL}`,
    "Content-Length": String(body.length),
    "Accept-Ranges": "bytes",
    ...extraHeaders
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  for (let offset = 0; offset < body.length; offset += 64 * 1024) {
    res.write(body.subarray(offset, offset + 64 * 1024));
  }
  res.end();
}

function localRequest(url, { range = null, method = "GET" } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const headers = {};
    if (range) headers.Range = range;
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function waitFor(predicate, timeoutMs = 3000) {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error("Timed out waiting for playback buffer");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("buffer size policy matches the webOS RAM guard", () => {
  assert.equal(parseMeminfoMb("MemTotal: 1024 MB\nMemAvailable: 524288 kB\n"), 512);
  assert.equal(parseMeminfoMb("MemFree: 200000 kB\nBuffers: 100000 kB\nCached: 200000 kB\n"), 488);
  assert.equal(parseMeminfoMb("MemTotal: 1024 kB\n"), -1);

  assert.equal(resolveBufferMb(256, 359), 128);
  assert.equal(resolveBufferMb(256, 360), 256);
  assert.equal(resolveBufferMb(128, 231), 64);
  assert.equal(resolveBufferMb(128, 232), 128);
  assert.equal(resolveBufferMb(64, 167), 0);
  assert.equal(resolveBufferMb(64, 168), 64);
  // Auto keeps more memory free.
  assert.equal(resolveBufferMb(256, 409, true), 128);
  assert.equal(resolveBufferMb(256, 410, true), 256);
  assert.equal(resolveBufferMb(256, 217, true), 0);
  assert.equal(resolveBufferMb(256, 218, true), 64);
  assert.equal(resolveBufferMb(256, -1), 0);
  assert.equal(resolveBufferMb(0, 4096), 0);
  assert.equal(resolveBufferMb(123, 4096), 0);
});

test("range and media inspection helpers reject malformed requests", () => {
  assert.deepEqual(parseRangeHeader(null, 1000), { requested: false, start: 0, end: 999 });
  assert.deepEqual(parseRangeHeader("bytes=10-20", 1000), {
    requested: true,
    start: 10,
    end: 20
  });
  assert.deepEqual(parseRangeHeader("bytes=10-", 1000), {
    requested: true,
    start: 10,
    end: 999
  });
  assert.deepEqual(parseRangeHeader("bytes=-71", 1000), {
    requested: true,
    start: 929,
    end: 999
  });
  assert.equal(parseRangeHeader("bytes=1000-", 1000), null);
  assert.equal(parseRangeHeader("bytes=2-1", 1000), null);
  assert.equal(parseRangeHeader("bytes=0-1,3-4", 1000), null);
  assert.equal(parseRangeHeader("bytes=9223372036854775808-", 1000), null);

  assert.equal(inspectHead(Buffer.from("#EXTM3U\n")).playlist, true);
  assert.equal(inspectHead(Buffer.from("  <?xml version='1.0'?>")).playlist, true);
  assert.equal(
    inspectHead(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("#EXTM3U\n")]))
      .playlist,
    true
  );
  assert.equal(inspectHead(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])).contentType, "video/x-matroska");
  assert.equal(
    inspectHead(Buffer.from("\x00\x00\x00\x18ftypisom0000", "latin1")).contentType,
    "video/mp4"
  );
});

test("playback buffer prefetches into its RAM cap and serves exact ranges", async () => {
  const requests = [];
  const origin = await startOrigin((req, res) => {
    requests.push({ url: req.url, range: req.headers.range, headers: req.headers });
    const path = req.url.split("?")[0];
    if (path === "/movie.mkv") {
      const range = parseRequestRange(req.headers.range, TOTAL);
      if (!range) {
        res.writeHead(416, { "Content-Range": `bytes */${TOTAL}`, "Content-Length": "0" });
        res.end();
        return;
      }
      serveMedia(req, res, range.start, range.end);
      return;
    }
    res.writeHead(404, { "Content-Length": "0" });
    res.end();
  });
  const session = playbackBuffer._test.createSessionForTest({
    url: origin.url("/movie.mkv"),
    bufferMb: 64,
    capacityBytes: CAPACITY,
    allowLoopback: true
  });
  try {
    const state = playbackBuffer._test.getSession(session.id);
    await waitFor(() => state.hi >= CAPACITY);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(state.hi, CAPACITY, "prefetch must stop at the configured cap");
    assert.equal(state.lo, 0);
    assert.deepEqual(playbackBuffer.status(session.id), {
      bufferedBytes: CAPACITY,
      capacityBytes: CAPACITY,
      aheadBytes: CAPACITY,
      totalBytes: TOTAL,
      complete: false
    });

    const url = `${localBase}${session.path}`;
    const first = await localRequest(url, { range: "bytes=0-1023" });
    assert.equal(first.status, 206);
    const read = playbackBuffer.status(session.id);
    assert.equal(read.bufferedBytes - read.aheadBytes, 1024, "bytes already read are not ahead");
    assert.equal(first.headers["content-type"], "video/x-matroska");
    assert.equal(first.headers["accept-ranges"], "bytes");
    assert.equal(first.headers["content-range"], `bytes 0-1023/${TOTAL}`);
    assert.deepEqual(first.body, content(0, 1024));

    const seekStart = 7 * 1024 * 1024 + 17;
    const seek = await localRequest(url, { range: `bytes=${seekStart}-${seekStart + 123}` });
    assert.equal(seek.status, 206);
    assert.deepEqual(seek.body, content(seekStart, 124));

    const suffix = await localRequest(url, { range: "bytes=-71" });
    assert.equal(suffix.status, 206);
    assert.deepEqual(suffix.body, content(TOTAL - 71, 71));

    const head = await localRequest(url, { method: "HEAD", range: "bytes=0-1" });
    assert.equal(head.status, 206);
    assert.equal(head.headers["content-length"], "2");
    assert.equal(head.body.length, 0);

    for (const range of [
      `bytes=${TOTAL}-`,
      "bytes=2-1",
      "bytes=0-1,3-4",
      "bytes=9223372036854775808-"
    ]) {
      const invalid = await localRequest(url, { range });
      assert.equal(invalid.status, 416, range);
      assert.equal(invalid.headers["content-range"], `bytes */${TOTAL}`);
    }
  } finally {
    playbackBuffer.stop(session.id);
    await origin.close();
  }
  assert.equal(playbackBuffer._test.getSession(session.id), null);
  assert.equal(playbackBuffer.status(session.id), null);
});

test("playback buffer follows redirects, forwards headers and detects extensionless media", async () => {
  const seenHeaders = [];
  const mkvMagic = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
  const mp4Magic = Buffer.from("\x00\x00\x00\x18ftypisom0000", "latin1");
  const origin = await startOrigin((req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/redirect") {
      res.writeHead(307, { Location: "/auth/opaque", "Content-Length": "0" });
      res.end();
      return;
    }
    if (path === "/auth/opaque" || path === "/opaque-mp4") {
      seenHeaders.push({ path, headers: req.headers });
      if (
        path === "/auth/opaque" &&
        (req.headers.authorization !== "Bearer fixture" ||
          req.headers["user-agent"] !== "FixturePlayer")
      ) {
        res.writeHead(401, { "Content-Length": "0" });
        res.end();
        return;
      }
      const range = parseRequestRange(req.headers.range, TOTAL);
      const body = Buffer.from(content(range.start, range.end - range.start + 1));
      if (path === "/auth/opaque") body.set(mkvMagic, 0);
      else body.set(mp4Magic, 0);
      res.writeHead(206, {
        "Content-Type": "application/octet-stream",
        "Content-Range": `bytes ${range.start}-${range.end}/${TOTAL}`,
        "Content-Length": String(body.length)
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { "Content-Length": "0" });
    res.end();
  });
  try {
    const session = playbackBuffer._test.createSessionForTest({
      url: origin.url("/redirect"),
      headers: {
        Authorization: "Bearer fixture",
        "User-Agent": "FixturePlayer",
        Referer: "https://fixture.invalid/"
      },
      capacityBytes: CAPACITY,
      allowLoopback: true
    });
    const url = `${localBase}${session.path}`;
    const mkv = await localRequest(url, { range: "bytes=0-1023" });
    assert.equal(mkv.status, 206);
    assert.equal(mkv.headers["content-type"], "video/x-matroska");
    const expectedMkv = Buffer.from(content(0, 1024));
    expectedMkv.set(mkvMagic, 0);
    assert.deepEqual(mkv.body, expectedMkv);
    assert.ok(seenHeaders.some((entry) => entry.path === "/auth/opaque"));

    playbackBuffer.stop(session.id);
    const mp4Session = playbackBuffer._test.createSessionForTest({
      url: origin.url("/opaque-mp4"),
      sourceType: "video/mp4",
      bufferMb: 64,
      capacityBytes: CAPACITY,
      allowLoopback: true
    });
    const mp4 = await localRequest(`${localBase}${mp4Session.path}`, {
      range: "bytes=0-63"
    });
    assert.equal(mp4.status, 206);
    assert.equal(mp4.headers["content-type"], "video/mp4");
    const expectedMp4 = Buffer.from(content(0, 64));
    expectedMp4.set(mp4Magic, 0);
    assert.deepEqual(mp4.body, expectedMp4);
    playbackBuffer.stop(mp4Session.id);
  } finally {
    playbackBuffer.stop();
    await origin.close();
  }
});

test("playback buffer resumes capped and interrupted upstream ranges", async () => {
  let brokenRequests = 0;
  const origin = await startOrigin((req, res) => {
    const path = req.url.split("?")[0];
    const range = parseRequestRange(req.headers.range, TOTAL);
    if (path === "/capped") {
      const end = Math.min(range.end, range.start + 256 * 1024 - 1);
      serveMedia(req, res, range.start, end);
      return;
    }
    if (path === "/broken-once") {
      brokenRequests += 1;
      if (brokenRequests === 1) {
        const body = content(range.start, 128 * 1024);
        res.writeHead(206, {
          "Content-Type": "video/x-matroska",
          "Content-Range": `bytes ${range.start}-${range.end}/${TOTAL}`,
          "Content-Length": String(range.end - range.start + 1)
        });
        res.write(body);
        setTimeout(() => res.destroy(), 10);
        return;
      }
      serveMedia(req, res, range.start, range.end);
      return;
    }
    res.writeHead(404, { "Content-Length": "0" });
    res.end();
  });
  try {
    for (const path of ["/capped", "/broken-once"]) {
      const session = playbackBuffer._test.createSessionForTest({
        url: origin.url(path),
        bufferMb: 64,
        capacityBytes: CAPACITY,
        allowLoopback: true
      });
      try {
        const response = await localRequest(`${localBase}${session.path}`, {
          range: "bytes=0-1048575"
        });
        assert.equal(response.status, 206, path);
        assert.deepEqual(response.body, content(0, 1024 * 1024), path);
      } finally {
        playbackBuffer.stop(session.id);
      }
    }
  } finally {
    playbackBuffer.stop();
    await origin.close();
  }
});

test("playback buffer rejects playlists and redirects back to the native source", async () => {
  const origin = await startOrigin((req, res) => {
    if (req.url === "/playlist") {
      const body = Buffer.from("#EXTM3U\n#EXT-X-ENDLIST\n");
      res.writeHead(206, {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Content-Range": `bytes 0-${body.length - 1}/${body.length}`,
        "Content-Length": String(body.length)
      });
      res.end(body);
      return;
    }
    if (req.url === "/playlist-body") {
      const body = Buffer.from("#EXTM3U\n#EXT-X-ENDLIST\n");
      res.writeHead(206, {
        "Content-Type": "application/octet-stream",
        "Content-Range": `bytes 0-${body.length - 1}/${body.length}`,
        "Content-Length": String(body.length)
      });
      res.end(body);
      return;
    }
    res.writeHead(404, { "Content-Length": "0" });
    res.end();
  });
  try {
    for (const path of ["/playlist", "/playlist-body"]) {
      const session = playbackBuffer._test.createSessionForTest({
        url: origin.url(path),
        fallbackUrl: origin.url("/movie.mkv"),
        bufferMb: 64,
        capacityBytes: CAPACITY,
        allowLoopback: true
      });
      try {
        const response = await localRequest(`${localBase}${session.path}`, {
          range: "bytes=0-63"
        });
        assert.equal(response.status, 302, path);
        assert.equal(response.headers.location, origin.url("/movie.mkv"));
      } finally {
        playbackBuffer.stop(session.id);
      }
    }
  } finally {
    playbackBuffer.stop();
    await origin.close();
  }
});

test("playback buffer falls back when startup stalls and stop cancels active requests", async () => {
  let closedOriginRequests = 0;
  const origin = await startOrigin((req, res) => {
    req.on("close", () => {
      closedOriginRequests += 1;
    });
    if (req.url === "/stall") {
      const timer = setTimeout(() => {
        res.writeHead(504, { "Content-Length": "0" });
        res.end();
      }, 2000);
      res.on("close", () => clearTimeout(timer));
      return;
    }
    res.writeHead(404, { "Content-Length": "0" });
    res.end();
  });
  try {
    const stalled = playbackBuffer._test.createSessionForTest({
      url: origin.url("/stall"),
      fallbackUrl: origin.url("/direct.mkv"),
      bufferMb: 64,
      capacityBytes: CAPACITY,
      metaWaitMs: 120,
      allowLoopback: true
    });
    const begun = Date.now();
    const fallback = await localRequest(`${localBase}${stalled.path}`, {
      range: "bytes=0-63"
    });
    assert.equal(fallback.status, 302);
    assert.equal(fallback.headers.location, origin.url("/direct.mkv"));
    assert.ok(Date.now() - begun < 1000);
    assert.equal(playbackBuffer._test.getSession(stalled.id).fallback, true);
    assert.equal(playbackBuffer.status(stalled.id), null);

    const live = playbackBuffer._test.createSessionForTest({
      url: origin.url("/stall"),
      bufferMb: 64,
      capacityBytes: CAPACITY,
      metaWaitMs: 1000,
      allowLoopback: true
    });
    const pending = localRequest(`${localBase}${live.path}`, {
      range: "bytes=0-63"
    }).catch((error) => ({ error }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(playbackBuffer.stop(live.id), true);
    await pending;
    assert.equal(playbackBuffer._test.getSession(live.id), null);
    await waitFor(() => closedOriginRequests > 0);
  } finally {
    playbackBuffer.stop();
    await origin.close();
  }
});

test("playback buffer waits for a link that takes seconds to resolve", async () => {
  const origin = await startOrigin((req, res) => {
    if (req.url === "/resolve") {
      setTimeout(() => {
        res.writeHead(302, { Location: "/movie.mkv", "Content-Length": "0" });
        res.end();
      }, 3500);
      return;
    }
    const range = parseRequestRange(req.headers.range, TOTAL);
    serveMedia(req, res, range.start, range.end);
  });
  try {
    const session = playbackBuffer._test.createSessionForTest({
      url: origin.url("/resolve"),
      bufferMb: 64,
      capacityBytes: CAPACITY,
      allowLoopback: true
    });
    const response = await localRequest(`${localBase}${session.path}`, { range: "bytes=0-63" });
    assert.equal(response.status, 206);
    assert.equal(playbackBuffer._test.getSession(session.id).fallback, false);
  } finally {
    playbackBuffer.stop();
    await origin.close();
  }
});

test("playback buffer streams the whole file and serves distant probes without preempting playback", async () => {
  const origin = await startOrigin((req, res) => {
    const range = parseRequestRange(req.headers.range, TOTAL);
    if (!range) {
      res.writeHead(416, { "Content-Range": `bytes */${TOTAL}`, "Content-Length": "0" });
      res.end();
      return;
    }
    serveMedia(req, res, range.start, range.end);
  });
  try {
    const session = playbackBuffer._test.createSessionForTest({
      url: origin.url("/movie.mkv"),
      bufferMb: 64,
      capacityBytes: CAPACITY,
      allowLoopback: true
    });
    const url = `${localBase}${session.path}`;
    const state = playbackBuffer._test.getSession(session.id);
    await waitFor(() => state.hi >= CAPACITY);

    const main = await new Promise((resolve, reject) => {
      const parsed = new URL(url);
      const req = http.request(
        {
          hostname: parsed.hostname,
          port: parsed.port,
          path: parsed.pathname,
          headers: { Range: "bytes=0-" }
        },
        (res) => resolve({ req, res })
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(main.res.statusCode, 206);
    const consumed = [];
    await new Promise((resolve) => {
      let consumedBytes = 0;
      const onInitialData = (chunk) => {
        consumed.push(chunk);
        consumedBytes += chunk.length;
        if (consumedBytes >= 1024) {
          main.res.removeListener("data", onInitialData);
          main.res.pause();
          resolve();
        }
      };
      main.res.on("data", onInitialData);
    });
    const probeStart = 7 * 1024 * 1024;
    const probe = await localRequest(url, {
      range: `bytes=${probeStart}-${probeStart + 127}`
    });
    assert.equal(probe.status, 206);
    assert.deepEqual(probe.body, content(probeStart, 128));
    assert.ok(state.primaryStream && !state.primaryStream.closed, "main stream stays attached");

    const rest = await new Promise((resolve, reject) => {
      main.res.on("data", (chunk) => {
        consumed.push(chunk);
      });
      main.res.on("end", () => resolve(Buffer.concat(consumed)));
      main.res.on("error", reject);
      main.res.resume();
    });
    assert.equal(rest.length, TOTAL);
    assert.deepEqual(rest, content(0, TOTAL));
    playbackBuffer.stop(session.id);
  } finally {
    playbackBuffer.stop();
    await origin.close();
  }
});

test("a source slower than the video is forwarded in gathered pieces", async () => {
  const pieces = 100;
  const pieceBytes = 4 * 1024;
  const origin = await startOrigin((req, res) => {
    res.writeHead(206, {
      "Content-Type": "video/x-matroska",
      "Content-Range": `bytes 0-${TOTAL - 1}/${TOTAL}`,
      "Content-Length": String(TOTAL)
    });
    let sent = 0;
    const timer = setInterval(() => {
      if (sent === pieces) return clearInterval(timer);
      res.write(content(sent * pieceBytes, pieceBytes));
      sent += 1;
    }, 2);
    res.on("close", () => clearInterval(timer));
  });
  let writes = 0;
  const counting = http.createServer((req, res) => {
    const write = res.write;
    res.write = function (...args) {
      writes += 1;
      return write.apply(this, args);
    };
    playbackBuffer.handle(req, res);
  });
  await new Promise((resolve) => counting.listen(0, "127.0.0.1", resolve));
  try {
    const session = playbackBuffer._test.createSessionForTest({
      url: origin.url("/slow.mkv"),
      allowLoopback: true,
      capacityBytes: CAPACITY
    });
    const received = await new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      const req = http.get(
        `http://127.0.0.1:${counting.address().port}${session.path}`,
        { headers: { Range: "bytes=0-" } },
        (res) => {
          res.on("data", (chunk) => {
            chunks.push(chunk);
            size += chunk.length;
            if (size < pieces * pieceBytes) return;
            req.destroy();
            resolve(Buffer.concat(chunks));
          });
        }
      );
      req.on("error", reject);
    });
    assert.deepEqual(received, content(0, pieces * pieceBytes));
    assert.ok(writes < pieces / 2, `${writes} writes for ${pieces} pieces`);
  } finally {
    playbackBuffer._test.stopAll();
    counting.closeAllConnections();
    await new Promise((resolve) => counting.close(resolve));
    await origin.close();
  }
});

test("a probe just past a full buffer does not wait for the paused main stream", async () => {
  // Large enough that the system socket buffers cannot swallow the whole file.
  const total = 4 * TOTAL;
  const origin = await startOrigin((req, res) => {
    const { start, end } = parseRequestRange(req.headers.range, total);
    serveMedia(req, res, start, end, { "Content-Range": `bytes ${start}-${end}/${total}` });
  });
  let main = null;
  try {
    const session = playbackBuffer._test.createSessionForTest({
      url: origin.url("/movie.mkv"),
      bufferMb: 64,
      capacityBytes: CAPACITY,
      allowLoopback: true
    });
    const url = `${localBase}${session.path}`;
    const state = playbackBuffer._test.getSession(session.id);
    await waitFor(() => state.hi >= CAPACITY);
    // The player opens the main stream and stops reading it: the buffer stays full.
    main = await new Promise((resolve, reject) => {
      http.get(url, { headers: { Range: "bytes=0-" } }, resolve).on("error", reject);
    });
    let last = -1;
    await waitFor(() => {
      const settled = state.hi === last;
      last = state.hi;
      return settled;
    });
    assert.ok(state.hi + 256 <= total, "the main stream is not fully buffered");
    const start = state.hi + 128;
    const probe = await Promise.race([
      localRequest(url, { range: `bytes=${start}-${start + 127}` }),
      new Promise((resolve) => setTimeout(resolve, 3000, { status: "stuck" }))
    ]);
    assert.equal(probe.status, 206);
    assert.deepEqual(probe.body, content(start, 128));
    assert.ok(state.primaryStream && !state.primaryStream.closed, "main stream stays attached");
  } finally {
    main?.destroy();
    playbackBuffer.stop();
    await origin.close();
  }
});

// Origin that limits every connection, as the CDN in #2291 does.
async function startThrottledOrigin({ refuse = () => 0, truncate = () => false } = {}) {
  const stats = { active: 0, peak: 0 };
  const origin = await startOrigin((req, res) => {
    const range = parseRequestRange(req.headers.range, TOTAL);
    const status = refuse(range, stats);
    if (status) {
      res.writeHead(status, { "Content-Length": "0" });
      res.end();
      return;
    }
    const cut = truncate(range, stats);
    stats.active += 1;
    stats.peak = Math.max(stats.peak, stats.active);
    const body = content(range.start, range.end - range.start + 1);
    res.writeHead(206, {
      "Content-Type": "video/x-matroska",
      "Content-Range": `bytes ${range.start}-${range.end}/${TOTAL}`,
      "Content-Length": String(body.length)
    });
    let offset = 0;
    const timer = setInterval(() => {
      if (cut && offset >= 128 * 1024) {
        res.destroy();
        return;
      }
      res.write(body.subarray(offset, offset + 64 * 1024));
      offset += 64 * 1024;
      if (offset >= body.length) {
        clearInterval(timer);
        res.end();
      }
    }, 5);
    let closed = false;
    const done = () => {
      clearInterval(timer);
      if (!closed) stats.active -= 1;
      closed = true;
    };
    res.on("finish", done);
    res.on("close", done);
  });
  return { origin, stats };
}

async function playThrough(origin, connections, range = "bytes=0-") {
  const session = playbackBuffer._test.createSessionForTest({
    url: origin.url("/movie.mkv"),
    bufferMb: 64,
    connections,
    capacityBytes: CAPACITY,
    allowLoopback: true
  });
  const startedAt = Date.now();
  const response = await localRequest(`${localBase}${session.path}`, { range });
  return {
    response,
    elapsedMs: Date.now() - startedAt,
    state: playbackBuffer._test.getSession(session.id)
  };
}

test("parallel connections raise throughput and keep the bytes in order", async () => {
  const { origin, stats } = await startThrottledOrigin();
  try {
    const single = await playThrough(origin, 1);
    assert.equal(stats.peak, 1);
    assert.deepEqual(single.response.body, content(0, TOTAL));
    const parallel = await playThrough(origin, 4);
    assert.equal(stats.peak, 4);
    assert.deepEqual(parallel.response.body, content(0, TOTAL));
    assert.ok(
      parallel.elapsedMs < single.elapsedMs * 0.6,
      `parallel ${parallel.elapsedMs} ms, single ${single.elapsedMs} ms`
    );
    const seekStart = 5 * 1024 * 1024 + 123;
    const seek = await playThrough(origin, 3, `bytes=${seekStart}-`);
    assert.deepEqual(seek.response.body, content(seekStart, TOTAL - seekStart));
  } finally {
    playbackBuffer._test.stopAll();
    await origin.close();
  }
});

test("a host that refuses extra connections continues with one", async () => {
  const { origin } = await startThrottledOrigin({
    refuse: (range, stats) => (stats.active >= 1 ? 429 : 0)
  });
  try {
    const { response, state } = await playThrough(origin, 4);
    assert.deepEqual(response.body, content(0, TOTAL));
    assert.equal(state.connections, 1);
  } finally {
    playbackBuffer._test.stopAll();
    await origin.close();
  }
});

test("a dropped parallel connection resumes from its last byte", async () => {
  let dropped = false;
  const { origin } = await startThrottledOrigin({
    truncate: (range) => {
      if (dropped || range.start === 0) return false;
      dropped = true;
      return true;
    }
  });
  try {
    const { response, state } = await playThrough(origin, 4);
    assert.equal(dropped, true);
    assert.deepEqual(response.body, content(0, TOTAL));
    assert.equal(state.connections, 4);
  } finally {
    playbackBuffer._test.stopAll();
    await origin.close();
  }
});

test("a host that ignores the end of the range is read over one connection", async () => {
  const origin = await startOrigin((req, res) => {
    const range = parseRequestRange(req.headers.range, TOTAL);
    serveMedia(req, res, range.start, TOTAL - 1);
  });
  try {
    const { response, state } = await playThrough(origin, 4);
    assert.deepEqual(response.body, content(0, TOTAL));
    assert.equal(state.connections, 1);
  } finally {
    playbackBuffer._test.stopAll();
    await origin.close();
  }
});

test("a buffer the page gave up on is stopped, or never created if it was still pending", async () => {
  const fs = require("node:fs");
  const readFileSync = fs.readFileSync;
  // The service reads the free memory from here, which only exists on the TV.
  fs.readFileSync = (path, ...args) =>
    path === "/proc/meminfo" ? "MemAvailable: 1048576 kB\n" : readFileSync(path, ...args);
  const create = (requestId) =>
    playbackBuffer.createSession({ url: "http://192.0.2.1/movie.mkv", bufferMb: 64, requestId });
  try {
    const running = create("first");
    assert.ok(playbackBuffer._test.getSession(running.id));
    assert.equal(playbackBuffer.stop("", "first"), true);
    assert.equal(playbackBuffer._test.getSession(running.id), null);

    assert.equal(playbackBuffer.stop("", "second"), false);
    assert.equal(create("second").reason, "abandoned");
    assert.ok(create("third").id);
  } finally {
    fs.readFileSync = readFileSync;
    playbackBuffer._test.stopAll();
  }
});

test("the RAM of the previous buffer is free before the next one is sized", async () => {
  const fs = require("node:fs");
  const readFileSync = fs.readFileSync;
  const external = [];
  fs.readFileSync = (path, ...args) => {
    if (path !== "/proc/meminfo") return readFileSync(path, ...args);
    external.push(process.memoryUsage().external);
    return "MemAvailable: 1048576 kB\n";
  };
  try {
    playbackBuffer.createSession({ url: "http://192.0.2.1/one.mkv", bufferMb: 256 });
    playbackBuffer.createSession({ url: "http://192.0.2.1/two.mkv", bufferMb: 256 });
    assert.ok(external[1] - external[0] < 64 * 1024 * 1024, `still held: ${external}`);
  } finally {
    fs.readFileSync = readFileSync;
    playbackBuffer._test.stopAll();
  }
});

test("webOS playback buffer setting and companion request are normalized", async () => {
  const storage = new Map();
  const originalLocalStorage = globalThis.localStorage;
  const originalWebOs = globalThis.webOS;
  globalThis.localStorage = {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      storage.set(key, String(value));
    },
    removeItem(key) {
      storage.delete(key);
    }
  };
  const { DeviceLocalPlayerPreferences, normalizeWebOsPlaybackBufferMb } =
    await import("../js/data/local/deviceLocalPlayerPreferences.js");
  const { Platform } = await import("../js/platform/index.js");
  const { WebOsPlaybackBuffer } = await import("../js/platform/webos/webosPlaybackBuffer.js");
  const originalIsWebOS = Platform.isWebOS;
  const originalMajor = Platform.getWebOsMajorVersion;
  const calls = [];
  let createResponse = null;
  let statusResponse = null;
  try {
    assert.equal(normalizeWebOsPlaybackBufferMb("64"), 64);
    assert.equal(normalizeWebOsPlaybackBufferMb(128), 128);
    assert.equal(normalizeWebOsPlaybackBufferMb("256"), 256);
    assert.equal(normalizeWebOsPlaybackBufferMb(512), 0);
    assert.equal(normalizeWebOsPlaybackBufferMb("auto"), 0);
    assert.equal(DeviceLocalPlayerPreferences.getWebOsPlaybackBufferMb(), 0);
    assert.equal(DeviceLocalPlayerPreferences.setWebOsPlaybackBufferMb(256), 256);
    assert.equal(DeviceLocalPlayerPreferences.getWebOsPlaybackBufferMb(), 256);
    assert.equal(DeviceLocalPlayerPreferences.setWebOsPlaybackBufferMb(999), 0);

    Platform.isWebOS = () => true;
    Platform.getWebOsMajorVersion = () => 5;
    globalThis.webOS = {
      service: {
        request(serviceUrl, request) {
          calls.push({ serviceUrl, method: request.method, parameters: request.parameters });
          if (request.method === "playbackBufferCreate") {
            if (createResponse) request.onSuccess(createResponse);
            else request.onFailure({ returnValue: false, errorText: "Luna request timed out" });
          } else if (request.method === "playbackBufferStatus") {
            request.onSuccess(statusResponse);
          } else if (request.method === "playbackBufferStop") {
            request.onSuccess({ returnValue: true, stopped: true });
          }
          return { cancel() {} };
        }
      }
    };

    assert.equal(WebOsPlaybackBuffer.isSupported(), true);
    assert.equal(WebOsPlaybackBuffer.canBufferSource("https://cdn.example/movie.mkv"), true);
    assert.equal(WebOsPlaybackBuffer.canBufferSource("http://127.0.0.1:2710/proxy/x"), false);
    assert.equal(WebOsPlaybackBuffer.canBufferSource("https://cdn.example/live.m3u8"), false);
    assert.equal(WebOsPlaybackBuffer.canBufferSource("https://cdn.example/live.mpd"), false);

    const notRequired = await WebOsPlaybackBuffer.resolve("https://cdn.example/live.m3u8");
    assert.equal(notRequired.status, "not-required");
    assert.equal(calls.length, 0);

    assert.equal(WebOsPlaybackBuffer.getConnections(), 1);
    DeviceLocalPlayerPreferences.setWebOsParallelConnectionsEnabled(true);
    assert.equal(WebOsPlaybackBuffer.getConnections(), 2);
    assert.equal(WebOsPlaybackBuffer.getRequestedMb(), 256);
    createResponse = { returnValue: true, enabled: false, reason: "memory", requestedMb: 256 };
    const autoWithoutRam = await WebOsPlaybackBuffer.resolve("https://cdn.example/movie.mkv");
    assert.equal(autoWithoutRam.status, "disabled");
    assert.equal(calls[0].parameters.bufferMb, 256);
    assert.equal(calls[0].parameters.auto, true);
    calls.length = 0;
    DeviceLocalPlayerPreferences.setWebOsParallelConnectionCount(4);

    DeviceLocalPlayerPreferences.setWebOsPlaybackBufferMb(128);
    createResponse = {
      returnValue: true,
      enabled: true,
      id: "a".repeat(32),
      path: "/playback-buffer/" + "a".repeat(32) + "/media.mkv",
      url: "http://127.0.0.1:2710/playback-buffer/" + "a".repeat(32) + "/media.mkv",
      bufferMb: 128,
      requestedMb: 128
    };
    const resolved = await WebOsPlaybackBuffer.resolve(
      "https://cdn.example/movie.mkv",
      { Referer: "https://referrer.example/", "X-Good": "value", Bad: "line\nbreak" },
      {
        fallbackUrl: "http://127.0.0.1:2710/proxy/fallback",
        sourceType: "video/x-matroska"
      }
    );
    assert.equal(resolved.status, "success");
    assert.equal(resolved.sessionId, "a".repeat(32));
    assert.equal(resolved.bufferMb, 128);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "playbackBufferCreate");
    assert.equal(calls[0].parameters.url, "https://cdn.example/movie.mkv");
    assert.equal(calls[0].parameters.bufferMb, 128);
    assert.equal(calls[0].parameters.auto, false);
    assert.equal(calls[0].parameters.connections, 4);
    assert.equal(calls[0].parameters.fallbackUrl, "http://127.0.0.1:2710/proxy/fallback");
    assert.deepEqual(calls[0].parameters.headers, {
      Referer: "https://referrer.example/",
      "X-Good": "value"
    });
    assert.equal("User-Agent" in calls[0].parameters.headers, false);

    createResponse = null;
    const unavailable = await WebOsPlaybackBuffer.resolve("https://cdn.example/movie.mkv", {}, {});
    assert.equal(unavailable.status, "unavailable");
    const [failedCreate, abandonedStop] = calls.slice(-2);
    assert.equal(abandonedStop.method, "playbackBufferStop");
    assert.ok(failedCreate.parameters.requestId);
    assert.equal(abandonedStop.parameters.requestId, failedCreate.parameters.requestId);

    createResponse = { returnValue: true, enabled: false, reason: "memory", requestedMb: 128 };
    const disabled = await WebOsPlaybackBuffer.resolve("https://cdn.example/movie.mkv", {}, {});
    assert.equal(disabled.status, "disabled");

    assert.equal(await WebOsPlaybackBuffer.status(""), null);
    statusResponse = {
      returnValue: true,
      active: true,
      bufferedBytes: 5,
      capacityBytes: 10,
      aheadBytes: 4,
      totalBytes: 90
    };
    assert.deepEqual(await WebOsPlaybackBuffer.status("a".repeat(32)), {
      usedBytes: 5,
      targetBytes: 10,
      aheadBytes: 4,
      totalBytes: 90,
      complete: false
    });
    statusResponse = { returnValue: true, active: false };
    assert.equal(await WebOsPlaybackBuffer.status("a".repeat(32)), null);

    WebOsPlaybackBuffer.stop("a".repeat(32));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls[calls.length - 1].method, "playbackBufferStop");
    assert.equal(calls[calls.length - 1].parameters.id, "a".repeat(32));
  } finally {
    Platform.isWebOS = originalIsWebOS;
    Platform.getWebOsMajorVersion = originalMajor;
    globalThis.localStorage = originalLocalStorage;
    globalThis.webOS = originalWebOs;
  }
});

test("a conversion reads the buffered bytes directly, in order and across a seek", async () => {
  const seen = [];
  const origin = await startOrigin((req, res) => {
    const range = parseRequestRange(req.headers.range, TOTAL) || { start: 0, end: TOTAL - 1 };
    seen.push(range.start);
    serveMedia(req, res, range.start, range.end);
  });
  const session = playbackBuffer._test.createSessionForTest({
    url: origin.url("/movie.mkv"),
    capacityBytes: CAPACITY,
    allowLoopback: true
  });
  const url = `${localBase}${session.path}`;
  const state = playbackBuffer._test.getSession(session.id);
  const size = 512 * 1024;
  const read = (start, context) =>
    playbackBuffer.readRange(url, start, start + size - 1, context, true);
  try {
    assert.equal(playbackBuffer.readRange(origin.url("/movie.mkv"), 0, 9, null, true), null);
    await waitFor(() => state.hi > 0);
    // Twice the capacity: the blocks read must make room for the next ones.
    for (let start = 0; start < TOTAL; start += 4 * size) {
      const blocks = [0, 1, 2, 3].map((index) => read(start + index * size));
      assert.ok(blocks.every(Boolean), "blocks in a row are all served by the buffer");
      const results = await Promise.all(blocks);
      results.forEach((result, index) => {
        assert.ok(result.buffer.equals(content(start + index * size, size)));
        assert.equal(result.totalSize, TOTAL);
      });
    }
    assert.equal(seen.length, new Set(seen).size, "nothing is downloaded twice");

    // The seek index is read apart: the buffered video stays.
    playbackBuffer.stop(session.id);
    const other = playbackBuffer._test.createSessionForTest({
      url: origin.url("/movie.mkv"),
      capacityBytes: 1024 * 1024,
      allowLoopback: true
    });
    const otherState = playbackBuffer._test.getSession(other.id);
    await localRequest(`${localBase}${other.path}`, { range: "bytes=0-1023" });
    const index = await localRequest(`${localBase}${other.path}`, {
      range: `bytes=${TOTAL - 100}-${TOTAL - 1}`
    });
    assert.deepEqual(index.body, content(TOTAL - 100, 100));
    assert.equal(otherState.lo, 0);
    playbackBuffer.stop(other.id);
  } finally {
    playbackBuffer.stop(session.id);
    await origin.close();
  }
});

test("a conversion moves the buffer only with reads that follow the video", async () => {
  const origin = await startOrigin((req, res) => {
    const range = parseRequestRange(req.headers.range, TOTAL) || { start: 0, end: TOTAL - 1 };
    serveMedia(req, res, range.start, range.end);
  });
  const session = playbackBuffer._test.createSessionForTest({
    url: origin.url("/movie.mkv"),
    capacityBytes: CAPACITY,
    allowLoopback: true
  });
  const url = `${localBase}${session.path}`;
  const state = playbackBuffer._test.getSession(session.id);
  const size = 512 * 1024;
  const read = (start, context) =>
    playbackBuffer.readRange(url, start, start + size - 1, context, true);
  try {
    await waitFor(() => state.hi > 0);
    await read(TOTAL / 2);
    // Back to a part that is gone: only a read that follows the video moves the buffer.
    assert.equal(playbackBuffer.readRange(url, 0, 9, null, false), null);
    // A header it looks up there over HTTP leaves the buffer where it is.
    const kept = state.lo;
    await localRequest(url, { range: "bytes=0-1023" });
    await localRequest(url, { range: "bytes=0-1023" });
    assert.equal(state.lo, kept);
    assert.ok((await read(0)).buffer.equals(content(0, size)));
    assert.equal(state.streams.size, 0);

    const context = { cancelled: false };
    const late = read(state.hi, context);
    context.cancelled = true;
    if (late) await late.catch((error) => assert.equal(error.code, "REQUEST_SUPERSEDED"));

    const stopped = read(TOTAL - size);
    playbackBuffer.stop(session.id);
    await assert.rejects(stopped, { code: "RANGE_ABORTED" });
    assert.equal(read(0), null);
  } finally {
    playbackBuffer.stop(session.id);
    await origin.close();
  }
});

test("parallel connections keep filling the buffer while nobody reads it", async () => {
  const origin = await startOrigin((req, res) => {
    const range = parseRequestRange(req.headers.range, TOTAL) || { start: 0, end: TOTAL - 1 };
    serveMedia(req, res, range.start, range.end);
  });
  const session = playbackBuffer._test.createSessionForTest({
    url: origin.url("/movie.mkv"),
    capacityBytes: CAPACITY,
    connections: 4,
    allowLoopback: true
  });
  try {
    const state = playbackBuffer._test.getSession(session.id);
    await waitFor(() => state.hi > CAPACITY - state.partBytes);
  } finally {
    playbackBuffer.stop(session.id);
    await origin.close();
  }
});
