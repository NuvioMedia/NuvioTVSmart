/* global __NUVIO_APP_VERSION__, __NUVIO_DIAGNOSTICS__ */
import { ServerConfigurationStore } from "../../data/local/serverConfigurationStore.js";
import { getBootTimings } from "./bootTiming.js";
import { getConsoleDebugEvents, subscribeToConsoleDebugEvents } from "./consoleDebugBuffer.js";
import { estimateDecodedImageBytes, formatMegabytes } from "./diagnosticsMetrics.js";

// A diagnostic build logs a heartbeat plus memory/network samples so a renderer
// stall or a reboot leaves evidence outside the app's own crash. The normal
// build ships this file inert: __NUVIO_DIAGNOSTICS__ is false.
const STORAGE_KEY = "nuvio.diag.log";
const FORCE_KEY = "nuvio.debug.diagnostics";
const MAX_LINES = 240;
const HEARTBEAT_MS = 1000;
const METRICS_MS = 5000;
const NET_PROBE_MS = 10000;
const FLUSH_MS = 10000;
const TAIL_MS = 60000;
const TAIL_LINES = 40;
const GAP_MS = 2000;
const NET_TIMEOUT_MS = 8000;

const APP_VERSION = typeof __NUVIO_APP_VERSION__ !== "undefined" ? __NUVIO_APP_VERSION__ : "?";
const DEFINE_ENABLED =
  typeof __NUVIO_DIAGNOSTICS__ !== "undefined" && __NUVIO_DIAGNOSTICS__ === true;

let started = false;
let listenersInstalled = false;
let heartbeatTimer = 0;
let metricsTimer = 0;
let netTimer = 0;
let flushTimer = 0;
let tailTimer = 0;
let echoTimers = [];
let rafId = 0;
let frames = 0;
let lastTickAt = 0;
let sequence = 0;
let lastConsoleId = 0;
let netInFlight = false;
let routeProvider = null;
let unsubscribeConsole = null;
let buffer = [];
let restoredTail = [];

function nowMs() {
  const perf = globalThis.performance;
  return perf && typeof perf.now === "function" ? perf.now() : Date.now();
}

function runtimeEnabled() {
  try {
    if (globalThis.localStorage?.getItem?.(FORCE_KEY) === "1") {
      return true;
    }
    return /[?&]diag=1(?:&|$)/i.test(String(globalThis.location?.search || ""));
  } catch (_) {
    return false;
  }
}

export function isLiveDiagnosticsEnabled() {
  return DEFINE_ENABLED || runtimeEnabled();
}

function readStorage(key) {
  try {
    return globalThis.localStorage?.getItem?.(key) || "";
  } catch (_) {
    return "";
  }
}

function backendUrl() {
  try {
    return String(ServerConfigurationStore.getActive()?.backendUrl || "").trim();
  } catch (_) {
    return "";
  }
}

function currentRoute() {
  try {
    return String(routeProvider?.() || "");
  } catch (_) {
    return "";
  }
}

function heap() {
  const memory = globalThis.performance?.memory;
  if (!memory) {
    return "n/a";
  }
  return `${formatMegabytes(memory.usedJSHeapSize)}/${formatMegabytes(memory.jsHeapSizeLimit)}`;
}

function domCount() {
  return globalThis.document?.getElementsByTagName?.("*").length || 0;
}

function imageList() {
  return globalThis.document?.images || [];
}

function imagesMb() {
  return formatMegabytes(estimateDecodedImageBytes(imageList()));
}

function elementCount(tag) {
  return globalThis.document?.getElementsByTagName?.(tag).length || 0;
}

function record(message, { echo = true, flushNow = false } = {}) {
  const entry = `${new Date().toISOString()} #${++sequence} ${message}`;
  buffer.push(entry);
  if (buffer.length > MAX_LINES) {
    buffer.splice(0, buffer.length - MAX_LINES);
  }
  if (echo) {
    try {
      globalThis.console?.log?.(`[diag] ${entry}`);
    } catch (_) {
      // Logging must never break the app it is diagnosing.
    }
  }
  if (flushNow) {
    flush();
  }
}

function flush() {
  try {
    globalThis.localStorage?.setItem?.(STORAGE_KEY, buffer.join("\n"));
  } catch (_) {
    // Storage can be unavailable or full; the console copy still exists.
  }
}

