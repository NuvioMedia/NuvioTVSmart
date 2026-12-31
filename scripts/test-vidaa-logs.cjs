const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createService } = require("../services/vidaa/service.cjs");
const { createCompanion } = require("../services/vidaa/companion.cjs");

async function launch(t, options = {}) {
  const companion = createCompanion(options);
  const server = createService(path.join(__dirname, "../services/vidaa/fixtures/probe"), {
    companion
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.close();
    server.closeAllConnections?.();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const html = await (await fetch(origin)).text();
  const token = /__NUVIO_VIDAA_SESSION__="([0-9a-f]{64})"/.exec(html)[1];
  const rpc = async (method, parameters = {}) => {
    const response = await fetch(origin + "/_vidaa/rpc", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        "X-Nuvio-Session": token
      },
      body: JSON.stringify({ method, parameters })
    });
    return { status: response.status, body: await response.json() };
  };
  return { companion, server, origin, rpc };
}

function getLogs(port, code, suffix = "?snapshot=1") {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: "127.0.0.1",
        port,
        path: "/logs" + suffix,
        headers: { "x-nuvio-log-code": code }
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") })
        );
        res.on("error", reject);
      }
    );
    req.on("error", reject);
  });
}

test("VIDAA service logs feed diagnostics, previous session and the installer log share", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-logs-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "previous-service-log.json");
  const first = await launch(t, { logFile: file, logShareTtlMs: 60000 });

  assert.equal((await first.rpc("unknown")).status, 400);
  let diagnostics = (await first.rpc("diagnostics")).body;
  assert.equal(diagnostics.returnValue, true);
  assert.ok(diagnostics.recentLogs.some((entry) => entry.message.includes("unknown failed")));
  assert.equal(diagnostics.previousLogs.length, 0);

  const started = await first.rpc("startLogShare", {
    logs: [
      {
        timestamp: 1000,
        level: "warn",
        source: "app",
        message: "app previous warning",
        previous: true
      },
      { timestamp: 2000, level: "error", source: "app", message: "app current error" }
    ]
  });
  assert.equal(started.status, 200);
  assert.match(started.body.code, /^\d{6}$/);
  assert.ok(started.body.port >= 8812 && started.body.port <= 8815);

  const forbidden = await getLogs(started.body.port, "000000");
  assert.equal(forbidden.status, 403);
  const snapshot = await getLogs(started.body.port, started.body.code);
  assert.equal(snapshot.status, 200);
  const entries = snapshot.body
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.ok(
    entries.some((entry) => entry.message === "app previous warning" && entry.previous === true)
  );
  assert.ok(
    entries.some((entry) => entry.message === "app current error" && entry.source === "app")
  );
  assert.ok(
    entries.some((entry) => entry.source === "service" && entry.message.includes("unknown failed"))
  );
  assert.ok(
    entries.every((entry, index) => index === 0 || entry.timestamp >= entries[index - 1].timestamp)
  );

  const live = await new Promise((resolve, reject) => {
    const received = [];
    const req = http.get(
      {
        host: "127.0.0.1",
        port: started.body.port,
        path: "/logs",
        headers: { "x-nuvio-log-code": started.body.code }
      },
      (res) => {
        assert.equal(res.statusCode, 200);
        let buffer = "";
        res.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          let index;
          while ((index = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, index).trim();
            buffer = buffer.slice(index + 1);
            if (line) received.push(JSON.parse(line));
          }
          if (
            received.some((entry) => entry.message === "live app log") &&
            received.some((entry) => entry.message === "live service warning")
          ) {
            req.destroy();
            resolve(received);
          }
        });
        res.on("error", () => {});
      }
    );
    req.on("error", () => {});
    setTimeout(async () => {
      await first.rpc("pushLogShareLogs", {
        logs: [{ timestamp: 3000, level: "info", source: "app", message: "live app log" }]
      });
      console.warn("live service warning");
    }, 50);
    setTimeout(() => reject(new Error("live share timed out")), 4000);
  });
  assert.ok(live.some((entry) => entry.message === "live app log" && entry.level === "info"));
  assert.ok(
    live.some((entry) => entry.message === "live service warning" && entry.source === "service")
  );

  await first.rpc("stopLogShare");
  await assert.rejects(getLogs(started.body.port, started.body.code));

  first.server.close();
  first.server.closeAllConnections?.();
  first.companion.close();

  const second = await launch(t, { logFile: file, captureLogs: false });
  const restored = (await second.rpc("diagnostics")).body;
  assert.ok(Array.isArray(restored.previousLogs));
  assert.ok(restored.previousLogs.some((entry) => entry.message === "live service warning"));
  assert.ok(restored.previousLogs.some((entry) => entry.message.includes("unknown failed")));
  assert.equal(
    restored.previousLogs.every((entry) => entry.previous === true),
    true
  );
  second.companion.close();
  assert.equal(fs.existsSync(file), false);
});
