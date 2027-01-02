const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { Readable } = require("node:stream");
const { createTransport } = require("../services/vidaa/transport.cjs");

function mediaResponse(url, headers, body, { status = 200, type = "video/mp2t" } = {}) {
  const response = Readable.from([Buffer.from(body)]);
  response.statusCode = status;
  response.headers = { "content-type": type };
  return { response, url, headers };
}

async function startRelay(t, open) {
  const transport = createTransport(open);
  const server = http.createServer((req, res) => {
    transport.relay(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    transport.close();
    server.closeAllConnections();
    server.close();
  });
  return { transport, base: "http://127.0.0.1:" + server.address().port };
}

function resetOnce(open) {
  let calls = 0;
  return {
    calls: () => calls,
    reset: () => (calls = 0),
    open: async (url, options) => {
      calls++;
      if (calls === 1) {
        const error = Error("reset");
        error.code = "ECONNRESET";
        throw error;
      }
      return open(url, options);
    }
  };
}

test("VIDAA retries a pre-header reset once on HLS playlists and children, keeping Range", async (t) => {
  const seen = [];
  const opener = resetOnce(async (url, options) => {
    seen.push(options);
    if (/\/(live|variant)\.m3u8$/.test(url.pathname)) {
      const list = url.pathname.endsWith("live.m3u8")
        ? '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\npart.ts\n'
        : "#EXTM3U\n#EXTINF:4,\npart.ts\n";
      return mediaResponse(url, options.headers, list, {
        type: "application/vnd.apple.mpegurl"
      });
    }
    const response = mediaResponse(url, options.headers, "range", { status: 206 });
    response.response.headers["content-range"] = "bytes 0-4/5";
    return response;
  });
  const { transport, base } = await startRelay(t, opener.open);
  const source = base + transport.media("https://control.example/live.m3u8", {});
  const playlist = await (await fetch(source)).text();
  assert.equal(opener.calls(), 2);
  const lines = playlist.split("\n");
  assert.match(lines[1], /URI="\/_vidaa\/media\//);
  assert.match(lines[3], /^\/_vidaa\/media\//);

  for (const line of [lines[1].match(/URI="([^"]+)"/)[1], lines[3]]) {
    opener.reset();
    const response = await fetch(base + line, { headers: { Range: "bytes=0-4" } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 0-4/5");
    assert.equal(await response.text(), "range");
    assert.equal(opener.calls(), 2);
    assert.equal(seen.at(-1).headers.range, "bytes=0-4");
    assert.equal(seen.at(-1).idleMs, 6000);
  }

  opener.reset();
  const again = await (await fetch(source)).text();
  assert.equal(again, playlist);
  assert.equal(opener.calls(), 2);
});

test("VIDAA retries an HLS header timeout once, then stops", async (t) => {
  let calls = 0;
  let failures = 1;
  const { transport, base } = await startRelay(t, async (url, options) => {
    calls++;
    if (failures > 0) {
      failures--;
      const error = Error("timeout");
      error.code = "ETIMEDOUT";
      throw error;
    }
    return mediaResponse(url, options.headers, "#EXTM3U\npart.ts\n", {
      type: "application/vnd.apple.mpegurl"
    });
  });
  const source = base + transport.media("https://control.example/live.m3u8", {});
  assert.equal((await fetch(source)).status, 200);
  assert.equal(calls, 2);

  calls = 0;
  failures = 10;
  assert.equal((await fetch(source)).status, 502);
  assert.equal(calls, 2);
});

test("VIDAA leaves non-HLS, non-GET and LL-HLS blocking requests alone", async (t) => {
  let calls = 0;
  const { transport, base } = await startRelay(t, async () => {
    calls++;
    const error = Error("reset");
    error.code = "ECONNRESET";
    throw error;
  });

  const video = base + transport.media("https://control.example/video.mp4", {});
  assert.equal((await fetch(video)).status, 502);
  assert.equal(calls, 1);

  const playlist = base + transport.media("https://control.example/live.m3u8", {});
  assert.equal((await fetch(playlist, { method: "HEAD" })).status, 502);
  assert.equal(calls, 2);

  const blocking = base + transport.media("https://control.example/live.m3u8?_HLS_msn=7", {});
  assert.equal((await fetch(blocking)).status, 502);
  assert.equal(calls, 3);
});
