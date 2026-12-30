const MAX_EVENTS = 300;
const MAX_ARGUMENT_LENGTH = 6000;
const MAX_MESSAGE_LENGTH = 16000;
const MAX_PREVIOUS_EVENTS = 60;
const PREVIOUS_SESSION_KEY = "nuvio.consoleDebug.previousSession.v1";
// Object arguments are serialised with a bounded walk instead of a full
// JSON.stringify: this wrapper is always installed, and a large payload passed
// to console.warn on a TV used to be pretty-printed in full only to be cut to
// MAX_ARGUMENT_LENGTH afterwards (issue #1208).
const MAX_OBJECT_DEPTH = 4;
const MAX_OBJECT_ENTRIES = 48;

const events = [];
const listeners = new Set();
const seenExternalKeys = new Set();
let previousEvents = [];

let nextEventId = 1;
let installed = false;
let originalWarn = null;
let originalError = null;
let originalInfo = null;
let persistTimer = null;

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch (_) {
    return null;
  }
}

function truncate(value, maxLength) {
  const text = String(value ?? "");
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 1))}…`;
}

function formatError(value) {
  return String(value?.stack || value?.message || value);
}

function serializeLeaf(value) {
  if (value instanceof Error) {
    return JSON.stringify(formatError(value));
  }
  if (typeof value === "bigint") {
    return JSON.stringify(`${value.toString()}n`);
  }
  if (typeof value === "function") {
    return JSON.stringify(`[Function ${value.name || "anonymous"}]`);
  }
  if (typeof value === "symbol") {
    return JSON.stringify(String(value));
  }
  if (value === undefined) {
    return "null";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "null";
  }
  return JSON.stringify(value);
}

function serializeBounded(value, depth, stack, budget) {
  if (budget.remaining <= 0) {
    return '"…"';
  }
  if (value === null || typeof value !== "object" || value instanceof Error) {
    const leaf = serializeLeaf(value);
    budget.remaining -= leaf.length;
    return leaf;
  }
  if (typeof value.toJSON === "function") {
    try {
      return serializeBounded(value.toJSON(), depth, stack, budget);
    } catch (_) {
      // Fall through to the structural walk.
    }
  }
  if (stack.includes(value)) {
    return '"[Circular]"';
  }
  if (depth >= MAX_OBJECT_DEPTH) {
    return Array.isArray(value) ? `"[Array(${value.length})]"` : '"[Object]"';
  }
  stack.push(value);
  // Same two-space layout the debug console showed before, still valid JSON.
  const innerIndent = "  ".repeat(depth + 1);
  const closingIndent = "  ".repeat(depth);
  const parts = [];
  if (Array.isArray(value)) {
    const count = Math.min(value.length, MAX_OBJECT_ENTRIES);
    for (let index = 0; index < count && budget.remaining > 0; index += 1) {
      parts.push(innerIndent + serializeBounded(value[index], depth + 1, stack, budget));
    }
    if (value.length > count) {
      parts.push(`${innerIndent}"… ${value.length - count} more"`);
    }
    stack.pop();
    return parts.length ? `[\n${parts.join(",\n")}\n${closingIndent}]` : "[]";
  }
  const keys = Object.keys(value);
  const count = Math.min(keys.length, MAX_OBJECT_ENTRIES);
  for (let index = 0; index < count && budget.remaining > 0; index += 1) {
    const key = keys[index];
    const serialized = serializeBounded(value[key], depth + 1, stack, budget);
    budget.remaining -= key.length + 3;
    parts.push(`${innerIndent}${JSON.stringify(key)}: ${serialized}`);
  }
  if (keys.length > count) {
    parts.push(`${innerIndent}"…": "${keys.length - count} more keys"`);
  }
  stack.pop();
  return parts.length ? `{\n${parts.join(",\n")}\n${closingIndent}}` : "{}";
}

function formatObject(value) {
  try {
    return serializeBounded(value, 0, [], { remaining: MAX_ARGUMENT_LENGTH });
  } catch (_) {
    return Object.prototype.toString.call(value);
  }
}

function formatConsoleArgument(value) {
  if (value instanceof Error) {
    return truncate(formatError(value), MAX_ARGUMENT_LENGTH);
  }
  if (typeof value === "string") {
    return truncate(value, MAX_ARGUMENT_LENGTH);
  }
  if (value === undefined) {
    return "undefined";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "bigint") {
    return `${value.toString()}n`;
  }
  if (typeof value === "symbol") {
    return String(value);
  }
  if (typeof value === "function") {
    return `[Function ${value.name || "anonymous"}]`;
  }
  return truncate(formatObject(value), MAX_ARGUMENT_LENGTH);
}

function notifyListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (_) {}
  });
}

function copyEvent(event) {
  return {
    ...event,
    args: [...(event.args || [])]
  };
}

function normalizeStoredEvent(raw, index) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const level = raw.level === "error" ? "error" : raw.level === "info" ? "info" : "warn";
  const timestamp = Number.isFinite(Number(raw.timestamp)) ? Number(raw.timestamp) : Date.now();
  const args = Array.isArray(raw.args)
    ? raw.args.map((value) => truncate(String(value ?? ""), MAX_ARGUMENT_LENGTH))
    : [truncate(String(raw.message ?? ""), MAX_ARGUMENT_LENGTH)];
  const message = truncate(args.join(" ") || String(raw.message || ""), MAX_MESSAGE_LENGTH);
  if (!message) {
    return null;
  }
  return {
    id: `previous-${index + 1}`,
    level,
    timestamp,
    isoTime: typeof raw.isoTime === "string" ? raw.isoTime : new Date(timestamp).toISOString(),
    args,
    message,
    source: raw.source === "service" ? "service" : "app",
    previous: true,
    ...(raw.tag ? { tag: String(raw.tag).slice(0, 80) } : {})
  };
}

function loadPreviousSession() {
  const store = storage();
  if (!store) {
    return;
  }
  try {
    const raw = store.getItem(PREVIOUS_SESSION_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw);
    const entries = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.entries)
        ? parsed.entries
        : [];
    previousEvents = entries.map(normalizeStoredEvent).filter(Boolean).slice(-MAX_PREVIOUS_EVENTS);
    store.removeItem(PREVIOUS_SESSION_KEY);
  } catch (_) {
    previousEvents = [];
  }
}

function persistPreviousSession() {
  const store = storage();
  if (!store) {
    return;
  }
  const entries = events
    .filter(
      (event) => (event.level === "warn" || event.level === "error") && event.source !== "service"
    )
    .slice(-MAX_PREVIOUS_EVENTS)
    .map((event) => ({
      level: event.level,
      timestamp: event.timestamp,
      isoTime: event.isoTime,
      source: event.source || "app",
      args: event.args,
      message: event.message
    }));
  try {
    store.setItem(PREVIOUS_SESSION_KEY, JSON.stringify({ at: Date.now(), entries }));
  } catch (_) {
    // A full storage must never affect the app.
  }
}

function schedulePreviousPersist() {
  if (persistTimer || !storage()) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistPreviousSession();
  }, 1000);
  persistTimer.unref?.();
}

export function flushConsoleDebugPreviousSession() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistPreviousSession();
}

function captureConsoleEvent(level, args, meta = {}) {
  const timestamp = Date.now();
  const formattedArgs = Array.prototype.slice.call(args || []).map(formatConsoleArgument);
  const source = meta.source === "service" ? "service" : "app";
  const event = {
    id: nextEventId++,
    level,
    timestamp,
    isoTime: new Date(timestamp).toISOString(),
    args: formattedArgs,
    message: truncate(formattedArgs.join(" "), MAX_MESSAGE_LENGTH),
    source
  };
  events.push(event);
  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
  if (source === "app" && (level === "warn" || level === "error")) {
    schedulePreviousPersist();
  }
  notifyListeners();
  return event;
}

function addExternalEntry(
  entry,
  { source = "service", keyPrefix = "external", previous = false } = {}
) {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  const key = `${previous ? "prev" : "cur"}:${keyPrefix}:${entry.id ?? ""}:${
    entry.isoTime || entry.timestamp || ""
  }:${entry.level || ""}:${String(entry.message || "").slice(0, 160)}`;
  if (seenExternalKeys.has(key)) {
    return false;
  }
  seenExternalKeys.add(key);
  if (seenExternalKeys.size > 1000) {
    seenExternalKeys.delete(seenExternalKeys.values().next().value);
  }
  const level = entry.level === "error" ? "error" : entry.level === "info" ? "info" : "warn";
  const timestamp = Number.isFinite(Number(entry.timestamp)) ? Number(entry.timestamp) : Date.now();
  const args =
    Array.isArray(entry.args) && entry.args.length
      ? entry.args.map((value) => truncate(String(value ?? ""), MAX_ARGUMENT_LENGTH))
      : [truncate(String(entry.message ?? ""), MAX_ARGUMENT_LENGTH)];
  const message = truncate(args.join(" ") || String(entry.message || ""), MAX_MESSAGE_LENGTH);
  if (!message) {
    return false;
  }
  const event = {
    id: previous ? `previous-${key}` : `external-${key}`,
    level,
    timestamp,
    isoTime: typeof entry.isoTime === "string" ? entry.isoTime : new Date(timestamp).toISOString(),
    args,
    message,
    source: source === "service" || entry.source === "service" ? "service" : "app",
    ...(entry.tag ? { tag: String(entry.tag).slice(0, 80) } : {}),
    ...(previous || entry.previous === true ? { previous: true } : {})
  };
  if (previous) {
    previousEvents.push(event);
    if (previousEvents.length > MAX_PREVIOUS_EVENTS) {
      previousEvents.shift();
    }
    return true;
  }
  events.push(event);
  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
  notifyListeners();
  return true;
}

export function ingestConsoleDebugEvents(entries, options = {}) {
  if (!Array.isArray(entries) || !entries.length) {
    return 0;
  }
  let added = 0;
  entries.forEach((entry) => {
    if (addExternalEntry(entry, options)) {
      added += 1;
    }
  });
  return added;
}

function installGlobalErrorCapture() {
  if (typeof globalThis.addEventListener !== "function") {
    return;
  }
  globalThis.addEventListener(
    "error",
    (event) => {
      const target = event?.target;
      if (target && target !== globalThis && target !== globalThis.window && target.tagName) {
        const tag = String(target.tagName || "").toLowerCase();
        const src = target.currentSrc || target.src || target.href || "";
        captureConsoleEvent("error", [`Failed to load <${tag}> ${src}`]);
        return;
      }
      const message = String(event?.message || "Script error");
      const where = event?.filename
        ? ` (${event.filename}:${Number(event.lineno || 0)}:${Number(event.colno || 0)})`
        : "";
      const stack = event?.error?.stack ? `\n${event.error.stack}` : "";
      captureConsoleEvent("error", [`Uncaught ${message}${where}${stack}`]);
    },
    true
  );
  globalThis.addEventListener("unhandledrejection", (event) => {
    const reason = event?.reason;
    const text = reason instanceof Error ? formatError(reason) : formatConsoleArgument(reason);
    captureConsoleEvent("error", [`Unhandled rejection: ${text}`]);
  });
  const flush = () => flushConsoleDebugPreviousSession();
  globalThis.addEventListener("pagehide", flush);
  globalThis.addEventListener("beforeunload", flush);
}

export function installConsoleDebugBuffer() {
  if (installed) {
    return;
  }
  const consoleRef = globalThis.console;
  if (!consoleRef) {
    return;
  }
  installed = true;
  originalWarn = typeof consoleRef.warn === "function" ? consoleRef.warn : function () {};
  originalError = typeof consoleRef.error === "function" ? consoleRef.error : function () {};
  originalInfo = typeof consoleRef.info === "function" ? consoleRef.info : function () {};

  consoleRef.warn = function (...args) {
    captureConsoleEvent("warn", args);
    return originalWarn.apply(this, args);
  };

  consoleRef.error = function (...args) {
    captureConsoleEvent("error", args);
    return originalError.apply(this, args);
  };

  consoleRef.info = function (...args) {
    // The Tizen diagnostics toggle also covers AVPlay seek and source
    // diagnostics, so capture those families. Buffering-progress lines stay
    // out: they are emitted per percent and would push the useful events out
    // of the buffer.
    const isTizenAvPlayDiagnostic =
      globalThis.__NUVIO_DEBUG_TIZEN_AVPLAY__ === true &&
      typeof args[0] === "string" &&
      (args[0].startsWith("Tizen AVPlay subtitle") ||
        args[0].startsWith("Tizen AVPlay seek") ||
        args[0].startsWith("Tizen AVPlay source"));
    if (isTizenAvPlayDiagnostic) {
      captureConsoleEvent("info", args);
    }
    return originalInfo.apply(this, args);
  };
  installGlobalErrorCapture();
}

export function getConsoleDebugEvents() {
  return events.map(copyEvent);
}

export function getPreviousConsoleDebugEvents() {
  return previousEvents.map(copyEvent);
}

export function subscribeToConsoleDebugEvents(listener) {
  if (typeof listener !== "function") {
    return () => {};
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

loadPreviousSession();
installConsoleDebugBuffer();
