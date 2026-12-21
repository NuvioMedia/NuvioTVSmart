import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const bitmapSubtitles = require("../services/webos/src/bitmapSubtitles.js");

test("bitmapSubtitles classifies transient HTTP errors as RANGE_HTTP_ERROR instead of RANGE_UNAVAILABLE", async () => {
  const server = http.createServer((req, res) => {
    const match = String(req.url || "").match(/^\/status\/(\d+)/);
    const statusCode = match ? Number(match[1]) : 500;
    if (statusCode === 200) {
      res.writeHead(200, { "Content-Type": "video/x-matroska" });
      res.end(Buffer.alloc(32));
      return;
    }
    res.writeHead(statusCode);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;

    for (const statusCode of [408, 429, 500, 502, 503, 504]) {
      await assert.rejects(
        () =>
          bitmapSubtitles.prepareBitmapSubtitleSource({
            url: `http://127.0.0.1:${port}/status/${statusCode}`
          }),
        (err) =>
          err &&
          err.code === "RANGE_HTTP_ERROR" &&
          err.details &&
          err.details.statusCode === statusCode,
        `HTTP ${statusCode} must be classified as RANGE_HTTP_ERROR`
      );
    }

    for (const statusCode of [405, 416, 501]) {
      await assert.rejects(
        () =>
          bitmapSubtitles.prepareBitmapSubtitleSource({
            url: `http://127.0.0.1:${port}/status/${statusCode}`
          }),
        (err) =>
          err &&
          err.code === "RANGE_UNAVAILABLE" &&
          err.details &&
          err.details.statusCode === statusCode,
        `HTTP ${statusCode} must remain RANGE_UNAVAILABLE`
      );
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("bitmapSubtitles classifies HTTP 200 on non-zero Range as RANGE_UNAVAILABLE and HTTP 429/503 as RANGE_HTTP_ERROR", async () => {
  // Minimal EBML + Segment with SeekHead pointing outside the initial probe so
  // loadMetadata issues a second requestRange with start > 0.
  function encodeVintSize(value) {
    if (value < 0x7f) return Buffer.from([0x80 | value]);
    return Buffer.from([0x40 | ((value >> 8) & 0x3f), value & 0xff]);
  }
  function makeElem(idBytes, payload) {
    return Buffer.concat([Buffer.from(idBytes), encodeVintSize(payload.length), payload]);
  }
  function makeUint(value) {
    const bytes = [];
    let v = value;
    do {
      bytes.unshift(v & 0xff);
      v = Math.floor(v / 256);
    } while (v > 0);
    return Buffer.from(bytes);
  }

  const ebmlHeader = makeElem([0x1a, 0x45, 0xdf, 0xa3], Buffer.alloc(0));
  const seekId = makeElem([0x53, 0xab], Buffer.from([0x1c, 0x53, 0xbb, 0x6b])); // Cues ID
  const seekPos = makeElem([0x53, 0xac], makeUint(3 * 1024 * 1024)); // beyond 2 MiB probe
  const seekEntry = makeElem([0x4d, 0xbb], Buffer.concat([seekId, seekPos]));
  const seekHead = makeElem([0x11, 0x4d, 0x9b, 0x74], seekEntry);
  const trackNum = makeElem([0xd7], Buffer.from([1]));
  const trackType = makeElem([0x83], Buffer.from([0x11])); // subtitle
  const codecId = makeElem([0x86], Buffer.from("S_TEXT/UTF8", "utf8"));
  const trackEntry = makeElem([0xae], Buffer.concat([trackNum, trackType, codecId]));
  const tracks = makeElem([0x16, 0x54, 0xae, 0x6b], trackEntry);
  const segBody = Buffer.concat([seekHead, tracks]);
  const segmentHeader = Buffer.concat([
    Buffer.from([0x18, 0x53, 0x80, 0x67]),
    Buffer.from([0x01, 0x00, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00]) // 4 MiB segment
  ]);
  const initialProbe = Buffer.concat([ebmlHeader, segmentHeader, segBody]);
  const totalSize = 4 * 1024 * 1024 + 1024;

  let nonZeroStatus = 200;
  const server = http.createServer((req, res) => {
    const range = String(req.headers.range || "");
    const m = range.match(/bytes=(\d+)-(\d+)/);
    const start = m ? Number(m[1]) : 0;
    if (start === 0) {
      res.writeHead(206, {
        "Content-Range": `bytes 0-${initialProbe.length - 1}/${totalSize}`,
        "Content-Length": String(initialProbe.length)
      });
      res.end(initialProbe);
      return;
    }
    if (nonZeroStatus === 200) {
      res.writeHead(200, { "Content-Length": "16" });
      res.end(Buffer.alloc(16));
      return;
    }
    res.writeHead(nonZeroStatus);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;

    nonZeroStatus = 200;
    await assert.rejects(
      () =>
        bitmapSubtitles.prepareBitmapSubtitleSource({
          url: `http://127.0.0.1:${port}/video-200.mkv`
        }),
      (err) => err && err.code === "RANGE_UNAVAILABLE" && err.details?.statusCode === 200
    );

    nonZeroStatus = 429;
    await assert.rejects(
      () =>
        bitmapSubtitles.prepareBitmapSubtitleSource({
          url: `http://127.0.0.1:${port}/video-429.mkv`
        }),
      (err) => err && err.code === "RANGE_HTTP_ERROR" && err.details?.statusCode === 429
    );

    nonZeroStatus = 503;
    await assert.rejects(
      () =>
        bitmapSubtitles.prepareBitmapSubtitleSource({
          url: `http://127.0.0.1:${port}/video-503.mkv`
        }),
      (err) => err && err.code === "RANGE_HTTP_ERROR" && err.details?.statusCode === 503
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
