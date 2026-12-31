// #2744: Node 8 (webOS 5 and 6) offers P-256 only by default, so HTTPS hosts with a
// P-384 certificate failed with "wrong curve". Newer runtimes must keep their default.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const servicePath = require.resolve("../services/plugin-http.cjs");

async function pluginRequestOptions(nodeVersion) {
  const versions = process.versions;
  const originalRequest = https.request;
  let captured;
  Object.defineProperty(process, "versions", {
    value: { ...versions, node: nodeVersion },
    configurable: true
  });
  delete require.cache[servicePath];
  const server = require(servicePath).createPluginHttpServer({ port: 0, logger: null });
  https.request = (options) => {
    captured = options;
    throw new Error("captured");
  };
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await new Promise((resolve, reject) => {
      const request = http.request(
        { host: "127.0.0.1", port: server.address().port, method: "POST", path: "/fetch" },
        (response) => response.resume().on("end", resolve)
      );
      request.on("error", reject);
      request.end(JSON.stringify({ url: "https://127.0.0.1/manifest.json" }));
    });
  } finally {
    https.request = originalRequest;
    Object.defineProperty(process, "versions", { value: versions, configurable: true });
    delete require.cache[servicePath];
    server.close();
  }
  return captured;
}

test("plugin requests offer every curve on Node 8 only", async () => {
  assert.equal((await pluginRequestOptions("8.12.0")).ecdhCurve, "auto");
  assert.equal((await pluginRequestOptions("4.4.3")).ecdhCurve, undefined);
  assert.equal((await pluginRequestOptions("16.20.2")).ecdhCurve, undefined);
});

test("the webOS media service offers every curve before it loads", () => {
  const tls = { DEFAULT_ECDH_CURVE: "prime256v1" };
  let curveAtLoad;
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../services/webos/src/entry.js"), "utf8"),
    {
      process: { versions: { node: "8.12.0" } },
      require(name) {
        if (name === "tls") return tls;
        assert.equal(name, "./media-service.js");
        curveAtLoad = tls.DEFAULT_ECDH_CURVE;
      }
    }
  );
  assert.equal(curveAtLoad, "auto");
});
