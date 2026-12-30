"use strict";
// Bounded service-side diagnostic log ring, exposed through diagnostics RPC.
// Warnings and errors are persisted so the next launch can show a previous
// service session after a crash or a firmware kill, like the app log buffer.
const fs = require("node:fs");
const path = require("node:path");

const MAX_ENTRIES = 300;
const MAX_PREVIOUS = 60;
const MAX_TEXT = 8000;
let consoleInstalled = false;
let activeBuffer = null;

function redact(text) {
  return String(text ?? "")
    .replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
      try {
        const url = new URL(match);
        return url.origin + url.pathname;
      } catch (_) {
        return match.split(/[?#]/, 1)[0];
      }
    })
    .replace(
      /\b(authorization|cookie|set-cookie|password|passwd|secret|token|access_token|refresh_token|api[_-]?key|client_secret)\b(\s*[:=]\s*)[^\s,;"']+/gi,
      "$1$2[redacted]"
    )
    .slice(0, MAX_TEXT);
}

function formatValue(value, depth = 0, seen = new Set()) {
  if (value instanceof Error)
    return `${value.name || "Error"}: ${value.message || ""}${value.stack ? "\n" + value.stack : ""}`;
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
  if (typeof value === "symbol") return String(value);
  if (depth >= 4) return Array.isArray(value) ? `[Array(${value.length})]` : "[Object]";
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value))
      return value
        .slice(0, 24)
        .map((item) => formatValue(item, depth + 1, seen))
        .join(", ")
        .slice(0, 4000);
    const keys = Object.keys(value).slice(0, 32);
    const parts = keys.map((key) => `${key}: ${formatValue(value[key], depth + 1, seen)}`);
    return `{ ${parts.join(", ")} }`.slice(0, 4000);
  } catch (_) {
    return String(value);
  } finally {
    seen.delete(value);
  }
}

function normalizeLevel(level) {
  return level === "error" ? "error" : level === "info" ? "info" : "warn";
}

function serializeEntry(level, tag, message, timestamp = Date.now()) {
  return {
    level: normalizeLevel(level),
    timestamp,
    isoTime: new Date(timestamp).toISOString(),
    source: "service",
    tag: String(tag || "").slice(0, 80),
    args: [message],
    message
  };
}

function installConsoleCapture() {
  if (consoleInstalled) return;
  consoleInstalled = true;
  const ref = globalThis.console;
  if (!ref) return;
  for (const level of ["warn", "error", "info"]) {
    const original = typeof ref[level] === "function" ? ref[level] : null;
    if (!original) continue;
    ref[level] = function (...args) {
      try {
        if (activeBuffer) {
          const text = args.map((value) => formatValue(value)).join(" ");
          activeBuffer.record(level, "console", text);
        }
      } catch (_) {}
      return original.apply(this, args);
    };
  }
}

function createLogBuffer(options = {}) {
  const file = typeof options.file === "string" ? options.file : "";
  const maxEntries = Math.max(1, Number(options.maxEntries) || MAX_ENTRIES);
  const maxPrevious = Math.max(1, Number(options.maxPrevious) || MAX_PREVIOUS);
  const entries = [];
  const listeners = new Set();
  let nextId = 1;
  let previous = [];
  let persistTimer = null;
  let closed = false;

  function sanitizeEntry(entry, previousFlag = false) {
    if (!entry || typeof entry !== "object") return null;
    const level = normalizeLevel(entry.level);
    const timestamp = Number.isFinite(Number(entry.timestamp))
      ? Number(entry.timestamp)
      : Date.now();
    const message = redact(
      String(entry.message || (Array.isArray(entry.args) ? entry.args.join(" ") : ""))
    );
    if (!message) return null;
    return {
      ...serializeEntry(level, entry.tag, message, timestamp),
      ...(previousFlag ? { previous: true } : {}),
      ...(entry.previous === true ? { previous: true } : {})
    };
  }

  function loadPrevious() {
    if (!file) return;
    try {
      const raw = fs.readFileSync(file, "utf8");
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.entries)
          ? parsed.entries
          : [];
      previous = list
        .map((entry) => sanitizeEntry(entry, true))
        .filter(Boolean)
        .slice(-maxPrevious);
      fs.rmSync(file, { force: true });
    } catch (error) {
      if (error?.code !== "ENOENT") previous = [];
    }
  }

  function persist() {
    if (!file || closed) return;
    const keep = entries
      .filter((entry) => entry.level === "warn" || entry.level === "error")
      .slice(-maxPrevious)
      .map((entry) => ({ ...entry, source: "service" }));
    try {
      if (!keep.length) {
        fs.rmSync(file, { force: true });
        return;
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ at: Date.now(), entries: keep }, null, 2));
    } catch (_) {
      // A read-only or full TV partition must never affect playback.
    }
  }

  function schedulePersist() {
    if (!file || persistTimer || closed) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persist();
    }, 1000);
    persistTimer.unref?.();
  }

  function record(level, tag, message, details) {
    if (closed) return null;
    const text = redact(
      details === undefined
        ? String(message ?? "")
        : `${String(message ?? "")} ${formatValue(details)}`
    );
    if (!text) return null;
    const normalizedLevel = normalizeLevel(level);
    const entry = {
      id: nextId++,
      ...serializeEntry(normalizedLevel, tag, text)
    };
    entries.push(entry);
    if (entries.length > maxEntries) entries.shift();
    if (normalizedLevel === "warn" || normalizedLevel === "error") schedulePersist();
    listeners.forEach((listener) => {
      try {
        listener({ ...entry, args: [...entry.args] });
      } catch (_) {}
    });
    return entry;
  }

  const api = {
    record,
    captureConsole(level, args) {
      record(level, "console", args.map((value) => formatValue(value)).join(" "));
    },
    getLogs() {
      return entries.map((entry) => ({ ...entry, args: [...entry.args] }));
    },
    getPreviousLogs() {
      return previous.map((entry) => ({ ...entry, args: [...entry.args] }));
    },
    subscribe(listener) {
      if (typeof listener !== "function") return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flush() {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      persist();
    },
    close() {
      if (closed) return;
      api.flush();
      closed = true;
      listeners.clear();
      if (activeBuffer === api) activeBuffer = null;
    }
  };

  if (file) loadPrevious();
  if (options.captureConsole !== false) {
    installConsoleCapture();
    activeBuffer = api;
  }
  return api;
}

module.exports = { createLogBuffer, redact, MAX_ENTRIES, MAX_PREVIOUS };
