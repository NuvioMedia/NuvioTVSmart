"use strict";
// VIDAA service update routes (update-tool.cjs runs as a child process).
// Every action is local (127.0.0.1). POST actions require c=nuvio, the
// same origin and the per-start session token injected into update.html;
// the server already checked Host and Origin before delegating.
const { spawn } = require("node:child_process");
const { randomBytes, timingSafeEqual } = require("node:crypto");

const ROUTES = new Set(["/update/status", "/update/check", "/update/install", "/update/clean"]);
const TAG = /^[0-9A-Za-z._-]{1,40}$/;

function sendJson(res, status, body) {
  if (res.headersSent) {
    res.end();
    return;
  }
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store"
  });
  res.end(text);
}

function sameToken(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && b.length > 0 && timingSafeEqual(a, b);
}

function createUpdater({
  tool,
  appRoot = "/APPS/nuvio-app",
  spawnImpl = spawn,
  statusTimeoutMs = 15000,
  checkTimeoutMs = 30000,
  installTimeoutMs = 300000,
  token = randomBytes(32).toString("hex")
} = {}) {
  if (!tool) throw new Error("update: tool path required");

  function run(res, mode, args, timeoutMs) {
    let child;
    try {
      child = spawnImpl(process.execPath, [tool, mode, ...args.filter(Boolean)], {
        env: { ...process.env, NUVIO_APP_ROOT: appRoot },
        stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: "child: " + error.message });
      return;
    }
    let output = "";
    let stderr = "";
    let finished = false;
    let timer = null;
    const finish = (status, body) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      try {
        child.kill("SIGKILL");
      } catch (_) {}
      sendJson(res, status, body);
    };
    timer = setTimeout(() => finish(504, { ok: false, error: "timed out" }), timeoutMs);
    child.stdout?.on("data", (chunk) => {
      if (output.length < 131072) output += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 4096) stderr += String(chunk);
    });
    child.on("error", (error) => finish(500, { ok: false, error: "child: " + error.message }));
    child.on("close", (code) => {
      if (finished) return;
      let result = null;
      try {
        result = JSON.parse(output.trim().split("\n").pop());
      } catch (_) {}
      if (!result) {
        result = {
          ok: false,
          error: "unreadable output",
          code,
          output: output.slice(0, 300),
          stderr: stderr.slice(0, 300)
        };
      }
      finish(200, result);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://127.0.0.1");
    const route = url.pathname;
    const method = req.method || "GET";
    const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
    const sameOrigin = !site || site === "same-origin";
    if (!ROUTES.has(route)) {
      sendJson(res, 404, { ok: false, error: "unknown route" });
      return;
    }
    if (route === "/update/status") {
      if (method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
      return run(res, "status", [], statusTimeoutMs);
    }
    if (route === "/update/check") {
      if (method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
      const tag = String(url.searchParams.get("tag") || "");
      if (tag && !TAG.test(tag)) return sendJson(res, 400, { ok: false, error: "invalid tag" });
      return run(res, "check", [tag], checkTimeoutMs);
    }
    if (method !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    if (!sameOrigin) return sendJson(res, 403, { ok: false, error: "origin refused" });
    if (!sameToken(req.headers["x-nuvio-session"], token)) {
      return sendJson(res, 403, { ok: false, error: "forbidden" });
    }
    if (String(url.searchParams.get("c") || "") !== "nuvio") {
      return sendJson(res, 400, { ok: false, error: "confirmation required: c=nuvio" });
    }
    if (route === "/update/clean") {
      const ids = url.searchParams.getAll("id").filter((id) => TAG.test(id));
      return run(res, "clean", ids, 60000);
    }
    const tag = String(url.searchParams.get("tag") || "");
    if (tag && !TAG.test(tag)) return sendJson(res, 400, { ok: false, error: "invalid tag" });
    return run(res, "install", [tag], installTimeoutMs);
  }

  function inject(html) {
    return String(html).replace(
      "<head>",
      '<head><script>window.__NUVIO_VIDAA_SESSION__="' + token + '";</script>'
    );
  }

  return { routes: ROUTES, handle, inject };
}

module.exports = { createUpdater, ROUTES };
