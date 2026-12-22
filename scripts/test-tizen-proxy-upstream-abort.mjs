import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runtimeDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../services/tizen/runtime"
);
const runtimeScript = `
const fs = require("fs"), path = require("path"), Module = require("module");
const dir = ${JSON.stringify(runtimeDir)};
const patch = require(path.join(dir, "tizen-media-runtime-patch.cjs"));
patch.ensureRuntimeAppDirectory();
const filename = path.join(dir, "media-http.cjs");
const mod = new Module(filename);
mod.filename = filename;
mod.paths = Module._nodeModulePaths(dir);
mod._compile(patch.buildTizenMediaRuntimeSource(fs.readFileSync(filename, "utf8"), filename), filename);
`;

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

function get(target) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const request = http.get(target, { agent: false }, (response) => {
      response.on("data", (chunk) => (bytes += chunk.length));
      response.on("error", () => {});
      response.on("close", () =>
        resolve({ status: response.statusCode, bytes, complete: response.complete })
      );
    });
    request.setTimeout(5000, () => request.destroy(new Error("proxy left the connection open")));
    request.on("error", reject);
  });
}

test("the Tizen playback proxy closes the player connection when the source drops it", async (t) => {
  const upstream = http.createServer((request, response) => {
    response.writeHead(206, {
      "Content-Type": "video/x-matroska",
      "Content-Length": "200000",
      "Content-Range": "bytes 0-199999/200000"
    });
    if (request.url === "/complete.mkv") return response.end(Buffer.alloc(200000));
    response.write(Buffer.alloc(100000));
    setTimeout(() => response.destroy(), 200);
  });
  const upstreamPort = await listen(upstream);
  const reserved = http.createServer();
  const proxyPort = await listen(reserved);
  await new Promise((resolve) => reserved.close(resolve));

  const home = mkdtempSync(path.join(os.tmpdir(), "nuvio-proxy-abort-"));
  const runtime = spawn(process.execPath, ["-e", runtimeScript], {
    stdio: "ignore",
    env: {
      ...process.env,
      HOME: home,
      APP_PATH: home,
      PORT: String(proxyPort),
      NO_CORS: "1",
      NO_HTTPS_SERVER: "1",
      HLS_V2_DISABLED: "1",
      CASTING_DISABLED: "1",
      LOCAL_ADDON_DISABLED: "1"
    }
  });
  t.after(async () => {
    if (runtime.exitCode === null) {
      const exited = new Promise((resolve) => runtime.once("exit", resolve));
      runtime.kill("SIGKILL");
      await exited;
    }
    upstream.closeAllConnections();
    upstream.close();
    rmSync(home, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${proxyPort}/proxy/d=${encodeURIComponent(`http://127.0.0.1:${upstreamPort}`)}`;
  let complete;
  for (let attempt = 0; !complete; attempt += 1) {
    try {
      complete = await get(`${base}/complete.mkv`);
    } catch (error) {
      if (error.code !== "ECONNREFUSED" || attempt >= 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.deepEqual(complete, { status: 206, bytes: 200000, complete: true });

  const dropped = await get(`${base}/dropped.mkv`).catch((error) => error);
  assert.equal(dropped.message, undefined);
  assert.equal(dropped.status, 206);
  assert.equal(dropped.complete, false);
});
