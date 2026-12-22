import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);

test("webOS service answers with its own port when another app holds the first one", async (t) => {
  const {
    PORT_CANDIDATES,
    bootLocalRuntime,
    probeLocalServer
  } = require("../services/webos/src/serverHost.js");
  const probe = () => new Promise((resolve) => probeLocalServer((_, status) => resolve(status)));

  // The other app's server, on whichever candidate port is free on this machine.
  const other = http.createServer((_req, res) => res.end("other"));
  let taken = 0;
  for (const port of PORT_CANDIDATES.slice(0, -1)) {
    const free = await new Promise((resolve) => {
      other.once("error", () => resolve(false));
      other.listen(port, () => resolve(true));
    });
    if (free) {
      taken = port;
      break;
    }
  }
  if (!taken) return t.skip("no free candidate port");
  t.after(() => other.close());
  assert.equal(await probe(), null, "another app's server is not ours");

  // Same fallback as the packaged runtime: try the next port on EADDRINUSE.
  const runtime = path.join(mkdtempSync(path.join(os.tmpdir(), "nuvio-port-")), "runtime.cjs");
  writeFileSync(
    runtime,
    `var server = require("http").createServer(function (req, res) { res.end("own"); });
     var port = ${taken};
     server.on("error", function () { server.listen(++port); });
     server.on("listening", function () { globalThis.__ownServer = server; globalThis.__ownReady(); });
     server.listen(port);`
  );
  const ready = new Promise((resolve) => (globalThis.__ownReady = resolve));
  bootLocalRuntime(runtime);
  await ready;
  t.after(() => globalThis.__ownServer.close());

  const status = await probe();
  assert.notEqual(status.port, taken);
  assert.equal(status.body, "own");
});
