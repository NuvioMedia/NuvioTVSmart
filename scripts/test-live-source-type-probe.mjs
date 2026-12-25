import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
const { probeLiveSourceType, HLS_MIME_TYPE } =
  await import("../js/core/player/liveSourceTypeProbe.js");
const { getLiveTraceLines } = await import("../js/core/diagnostics/livePlaybackTrace.js");
const { Platform } = await import("../js/platform/index.js");
const { PlayerController } = await import("../js/core/player/playerController.js");

test("the first bytes of a live address tell a playlist from a stream", async () => {
  let closed = 0;
  const server = createServer((request, response) => {
    if (request.url === "/redirect") return response.writeHead(302, { Location: "/hls" }).end();
    if (request.url === "/hls") {
      return response
        .writeHead(200, { "Content-Type": "text/plain" })
        .end("#EXTM3U\n#EXTINF:10,\na");
    }
    if (request.url === "/busy") return response.writeHead(403).end("#EXTM3U no");
    response.on("close", () => (closed += 1));
    response.writeHead(200, { "Content-Type": "video/mp2t" });
    response.write(Buffer.alloc(188, 0x47));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const last = () => getLiveTraceLines().at(-1);
  try {
    assert.equal(await probeLiveSourceType(`${base}/redirect`), HLS_MIME_TYPE);
    assert.match(last(), /check: HLS http=200 .*first=234558544d3355.. redirected=true/);
    assert.equal(await probeLiveSourceType(`${base}/endless`), null);
    assert.match(last(), /check: MPEG-TS http=200 type=video\/mp2t first=47/);
    assert.equal(await probeLiveSourceType(`${base}/busy`), null);
    assert.match(last(), /http=403/);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(closed, 1, "an endless stream is closed after the check");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("only a live address without a format hint is checked on Tizen", async () => {
  Platform.isTizen = () => true;
  Platform.isWebOS = () => false;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return new Response("#EXTM3U\n", { status: 200 });
  };
  const resolve = (url, type) => PlayerController.resolveRemoteMediaSourceType(url, null, {}, type);
  assert.equal(await resolve("https://live.example/tv/123", "tv"), HLS_MIME_TYPE);
  assert.equal(requests, 1);
  await resolve("https://live.example/tv/123.m3u8", "tv");
  await resolve("https://live.example/tv/123.ts", "tv");
  await resolve("https://live.example/film/123", "movie");
  assert.equal(requests, 1);
});