function heartbeat() {
  const at = nowMs();
  const gap = Math.max(0, at - lastTickAt);
  lastTickAt = at;
  const frameCount = frames;
  frames = 0;
  const state = globalThis.document?.visibilityState || "unknown";
  const base = `hb t=${Math.round(at)} gap=${Math.round(gap)} frames=${frameCount} vis=${state} route=${currentRoute()} online=${globalThis.navigator?.onLine}`;
  if (gap > GAP_MS && state !== "hidden") {
    record(
      `!!! STALL ${base} heap=${heap()} dom=${domCount()} img=${imageList().length} imgMB=${imagesMb()}`,
      { flushNow: true }
    );
    return;
  }
  record(base);
}

function metrics() {
  record(
    `metrics dom=${domCount()} img=${imageList().length} imgMB=${imagesMb()} heap=${heap()} canvas=${elementCount("canvas")} video=${elementCount("video")}`
  );
}

function consoleLine(value) {
  try {
    globalThis.console?.log?.(value);
  } catch (_) {}
}

function echoLines(lines, tag) {
  lines.forEach((line) => consoleLine(`[diag] ${tag} ${line}`));
}

// The installer only captures the console. Reprint the recent tail so a late
// attach still receives the lines written before the inspector connected.
function dumpTail() {
  if (!buffer.length) {
    return;
  }
  const tail = buffer.slice(-TAIL_LINES);
  consoleLine(`[diag] tail ${tail.length}/${buffer.length}`);
  tail.forEach((line) => consoleLine(`[diag] tail ${line}`));
}

async function probeNetwork() {
  if (netInFlight || globalThis.document?.visibilityState === "hidden") {
    return;
  }
  const base = backendUrl();
  if (!base) {
    return;
  }
  netInFlight = true;
  const startedAt = nowMs();
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeoutId = setTimeout(() => controller?.abort(), NET_TIMEOUT_MS);
  try {
    await fetch(`${base.replace(/\/+$/, "")}/auth/v1/health`, {
      mode: "no-cors",
      cache: "no-store",
      signal: controller?.signal
    });
    record(`net ok ms=${Math.round(nowMs() - startedAt)} online=${globalThis.navigator?.onLine}`);
  } catch (error) {
    record(
      `net FAIL ms=${Math.round(nowMs() - startedAt)} name=${error?.name || "?"} msg=${String(error?.message || error).slice(0, 120)} online=${globalThis.navigator?.onLine}`,
      { flushNow: true }
    );
  } finally {
    clearTimeout(timeoutId);
    netInFlight = false;
  }
}

function frame() {
  frames += 1;
  rafId = globalThis.requestAnimationFrame?.(frame) || 0;
}

function drainConsoleEvents() {
  const events = getConsoleDebugEvents();
  const first = Math.max(0, events.length - 40);
  for (let index = first; index < events.length; index += 1) {
    const event = events[index];
    if (!event || event.id <= lastConsoleId) {
      continue;
    }
    lastConsoleId = event.id;
    // The app already printed these; keep a bounded copy for the post-reboot dump.
    record(`[${event.level}] ${event.message}`, { echo: false });
  }
}

function installListeners() {
  if (listenersInstalled) {
    return;
  }
  listenersInstalled = true;
  const target = globalThis;
  const doc = target.document;
  doc?.addEventListener?.("visibilitychange", () => {
    record(`visibility=${doc.visibilityState}`, { flushNow: true });
    if (doc.visibilityState === "visible") {
      void probeNetwork();
    }
  });
  doc?.addEventListener?.("DOMContentLoaded", () => {
    record("dom ready", { flushNow: true });
  });
  doc?.addEventListener?.("nuvio:beforeExitApp", () => {
    record("event beforeExitApp", { flushNow: true });
  });
  target.addEventListener?.("pagehide", () => {
    record("pagehide", { flushNow: true });
  });
  target.addEventListener?.("pageshow", () => record("pageshow"));
  target.addEventListener?.("online", () => {
    record("online", { flushNow: true });
    void probeNetwork();
  });
  target.addEventListener?.("offline", () => record("offline", { flushNow: true }));
  target.addEventListener?.(
    "webOSRelaunch",
    () => {
      record("event webOSRelaunch", { flushNow: true });
      void probeNetwork();
    },
    true
  );
  target.addEventListener?.(
    "webOSLaunch",
    () => {
      record("event webOSLaunch", { flushNow: true });
      void probeNetwork();
    },
    true
  );
  target.addEventListener?.("freeze", () => record("event freeze", { flushNow: true }));
  target.addEventListener?.("resume", () => {
    record("event resume", { flushNow: true });
    void probeNetwork();
  });
  target.addEventListener?.("error", (event) => {
    record(`error ${event?.message || "?"} @ ${event?.filename || "?"}:${event?.lineno || 0}`, {
      flushNow: true
    });
  });
  target.addEventListener?.("unhandledrejection", (event) => {
    record(`unhandledrejection ${event?.reason?.stack || event?.reason || "?"}`, {
      flushNow: true
    });
  });
}

