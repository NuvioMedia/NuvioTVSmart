"use strict";
// VIDAA service update routes (update-tool.cjs runs as a child process).
// Every action is local (127.0.0.1). POST actions require c=nuvio, the
// same origin and the per-start session token injected into update.html;
// the server already checked Host and Origin before delegating.
const { spawn } = require("node:child_process");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { withLock } = require("./update-lock.cjs");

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

function sendJsonAndFlush(res, status, body) {
  return new Promise((resolve) => {
    if (res.writableFinished || res.destroyed) {
      resolve();
      return;
    }
    let timer = null;
    const finish = () => {
      if (timer) clearTimeout(timer);
      resolve();
    };
    res.once("finish", finish);
    res.once("close", finish);
    timer = setTimeout(finish, 1000);
    timer.unref?.();
    sendJson(res, status, body);
  });
}

function sameToken(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && b.length > 0 && timingSafeEqual(a, b);
}

function snapshotState(appRoot) {
  let activeRaw = null;
  let current = null;
  try {
    activeRaw = fs.readFileSync(path.join(appRoot, "active.json"), "utf8");
  } catch (_) {}
  try {
    current = fs.readlinkSync(path.join(appRoot, "current"));
  } catch (_) {}
  return { activeRaw, current };
}

function createUpdater({
  tool,
  appRoot = "/APPS/nuvio-app",
  spawnImpl = spawn,
  statusTimeoutMs = 15000,
  checkTimeoutMs = 30000,
  installTimeoutMs = 300000,
  token = randomBytes(32).toString("hex"),
  reload = null
} = {}) {
  if (!tool) throw new Error("update: tool path required");
  const active = new Set();
  let closed = false;
  let busy = false;

  function runChild(mode, args, timeoutMs, extraEnv = {}) {
    return new Promise((resolve) => {
      if (closed) {
        resolve({ status: 503, body: { ok: false, error: "updater closed" } });
        return;
      }
      let child;
      try {
        child = spawnImpl(process.execPath, [tool, mode, ...args.filter(Boolean)], {
          env: { ...process.env, NUVIO_APP_ROOT: appRoot, ...extraEnv },
          stdio: ["ignore", "pipe", "pipe"]
        });
      } catch (error) {
        resolve({ status: 500, body: { ok: false, error: "child: " + error.message } });
        return;
      }
      let output = "";
      let stderr = "";
      let finished = false;
      let timer = null;
      const entry = { child, timer: null, finish: null };
      const finish = (status, body) => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        active.delete(entry);
        try {
          child.kill("SIGKILL");
        } catch (_) {}
        resolve({ status, body });
      };
      entry.finish = finish;
      active.add(entry);
      timer = setTimeout(() => finish(504, { ok: false, error: "timed out" }), timeoutMs);
      entry.timer = timer;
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
    });
  }

  function close() {
    if (closed) return;
    closed = true;
    for (const entry of [...active]) {
      if (entry.timer) clearTimeout(entry.timer);
      try {
        entry.child.kill("SIGKILL");
      } catch (_) {}
      entry.finish(503, { ok: false, error: "updater closed" });
    }
    active.clear();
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
    if (!sameOrigin) return sendJson(res, 403, { ok: false, error: "origin refused" });
    if (!sameToken(req.headers["x-nuvio-session"], token)) {
      return sendJson(res, 403, { ok: false, error: "forbidden" });
    }
    if (closed) return sendJson(res, 503, { ok: false, error: "updater closed" });
    if (route === "/update/status") {
      if (method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
      const result = await runChild("status", [], statusTimeoutMs);
      return sendJson(res, result.status, result.body);
    }
    if (route === "/update/check") {
      if (method !== "GET") return sendJson(res, 405, { ok: false, error: "method not allowed" });
      const tag = String(url.searchParams.get("tag") || "");
      if (tag && !TAG.test(tag)) return sendJson(res, 400, { ok: false, error: "invalid tag" });
      const result = await runChild("check", [tag], checkTimeoutMs);
      return sendJson(res, result.status, result.body);
    }
    if (method !== "POST") return sendJson(res, 405, { ok: false, error: "method not allowed" });
    if (String(url.searchParams.get("c") || "") !== "nuvio") {
      return sendJson(res, 400, { ok: false, error: "confirmation required: c=nuvio" });
    }
    if (busy) return sendJson(res, 409, { ok: false, error: "update already in progress" });
    if (route === "/update/clean") {
      const ids = url.searchParams.getAll("id").filter((id) => TAG.test(id));
      busy = true;
      try {
        const result = await runChild("clean", ids, 60000);
        return sendJson(res, result.status, result.body);
      } finally {
        busy = false;
      }
    }
    const tag = String(url.searchParams.get("tag") || "");
    if (tag && !TAG.test(tag)) return sendJson(res, 400, { ok: false, error: "invalid tag" });
    busy = true;
    try {
      await withLock(async () => {
        const before = snapshotState(appRoot);
        const result = await runChild("install", [tag], installTimeoutMs, {
          NUVIO_UPDATE_LOCK_HELD: "1"
        });
        if (
          !result.body ||
          result.body.ok !== true ||
          !result.body.switched ||
          typeof reload !== "function"
        ) {
          sendJson(res, result.status, result.body);
          return;
        }
        const body = { ...result.body, reload: true };
        await sendJsonAndFlush(res, result.status, body);
        try {
          const outcome = await reload(result.body, before);
          if (outcome && outcome.ok === false) {
            console.error("nuvio-tv reload failed: " + String(outcome.error || "unknown"));
          }
        } catch (error) {
          console.error("nuvio-tv reload failed: " + String((error && error.message) || error));
        }
      });
    } catch (error) {
      const message = String((error && error.message) || error);
      if (!res.headersSent) {
        const status = /already in progress/.test(message) ? 409 : 500;
        sendJson(res, status, { ok: false, error: message });
      }
    } finally {
      busy = false;
    }
  }

  function inject(html) {
    return String(html).replace(
      "<head>",
      '<head><script>window.__NUVIO_VIDAA_SESSION__="' + token + '";</script>'
    );
  }

  return { routes: ROUTES, handle, inject, close };
}

module.exports = { createUpdater, ROUTES };
