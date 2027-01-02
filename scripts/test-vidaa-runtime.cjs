const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { Readable } = require("node:stream");
const { createService } = require("../services/vidaa/service.cjs");
const { createCompanion } = require("../services/vidaa/companion.cjs");
const { allowedAddress, publicUrl, createTransport } = require("../services/vidaa/transport.cjs");
async function launch(t, open) {
  const companion = createCompanion({ open });
  const server = createService(path.join(__dirname, "../services/vidaa/fixtures/probe"), {
    companion
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const html = await (await fetch(origin)).text();
  const token = /__NUVIO_VIDAA_SESSION__="([0-9a-f]{64})"/.exec(html)[1];
  function rpc(method, parameters = {}, headers = {}) {
    return fetch(origin + "/_vidaa/rpc", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json", "X-Nuvio-Session": token, ...headers },
      body: JSON.stringify({ method, parameters })
    });
  }
  return { origin, rpc };
}
function response(url, headers, value, type = "text/plain", statusCode = 200) {
  const stream = Readable.from([Buffer.from(value)]);
  Object.assign(stream, { statusCode, headers: { "content-type": type } });
  return { response: stream, url, headers };
}
test("VIDAA requires the correct origin, host and session for every private operation", async (t) => {
  const { rpc, origin } = await launch(t);
  const staleSession = await rpc("health", {}, { "X-Nuvio-Session": "other" });
  assert.equal(staleSession.status, 403);
  assert.deepEqual(await staleSession.json(), {
    returnValue: false,
    errorCode: "VIDAA_SESSION_EXPIRED",
    errorText: "VIDAA session expired"
  });
  assert.equal((await rpc("health", {}, { origin: "https://other.invalid" })).status, 403);
  assert.equal((await rpc("health", {}, { "Content-Type": "text/plain" })).status, 403);
  const unknown = await rpc("unknown");
  assert.equal(unknown.status, 400);
  const unknownBody = await unknown.json();
  assert.equal(unknownBody.errorText, "Unknown method");
  assert.equal(unknownBody.errorCode, "VIDAA_REQUEST_FAILED");
  const health = await rpc("health");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("access-control-allow-origin"), null);
  assert.equal((await health.json()).protocolVersion, 1);
  assert.equal(
    (await (await rpc("tracks", { url: origin + "/nuvio.env.js" })).json()).returnValue,
    false
  );
  const diagnostics = await (await rpc("diagnostics")).json();
  assert.equal(diagnostics.lastError.method, "tracks");
  assert.equal(diagnostics.lastError.errorText, "Invalid media path");
  await new Promise((resolve, reject) =>
    require("node:http")
      .get(origin, { headers: { Host: "invalid.test" } }, (res) => {
        res.resume();
        assert.equal(res.statusCode, 403);
        resolve();
      })
      .on("error", reject)
  );
});
test("VIDAA media relay keeps upstream headers private and preserves Range", async (t) => {
  let seen;
  const { rpc } = await launch(t, async (url, { headers }) => {
    seen = headers;
    const r = response(url, headers, "345", "video/mp4", 206);
    r.response.headers["content-range"] = "bytes 3-5/100";
    return r;
  });
  const result = await (
    await rpc("media", {
      url: "https://media.example/video.mp4?private=value",
      headers: { Referer: "https://example.org", Host: "other.example" }
    })
  ).json();
  assert.doesNotMatch(result.url, /private|media.example|Referer/);
  const data = await fetch(result.url, {
    headers: { Range: "bytes=3-5", "User-Agent": "TVBrowser/1" }
  });
  assert.equal(data.status, 206);
  assert.equal(data.headers.get("content-range"), "bytes 3-5/100");
  assert.equal(await data.text(), "345");
  assert.equal(seen.referer, "https://example.org");
  assert.equal(seen.host, undefined);
  assert.equal(seen.range, "bytes=3-5");
  assert.equal(seen["user-agent"], "TVBrowser/1");
});
test("VIDAA HLS maps relative segments and drops only Authorization on another host, as Android does", async (t) => {
  const seen = [];
  const { rpc, origin } = await launch(t, async (url, { headers }) => {
    seen.push({ url: url.href, headers });
    return url.pathname.endsWith(".m3u8")
      ? response(
          url,
          headers,
          '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\npart.ts\nhttps://second.example/a.ts\n',
          "application/vnd.apple.mpegurl"
        )
      : response(url, headers, "abc", "video/mp2t");
  });
  const source = await (
    await rpc("media", {
      url: "https://first.example/live/x.m3u8",
      headers: { Authorization: "token", Referer: "https://site.example/", Cookie: "a=1" }
    })
  ).json();
  const lines = (await (await fetch(source.url)).text()).split("\n");
  assert.match(lines[1], /URI="\/_vidaa\/media\//);
  for (const part of lines.slice(2, 4)) await (await fetch(origin + part)).text();
  assert.equal(seen[1].url, "https://first.example/live/part.ts");
  assert.equal(seen[1].headers.authorization, "token");
  assert.equal(seen[2].headers.authorization, undefined);
  assert.equal(seen[2].headers.referer, "https://site.example/");
  assert.equal(seen[2].headers.cookie, "a=1");
  const again = (await (await fetch(source.url)).text()).split("\n");
  assert.deepEqual(again, lines);
});
test("VIDAA transport rejects private addresses and non-web URLs", () => {
  for (const ip of [
    "127.0.0.1",
    "::1",
    "10.0.0.2",
    "::ffff:192.168.10.1",
    "169.254.169.254",
    "fe80::1",
    "100.64.0.1"
  ])
    assert.equal(allowedAddress(ip), false);
  for (const url of [
    "file:///tmp/a",
    "http://localhost",
    "https://a:b@host.example",
    "http://name.local:9090"
  ])
    assert.throws(() => publicUrl(url));
  assert.equal(allowedAddress("1.1.1.1"), true);
  assert.equal(publicUrl("http://iptv.example:8080/live.m3u8").port, "8080");
  // Media can come from the home network, never from the TV's own services.
  assert.equal(allowedAddress("192.168.1.20", true), true);
  for (const ip of ["127.0.0.1", "::1", "169.254.169.254", "0.0.0.0", "::ffff:127.0.0.1"])
    assert.equal(allowedAddress(ip, true), false);
});
test("VIDAA plugin network enforces quotas, supports cancellation and binary responses", async () => {
  const transport = createTransport(async (url, { headers, signal }) => {
    if (url.pathname === "/wait")
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error("cancelled")))
      );
    return response(url, headers, "body");
  });
  const waiting = transport.pluginFetch(
    { url: "https://example.org/wait", requestId: "req" },
    new AbortController().signal
  );
  assert.equal(transport.cancel("req"), true);
  await assert.rejects(waiting, /cancelled/);
  const signal = new AbortController().signal;
  const cut = await transport.pluginFetch(
    { url: "https://example.org/", maxResponseBytes: 2 },
    signal
  );
  assert.deepEqual([cut.body, cut.truncated], ["bo", true]);
  const binary = await transport.pluginFetch(
    { url: "https://example.org/", responseEncoding: "base64" },
    signal
  );
  assert.equal(binary.bodyBase64, "Ym9keQ==");
  assert.equal(binary.body, undefined);
  assert.equal(transport.diagnostics().activeRequests, 0);
});
test("VIDAA serves disguised and compressed media safely and follows a moved DASH manifest", async (t) => {
  const seen = [];
  const { rpc } = await launch(t, async (url, { headers, lan }) => {
    seen.push(url.href);
    assert.equal(lan, true);
    if (url.pathname.endsWith(".m3u8")) {
      const r = response(url, headers, "", "text/html");
      const body = zlib.gzipSync("#EXTM3U\nseg.js\n");
      r.response = Object.assign(Readable.from([body]), {
        statusCode: 200,
        headers: { "content-type": "text/html", "content-encoding": "gzip" }
      });
      return r;
    }
    if (url.pathname.endsWith(".js")) return response(url, headers, "x", "text/javascript");
    if (url.pathname.endsWith(".mpd"))
      return response(
        new URL("https://cdn.example/vod/main.mpd"),
        headers,
        "<MPD/>",
        "application/dash+xml"
      );
    return response(url, headers, "s", "video/iso.segment");
  });
  const media = async (url) => (await (await rpc("media", { url })).json()).url;
  const playlist = await fetch(await media("https://a.example/x.m3u8"));
  assert.equal(playlist.headers.get("content-type"), "application/vnd.apple.mpegurl");
  const segment = (await playlist.text()).split("\n")[1];
  const disguised = await fetch(new URL(segment, playlist.url));
  assert.equal(disguised.headers.get("content-type"), "application/octet-stream");
  const manifest = await media("https://a.example/main.mpd");
  assert.equal((await fetch(manifest)).headers.get("content-type"), "application/dash+xml");
  await fetch(new URL("seg-1.m4s?t=2", manifest));
  assert.equal(seen.at(-1), "https://cdn.example/vod/seg-1.m4s?t=2");
});
test("VIDAA phone pages answer only the app's own origin", async (t) => {
  const { origin, rpc } = await launch(t);
  assert.equal((await (await rpc("health")).json()).port, Number(new URL(origin).port));
  const token = "a".repeat(64);
  const call = (payload, headers = { origin }) =>
    fetch(origin + "/phone-config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ token, ...payload })
    });
  assert.equal((await call({ action: "start", html: "<head></head>" }, {})).status, 403);
  assert.equal(
    (await call({ action: "start", html: "<head></head>" }, { origin: "https://other.invalid" }))
      .status,
    403
  );
  const session = await (await call({ action: "start", html: "<head></head>phone" })).json();
  const page = await fetch(`http://127.0.0.1:${session.port}/${token}/`);
  assert.match(await page.text(), /phone/);
  const pending = fetch(`http://127.0.0.1:${session.port}/${token}/api/state`);
  let requests = [];
  while (!requests.length) ({ requests } = await (await call({ action: "read" })).json());
  await call({ action: "respond", id: requests[0].id, status: 200, body: '{"ok":1}' });
  assert.deepEqual(await (await pending).json(), { ok: 1 });
  assert.equal((await (await call({ action: "stop" })).json()).returnValue, true);
});