export function startLiveDiagnostics() {
  if (started || !isLiveDiagnosticsEnabled()) {
    return false;
  }
  started = true;
  try {
    const previous = globalThis.localStorage?.getItem?.(STORAGE_KEY);
    if (previous) {
      buffer = previous.split("\n").slice(-MAX_LINES);
      // Echo the tail so the next capture already contains what the inspector
      // lost when the previous session froze or the TV rebooted.
      restoredTail = buffer.slice(-60);
      echoLines(restoredTail, "prev");
    }
  } catch (_) {
    buffer = [];
  }
  record("=== session start ===");
  record(
    `boot v=${APP_VERSION} ua="${globalThis.navigator?.userAgent || ""}" dm=${globalThis.navigator?.deviceMemory ?? "?"} hc=${globalThis.navigator?.hardwareConcurrency ?? "?"} screen=${globalThis.screen?.width || 0}x${globalThis.screen?.height || 0} dpr=${globalThis.devicePixelRatio || 1} vis=${globalThis.document?.visibilityState || "unknown"}`
  );
  record(
    `boot online=${globalThis.navigator?.onLine} tier=${readStorage("nuvio.tvMeasuredTier") || "-"} force=${readStorage("nuvio.debug.forceTvTier") || "-"}`
  );
  record(
    `exit api webOSSystem.close=${typeof globalThis.webOSSystem?.close} webOS.platformBack=${typeof globalThis.webOS?.platformBack} window.close=${typeof globalThis.close}`
  );
  const timings = getBootTimings()
    .map((entry) => `${entry.name}@${entry.at}`)
    .join(",");
  if (timings) {
    record(`boot timings=${timings}`);
  }
  flush();

  const existing = getConsoleDebugEvents();
  lastConsoleId = existing.length ? existing[existing.length - 1].id : 0;
  unsubscribeConsole = subscribeToConsoleDebugEvents(drainConsoleEvents);
  installListeners();

  lastTickAt = nowMs();
  heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  metricsTimer = setInterval(metrics, METRICS_MS);
  netTimer = setInterval(probeNetwork, NET_PROBE_MS);
  flushTimer = setInterval(flush, FLUSH_MS);
  tailTimer = setInterval(dumpTail, TAIL_MS);
  if (restoredTail.length) {
    // The installer can attach a few seconds after it starts the app; repeat
    // the previous tail so a late attach still receives it.
    echoTimers = [10000, 30000, 60000].map((delay) =>
      setTimeout(() => echoLines(restoredTail, "prev"), delay)
    );
  }
  rafId = globalThis.requestAnimationFrame?.(frame) || 0;

  const api = {
    start: startLiveDiagnostics,
    stop,
    dump,
    clear,
    log(message) {
      const text = String(message || "").trim();
      if (text) {
        record(text);
      }
    },
    setRouteProvider(provider) {
      routeProvider = typeof provider === "function" ? provider : null;
    }
  };
  globalThis.__NUVIO_DIAG__ = api;
  return true;
}

function stop() {
  started = false;
  [heartbeatTimer, metricsTimer, netTimer, flushTimer, tailTimer].forEach((timerId) =>
    clearInterval(timerId)
  );
  heartbeatTimer = 0;
  metricsTimer = 0;
  netTimer = 0;
  flushTimer = 0;
  tailTimer = 0;
  echoTimers.forEach((timerId) => clearTimeout(timerId));
  echoTimers = [];
  if (rafId && typeof globalThis.cancelAnimationFrame === "function") {
    globalThis.cancelAnimationFrame(rafId);
  }
  rafId = 0;
  unsubscribeConsole?.();
  unsubscribeConsole = null;
  flush();
}

function dump() {
  const text = buffer.join("\n");
  try {
    for (let index = 0; index < buffer.length; index += 20) {
      globalThis.console?.log?.(
        `[diag] dump ${index}/${buffer.length}\n${buffer.slice(index, index + 20).join("\n")}`
      );
    }
  } catch (_) {
    // The returned string is still available to the caller.
  }
  return text;
}

function clear() {
  buffer = [];
  flush();
}
