import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildTizenPlaybackProxyUrl } from "../js/platform/tizen/tizenPlaybackProxy.js";
import { buildWebOsPlaybackProxyUrl } from "../js/platform/webos/webosPlaybackProxy.js";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const services = path.join(root, "services");
const playbackBuffer = require("../services/webos/src/playbackBuffer.js");
const { matroska } = require("../services/webos/src/bitmapSubtitles.js");
const patchUrlEncoding = require("../services/tizen/runtime/playback-url-encoding-patch.cjs");

const NAMES = {
  ascii: "movie.mkv",
  chinese: "流浪地球.mkv",
  japanese: "が千と.mkv".normalize("NFD"),
  korean: "기생충.mkv",
  cyrillic: "Сталкер.mkv",
  accented: "Città (2024).mkv",
  emoji: "🎬.mkv",
  percent: "100%.mkv",
  slash: "a/b.mkv",
  hash: "a#b?c.mkv"
};
const SIGNATURE = "?sig=a%2Bb%2F&e=1";

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

// Raw sockets: the bytes on the wire are what the source server sees, and a
// Location header can carry raw UTF-8 like some file hosts send.
async function startOrigin(t) {
  const paths = [];
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (data) => {
      const target = data.toString("latin1").split(" ")[1];
      paths.push(target);
      const head = target.startsWith("/redirect")
        ? `HTTP/1.1 302 Found\r\nLocation: /f/${NAMES.chinese}${SIGNATURE}\r\nContent-Length: 0\r\n`
        : "HTTP/1.1 206 Partial Content\r\nContent-Type: video/x-matroska\r\n" +
          "Content-Range: bytes 0-3/4\r\nContent-Length: 4\r\n";
      socket.end(`${head}Connection: close\r\n\r\n${target.startsWith("/redirect") ? "" : "data"}`);
    });
  });
  const port = await listen(server);
  t.after(() => server.close());
  return { paths, base: `http://127.0.0.1:${port}` };
}

function get(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { agent: false, headers: { Range: "bytes=0-" } }, (response) => {
      response.resume();
      response.on("end", () => resolve(response));
    });
    request.setTimeout(8000, () => request.destroy(new Error(`no answer from ${url}`)));
    request.on("error", reject);
  });
}

const boot = {
  tizen: `const fs=require("fs"),path=require("path"),Module=require("module");
    const dir=${JSON.stringify(path.join(services, "tizen/runtime"))};
    const patch=require(path.join(dir,"tizen-media-runtime-patch.cjs"));patch.ensureRuntimeAppDirectory();
    const filename=path.join(dir,"media-http.cjs"),mod=new Module(filename);
    mod.filename=filename;mod.paths=Module._nodeModulePaths(dir);
    mod._compile(patch.buildTizenMediaRuntimeSource(fs.readFileSync(filename,"utf8"),filename),filename);`,
  webos: `require(${JSON.stringify(path.join(services, "webos/src/serverHost.js"))})
    .bootLocalRuntime(${JSON.stringify(path.join(services, "webos/runtime/media-http.cjs"))});`
};

async function startRuntime(t, platform) {
  const home = mkdtempSync(path.join(os.tmpdir(), "nuvio-url-encoding-"));
  const child = spawn(process.execPath, ["-e", boot[platform]], {
    stdio: ["ignore", "pipe", "ignore"],
    env: {
      ...process.env,
      HOME: home,
      APP_PATH: home,
      NO_CORS: "1",
      NO_HTTPS_SERVER: "1",
      HLS_V2_DISABLED: "1",
      CASTING_DISABLED: "1",
      LOCAL_ADDON_DISABLED: "1"
    }
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGKILL");
      await exited;
    }
    rmSync(home, { recursive: true, force: true });
  });
  // The runtime takes the next port when another service holds the first one.
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`${platform} runtime did not start`)), 30000);
    // It exits when other services hold every port it tries.
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(`${platform} runtime exited before it started`));
    });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const started = /EngineFS server started at (http:\/\/[^\s]+)/.exec(output);
      if (started) {
        clearTimeout(timer);
        resolve(started[1]);
      }
    });
  });
}

for (const [platform, buildUrl] of [
  ["tizen", buildTizenPlaybackProxyUrl],
  ["webos", buildWebOsPlaybackProxyUrl]
]) {
  test(`the ${platform} proxy requests the source path exactly as encoded`, async (t) => {
    const origin = await startOrigin(t);
    const proxy = await startRuntime(t, platform);
    const headers = { Referer: "https://site.example/x?c=1&d=2" };

    for (const [label, name] of Object.entries(NAMES)) {
      const target = `/f/${encodeURIComponent(name)}${SIGNATURE}`;
      origin.paths.length = 0;
      const response = await get(buildUrl(proxy, origin.base + target, headers));
      assert.equal(response.statusCode, 206, label);
      assert.deepEqual(origin.paths, [target], label);
    }

    origin.paths.length = 0;
    await get(buildUrl(proxy, `${origin.base}/redirect`, headers));
    assert.equal(origin.paths[1], `/f/${encodeURIComponent(NAMES.chinese)}${SIGNATURE}`);
  });
}

test("the subtitle and audio range reader follows a raw UTF-8 redirect", async (t) => {
  const origin = await startOrigin(t);
  await matroska.requestRange(`${origin.base}/redirect`, 0, 3, 4, 0);
  assert.equal(origin.paths[1], `/f/${encodeURIComponent(NAMES.chinese)}${SIGNATURE}`);
});

test("the RAM buffer follows a raw UTF-8 redirect", async (t) => {
  const origin = await startOrigin(t);
  const server = http.createServer((request, response) => playbackBuffer.handle(request, response));
  const port = await listen(server);
  t.after(() => {
    playbackBuffer._test.stopAll();
    server.close();
  });
  const session = playbackBuffer._test.createSessionForTest({
    url: `${origin.base}/redirect`,
    allowLoopback: true,
    capacityBytes: 1024 * 1024
  });
  await get(`http://127.0.0.1:${port}${session.path}`);
  assert.equal(origin.paths[1], `/f/${encodeURIComponent(NAMES.chinese)}${SIGNATURE}`);
});

test("the proxy patch is applied once and rejects an unknown layout", () => {
  const source =
    'dest.pathname=req.params.pathname||"";var newLocation=result.headers.get("location");';
  const patched = patchUrlEncoding(source);
  assert.equal(patchUrlEncoding(patched), patched);
  assert.throws(() => patchUrlEncoding("var other=1;"), /Unsupported media proxy URL layout/);
});
