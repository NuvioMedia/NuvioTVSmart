"use strict";
// Short-lived LAN diagnostic channel started on request from the Nuvio app.
// The Installer connects to the TV IP and streams app + service logs with the
// 6-digit code shown on the TV screen. It never listens outside a share session.
const http = require("node:http");
const crypto = require("node:crypto");
const os = require("node:os");

const BASE_PORT = 8812;
const PORT_COUNT = 4;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 2000;
const MAX_CLIENTS = 2;
const MAX_CODE_ATTEMPTS = 20;
const HEARTBEAT_MS = 4000;

function lanAddress() {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    const match = (entries || []).find(
      (entry) =>
        entry &&
        !entry.internal &&
        (entry.family === "IPv4" || entry.family === 4) &&
        !String(entry.address || "").startsWith("169.254.")
    );
    if (match) return match.address;
  }
  return "127.0.0.1";
}

function boundMessage(value) {
  return String(value ?? "").slice(0, 8000);
}

function normalizeEntry(raw, defaultSource, defaultPrevious = false) {
  if (!raw || typeof raw !== "object") return null;
  const level = raw.level === "error" ? "error" : raw.level === "info" ? "info" : "warn";
  const timestamp = Number.isFinite(Number(raw.timestamp)) ? Number(raw.timestamp) : Date.now();
  const message = boundMessage(raw.message ?? (Array.isArray(raw.args) ? raw.args.join(" ") : ""));
  if (!message) return null;
  return {
    level,
    timestamp,
    isoTime:
      typeof raw.isoTime === "string" && raw.isoTime
        ? raw.isoTime
        : new Date(timestamp).toISOString(),
    source: raw.source === "service" ? "service" : defaultSource,
    ...(typeof raw.tag === "string" && raw.tag ? { tag: raw.tag.slice(0, 80) } : {}),
    message,
    ...(raw.previous === true || defaultPrevious ? { previous: true } : {})
  };
}