test("VIDAA extracts embedded subtitles directly from the resolved media link", async (t) => {
  const http = require("node:http");
  const fixture = fs.readFileSync(path.join(__dirname, "../services/vidaa/fixtures/subtitles.mkv"));
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: { ...req.headers } });
    if (req.url === "/subtitles.mkv") {
      res.writeHead(302, { location: "/real/subtitles.mkv" });
      res.end();
      return;
    }
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
    if (!match) {
      res.writeHead(416);
      res.end();
      return;
    }
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fixture.length - 1) : fixture.length - 1;
    res.writeHead(206, {
      "content-type": "video/x-matroska",
      "content-length": end - start + 1,
      "content-range": `bytes ${start}-${end}/${fixture.length}`
    });
    res.end(fixture.subarray(start, end + 1));
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const { rpc } = await launch(t);
  const url = `http://127.0.0.1:${server.address().port}/subtitles.mkv`;
  const tracks = await (await rpc("tracks", { url })).json();
  assert.equal(tracks.returnValue, true);
  assert.deepEqual(
    tracks.tracks
      .filter((track) => track.type === "subtitle")
      .map((track) => [track.id, track.language, track.name]),
    [[3, "eng", "Tiny"]]
  );
  const window = await (
    await rpc("embeddedSubtitleTextWindow", {
      url,
      trackNumber: 3,
      startSeconds: 0,
      endSeconds: 30
    })
  ).json();
  assert.equal(window.returnValue, true);
  assert.match(window.body, /First tiny cue/);
  assert.match(window.body, /Second tiny cue/);
  assert.ok(seen.length >= 3);
  assert.ok(seen.every((entry) => entry.headers["user-agent"] === "NuvioTV/bitmap-subtitles"));
  assert.equal(seen.filter((entry) => entry.url === "/subtitles.mkv").length, 1);
  assert.ok(seen.some((entry) => entry.url === "/real/subtitles.mkv"));
  const timeline = await (await rpc("embeddedSubtitleTimeline", { url, trackNumber: 3 })).json();
  assert.equal(timeline.returnValue, true);
  assert.equal(timeline.cueCount, 2);
  assert.equal((await (await rpc("clearCache")).json()).cleared, true);
});
