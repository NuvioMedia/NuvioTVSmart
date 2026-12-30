import {
  getConsoleDebugEvents,
  getPreviousConsoleDebugEvents,
  subscribeToConsoleDebugEvents
} from "../../core/diagnostics/consoleDebugBuffer.js";
import { hasVidaaRuntime, requestVidaaService } from "./companion.js";

const FLUSH_DELAY_MS = 300;
const MAX_BATCH = 200;
let session = null;
const stateListeners = new Set();

function notifyShareState() {
  stateListeners.forEach((listener) => {
    try {
      listener();
    } catch (_) {}
  });
}

function serializeEvent(event, { previous = false } = {}) {
  const timestamp = Number.isFinite(Number(event?.timestamp))
    ? Number(event.timestamp)
    : Date.now();
  const message = String(
    event?.message || (Array.isArray(event?.args) ? event.args.join(" ") : "")
  ).slice(0, 16000);
  if (!message) {
    return null;
  }
  const level = event?.level === "error" ? "error" : event?.level === "info" ? "info" : "warn";
  return {
    timestamp,
    isoTime: typeof event?.isoTime === "string" ? event.isoTime : new Date(timestamp).toISOString(),
    level,
    source: "app",
    message,
    ...(previous ? { previous: true } : {})
  };
}

function appEntries(entries, options = {}) {
  return (Array.isArray(entries) ? entries : [])
    .filter((event) => event?.source !== "service")
    .map((event) => serializeEvent(event, options))
    .filter(Boolean);
}

function activeSession() {
  if (!session) {
    return null;
  }
  if (Date.now() >= Number(session.expiresAt || 0)) {
    stopVidaaLogShare({ notify: false });
    return null;
  }
  return session;
}

async function flushSession(current) {
  if (session !== current || current.sending || !current.queue.length) {
    return;
  }
  current.sending = true;
  const batch = current.queue.splice(0, MAX_BATCH);
  try {
    const { payload } = await requestVidaaService({
      method: "pushLogShareLogs",
      parameters: { logs: batch },
      timeoutMs: 5000
    });
    if (session === current && payload?.active === false) {
      stopVidaaLogShare({ notify: false });
    }
  } catch (_) {
    if (session === current) {
      stopVidaaLogShare({ notify: false });
    }
  } finally {
    current.sending = false;
    if (session === current && current.queue.length) {
      scheduleFlush(current);
    }
  }
}

function scheduleFlush(current) {
  if (current.flushTimer || !current.queue.length) {
    return;
  }
  current.flushTimer = setTimeout(() => {
    current.flushTimer = null;
    if (session === current) {
      void flushSession(current);
    }
  }, FLUSH_DELAY_MS);
  current.flushTimer.unref?.();
}

function queueEvents(current, events, options = {}) {
  const serialized = appEntries(events, options);
  if (!serialized.length) {
    return;
  }
  current.queue.push(...serialized);
  while (current.queue.length > 2000) {
    current.queue.shift();
  }
  scheduleFlush(current);
}

function collectNewAppEvents(current) {
  const all = getConsoleDebugEvents();
  let highest = current.lastEventId;
  const fresh = [];
  all.forEach((event) => {
    const id = Number(event?.id);
    if (Number.isFinite(id)) {
      highest = Math.max(highest, id);
    }
    if (Number.isFinite(id) && id > current.lastEventId && event?.source !== "service") {
      fresh.push(event);
    }
  });
  current.lastEventId = highest;
  return fresh;
}

export function getVidaaLogShareState() {
  const current = activeSession();
  if (!current) {
    return null;
  }
  return {
    code: current.code,
    port: current.port,
    address: current.address,
    expiresAt: current.expiresAt
  };
}

export function subscribeToVidaaLogShare(listener) {
  if (typeof listener !== "function") {
    return () => {};
  }
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

export async function startVidaaLogShare() {
  if (!hasVidaaRuntime()) {
    throw new Error("VIDAA runtime unavailable");
  }
  const existing = activeSession();
  if (existing) {
    return getVidaaLogShareState();
  }
  const logs = [
    ...appEntries(getPreviousConsoleDebugEvents(), { previous: true }),
    ...appEntries(getConsoleDebugEvents())
  ];
  const { payload } = await requestVidaaService({
    method: "startLogShare",
    parameters: { logs },
    timeoutMs: 15000
  });
  const lastEventId = getConsoleDebugEvents().reduce(
    (highest, event) => Math.max(highest, Number(event?.id) || 0),
    0
  );
  const current = {
    code: String(payload?.code || ""),
    port: Number(payload?.port || 0),
    address: String(payload?.address || ""),
    expiresAt: Number(payload?.expiresAt || Date.now() + 5 * 60 * 1000),
    lastEventId,
    queue: [],
    flushTimer: null,
    sending: false,
    unsubscribe: null,
    expiryTimer: null
  };
  if (!/^\d{6}$/.test(current.code) || !current.port) {
    throw new Error("Log sharing is unavailable");
  }
  current.unsubscribe = subscribeToConsoleDebugEvents(() => {
    if (session !== current) {
      return;
    }
    const fresh = collectNewAppEvents(current);
    if (fresh.length) {
      queueEvents(current, fresh);
    }
  });
  current.expiryTimer = setTimeout(
    () => stopVidaaLogShare({ notify: false }),
    Math.max(1000, current.expiresAt - Date.now())
  );
  current.expiryTimer.unref?.();
  session = current;
  notifyShareState();
  return getVidaaLogShareState();
}

export function stopVidaaLogShare({ notify = true } = {}) {
  const current = session;
  session = null;
  if (!current) {
    return;
  }
  clearTimeout(current.flushTimer);
  clearTimeout(current.expiryTimer);
  current.unsubscribe?.();
  if (notify && hasVidaaRuntime()) {
    void requestVidaaService({
      method: "stopLogShare",
      parameters: {},
      timeoutMs: 5000
    }).catch(() => {});
  }
  notifyShareState();
}