function createLogShare(options = {}) {
  const logBuffer = options.logBuffer || null;
  const ttlMs = Math.max(
    1000,
    Number(options.ttlMs || process.env.NUVIO_VIDAA_LOG_SHARE_TTL_MS) || DEFAULT_TTL_MS
  );
  const getAddress = typeof options.address === "function" ? options.address : lanAddress;
  let server = null;
  let port = 0;
  let code = "";
  let expiresAt = 0;
  let ttlTimer = null;
  let heartbeatTimer = null;
  let unsubscribe = null;
  let clients = new Set();
  let entries = [];
  let nextId = 1;
  let attempts = 0;

  function stop() {
    clearTimeout(ttlTimer);
    clearInterval(heartbeatTimer);
    ttlTimer = null;
    heartbeatTimer = null;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    for (const res of clients) {
      try {
        res.end();
      } catch (_) {}
    }
    clients.clear();
    if (server) {
      const current = server;
      server = null;
      try {
        current.close();
        current.closeAllConnections?.();
      } catch (_) {}
    }
    port = 0;
    code = "";
    expiresAt = 0;
    entries = [];
    nextId = 1;
    attempts = 0;
  }

  function publicEntry(entry) {
    return {
      id: nextId++,
      timestamp: entry.timestamp,
      isoTime: entry.isoTime,
      level: entry.level,
      source: entry.source,
      ...(entry.tag ? { tag: entry.tag } : {}),
      message: entry.message,
      ...(entry.previous ? { previous: true } : {})
    };
  }

  function storeEntry(entry) {
    const output = publicEntry(entry);
    entries.push(output);
    if (entries.length > MAX_ENTRIES) entries.shift();
    return output;
  }

  function broadcast(entry) {
    if (!clients.size) return;
    const line = JSON.stringify(entry) + "\n";
    for (const res of [...clients]) {
      try {
        res.write(line);
      } catch (_) {
        clients.delete(res);
      }
    }
  }

  function append(raw, defaultSource, defaultPrevious = false, { broadcastEntry = true } = {}) {
    const normalized = normalizeEntry(raw, defaultSource, defaultPrevious);
    if (!normalized) return false;
    const output = storeEntry(normalized);
    if (broadcastEntry) broadcast(output);
    return true;
  }

  function validCode(supplied) {
    const candidate = String(supplied || "");
    if (candidate.length !== code.length) return false;
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(code));
  }

  function handle(req, res) {
    let url;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
    } catch (_) {
      res.writeHead(400, { "Cache-Control": "no-store" }).end();
      return;
    }
    if (req.method !== "GET" || url.pathname !== "/logs") {
      res.writeHead(404, { "Cache-Control": "no-store" }).end();
      return;
    }
    if (!server || !code || !validCode(req.headers["x-nuvio-log-code"])) {
      attempts += 1;
      if (attempts >= MAX_CODE_ATTEMPTS) stop();
      res.writeHead(403, { "Cache-Control": "no-store" }).end();
      return;
    }
    if (clients.size >= MAX_CLIENTS) {
      res.writeHead(429, { "Cache-Control": "no-store" }).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive"
    });
    for (const entry of entries) res.write(JSON.stringify(entry) + "\n");
    if (url.searchParams.get("snapshot") === "1") {
      res.end();
      return;
    }
    clients.add(res);
    res.on("close", () => clients.delete(res));
    res.on("error", () => clients.delete(res));
  }

  function bind(attemptPort) {
    return new Promise((resolve, reject) => {
      const current = http.createServer(handle);
      current.maxConnections = 8;
      const failed = (error) => {
        try {
          current.close();
        } catch (_) {}
        if (error?.code === "EADDRINUSE" && attemptPort < BASE_PORT + PORT_COUNT - 1) {
          resolve(bind(attemptPort + 1));
          return;
        }
        reject(error);
      };
      current.once("error", failed);
      current.listen(attemptPort, "0.0.0.0", () => {
        current.off("error", failed);
        server = current;
        port = attemptPort;
        resolve();
      });
    });
  }

  async function start(appLogs = []) {
    stop();
    const random = crypto.randomInt(0, 1000000);
    const sessionCode = String(random).padStart(6, "0");
    const initial = [];
    if (logBuffer?.getPreviousLogs) {
      for (const entry of logBuffer.getPreviousLogs()) {
        const normalized = normalizeEntry(
          { ...entry, source: "service", previous: true },
          "service",
          true
        );
        if (normalized) initial.push(normalized);
      }
    }
    if (logBuffer?.getLogs) {
      for (const entry of logBuffer.getLogs()) {
        const normalized = normalizeEntry({ ...entry, source: "service" }, "service");
        if (normalized) initial.push(normalized);
      }
    }
    if (Array.isArray(appLogs)) {
      for (const entry of appLogs.slice(-500)) {
        const normalized = normalizeEntry(entry, "app");
        if (normalized) initial.push(normalized);
      }
    }
    initial.sort((left, right) => left.timestamp - right.timestamp);
    entries = [];
    nextId = 1;
    for (const entry of initial.slice(-MAX_ENTRIES)) storeEntry(entry);
    if (logBuffer?.subscribe) {
      unsubscribe = logBuffer.subscribe((entry) => append(entry, "service"));
    }
    try {
      await bind(BASE_PORT);
    } catch (error) {
      stop();
      throw error;
    }
    code = sessionCode;
    attempts = 0;
    expiresAt = Date.now() + ttlMs;
    ttlTimer = setTimeout(stop, ttlMs);
    ttlTimer.unref?.();
    heartbeatTimer = setInterval(() => {
      if (!clients.size) return;
      const line = JSON.stringify({ type: "heartbeat", at: Date.now() }) + "\n";
      for (const res of [...clients]) {
        try {
          res.write(line);
        } catch (_) {}
      }
    }, HEARTBEAT_MS);
    heartbeatTimer.unref?.();
    return { port, code, expiresAt, address: getAddress() };
  }

  function push(appLogs = []) {
    if (!server) return 0;
    let count = 0;
    for (const entry of Array.isArray(appLogs) ? appLogs.slice(-500) : []) {
      if (append(entry, "app")) count += 1;
    }
    return count;
  }

  return {
    start,
    push,
    stop,
    get state() {
      return server ? { port, code, expiresAt, address: getAddress() } : null;
    }
  };
}

module.exports = { createLogShare, BASE_PORT, PORT_COUNT, DEFAULT_TTL_MS };
