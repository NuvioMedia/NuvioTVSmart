import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import test from "node:test";

const require = createRequire(import.meta.url);
const { TunePlan, createTuner } = require("../services/tizen/runtime/usenet-provider-tune.cjs");
const statsPatch = require("../services/tizen/runtime/usenet-stats-patch.cjs");
const tunePatch = require("../services/tizen/runtime/usenet-provider-tune-patch.cjs");

test("provider tune runtime patches stay idempotent on both platforms", async () => {
  for (const platform of ["tizen", "webos"]) {
    const bundle = await readFile(
      new URL(`../services/${platform}/runtime/media-http.cjs`, import.meta.url),
      "utf8"
    );
    let patched = statsPatch(bundle);
    patched = tunePatch(patched);
    assert.notEqual(patched, bundle);
    for (const marker of [
      "/* NUVIO_USENET_STATS */",
      "/* NUVIO_USENET_STATS_ROUTE */",
      "/* NUVIO_USENET_PROVIDER_TUNE */"
    ]) {
      assert.ok(patched.includes(marker), `${platform} patch must include ${marker}`);
    }
    assert.doesNotThrow(() => new Function(patched));
    assert.equal(statsPatch(patched), patched);
    assert.equal(tunePatch(patched), patched);
  }
});

test("tune plan matches Android TV decisions", () => {
  assert.equal(TunePlan.probeCap(20), 100);
  assert.equal(TunePlan.probeCap(150), 150);
  assert.equal(TunePlan.probeCap(500), 200);
  assert.equal(TunePlan.usable(12, 13), 11);
  assert.equal(TunePlan.usable(null, 9), 9);
  assert.deepEqual(TunePlan.ports({ port: 563, tls: true }), [
    { port: 563, tls: true },
    { port: 443, tls: true }
  ]);
  assert.deepEqual(TunePlan.ports({ port: 119, tls: false }), [{ port: 119, tls: false }]);
  assert.deepEqual(TunePlan.ladder(11), [4, 8, 11]);
  assert.equal(TunePlan.stopRising([10, 10.1, 10.2]), true);
  assert.equal(TunePlan.stopRising([10, 12, 15]), false);
  const readings = [
    { port: 563, tls: true, connections: 4, mbps: 100 },
    { port: 563, tls: true, connections: 8, mbps: 96 },
    { port: 563, tls: true, connections: 12, mbps: 40 }
  ];
  assert.equal(TunePlan.fastestConnections(readings), 4);
  assert.equal(TunePlan.recommend(4, 8, null, 20, { 4: 90, 8: 100 }, { 4: 90, 8: 100 }), 8);
  assert.equal(TunePlan.recommend(4, 8, 10, 11, { 4: 90, 8: 100 }, { 4: 90, 8: 100 }), 8);
  assert.deepEqual(TunePlan.countsToRepeat(4, 8, { 4: 90, 8: 100 }), [4, 8]);
  assert.deepEqual(TunePlan.countsToRepeat(8, 4, { 4: 90, 8: 100 }), []);
  assert.deepEqual(
    TunePlan.pickPort(
      [
        { port: 563, tls: true, connections: 8, mbps: 100 },
        { port: 443, tls: true, connections: 8, mbps: 105 }
      ],
      { port: 563, tls: true },
      null
    ),
    { port: 563, tls: true }
  );
  assert.deepEqual(
    TunePlan.pickPort(
      [
        { port: 563, tls: true, connections: 8, mbps: 100 },
        { port: 443, tls: true, connections: 8, mbps: 120 }
      ],
      { port: 563, tls: true },
      null
    ),
    { port: 443, tls: true }
  );
  assert.deepEqual(
    TunePlan.messageIds('<nzb><segment bytes="1">a@b</segment><segment>c@d</segment></nzb>'),
    ["a@b", "c@d"]
  );
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startFakeNntp(maxConnections = 12) {
  let active = 0;
  const server = net.createServer((socket) => {
    active += 1;
    if (active > maxConnections) {
      socket.write("502 refused\r\n");
      socket.end();
      socket.on("close", () => {
        active -= 1;
      });
      return;
    }
    socket.write("200 fake ready\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("binary");
      let index;
      while ((index = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (/^AUTHINFO USER/i.test(line)) socket.write("381 password required\r\n");
        else if (/^AUTHINFO PASS/i.test(line)) socket.write("281 ok\r\n");
        else if (/^GROUP/i.test(line)) socket.write("211 1 1 1 group\r\n");
        else if (/^BODY /i.test(line)) {
          const id = line.replace(/^BODY\s+/i, "").trim();
          const body = "ybegin part=1 size=2048 line=128\r\n" + "x".repeat(2048);
          socket.write(`222 0 <${id}>\r\n${body}\r\n.\r\n`);
        } else if (/^QUIT/i.test(line)) {
          socket.write("205 bye\r\n");
          socket.end();
        }
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      active -= 1;
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

function fakeHttps() {
  return {
    get(urlOrOptions, optionsOrCallback, maybeCallback) {
      const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;
      const request = new EventEmitter();
      request.setTimeout = () => {};
      request.abort = () => {};
      process.nextTick(() => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.headers = {};
        response.resume = () => {};
        callback(response);
        const segments = [];
        for (let i = 0; i < 80; i += 1)
          segments.push(`<segment bytes="1">article-${i}@test</segment>`);
        process.nextTick(() => {
          response.emit("data", Buffer.from(`<nzb>${segments.join("")}</nzb>`));
          response.emit("end");
        });
      });
      return request;
    }
  };
}

test("tuner measures connection limit, ports and connections against a fake NNTP server", async () => {
  const { server, port } = await startFakeNntp(12);
  try {
    const tuner = createTuner({
      dns: { lookup: (host, options, callback) => callback(null, [{ address: "127.0.0.1" }]) },
      https: fakeHttps(),
      timing: {
        stepMs: 160,
        minStepMs: 60,
        warmupMs: 20,
        settleMs: 30,
        pollMs: 20,
        maxStepBytes: 64 * 1024,
        readTimeoutMs: 1000,
        missingSample: 10,
        signOutMs: 60,
        minDrainMs: 20,
        maxDrainMs: 120
      }
    });
    const started = tuner.start({
      host: "news.test",
      port,
      tls: false,
      username: "user",
      password: "pass",
      connections: 6,
      allowPrivateNetwork: true,
      pipeline: 2
    });
    assert.equal(started.ok, true);
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const status = tuner.status();
      if (!status.running && status.outcome) break;
      await sleep(50);
    }
    const status = tuner.status();
    assert.equal(status.running, false);
    assert.ok(status.outcome, "tuner must finish with an outcome");
    assert.equal(status.outcome.ok, true, JSON.stringify(status.outcome));
    const result = status.outcome.result;
    assert.equal(result.limit, 12);
    assert.equal(result.port, port);
    assert.equal(result.tls, false);
    assert.ok(result.connections >= 1 && result.connections <= 11);
    assert.ok(result.mbps > 0);
    assert.ok(result.downloadedBytes > 0);
    assert.ok(
      result.readings.some((reading) => reading.port === port && reading.connections === 4)
    );
    assert.ok(
      result.readings.some((reading) => reading.port === port && reading.connections === 6)
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("tuner stops a running measurement without an outcome", async () => {
  const { server, port } = await startFakeNntp(50);
  try {
    const tuner = createTuner({
      dns: { lookup: (host, options, callback) => callback(null, [{ address: "127.0.0.1" }]) },
      https: fakeHttps(),
      timing: {
        stepMs: 5000,
        minStepMs: 5000,
        warmupMs: 5000,
        settleMs: 5000,
        pollMs: 50,
        readTimeoutMs: 5000,
        signOutMs: 100,
        minDrainMs: 100,
        maxDrainMs: 100
      }
    });
    assert.equal(
      tuner.start({
        host: "news.test",
        port,
        tls: false,
        username: "user",
        password: "pass",
        connections: 4,
        allowPrivateNetwork: true,
        pipeline: 2
      }).ok,
      true
    );
    await sleep(120);
    assert.equal(tuner.status().running, true);
    tuner.stop();
    const status = tuner.status();
    assert.equal(status.running, false);
    assert.equal(status.stopped, true);
    assert.equal(status.outcome, null);
    await sleep(200);
    assert.equal(tuner.status().outcome, null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
