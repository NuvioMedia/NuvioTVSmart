import { LocalStore } from "../storage/localStore.js";
import { UsenetSettingsStore } from "../../data/local/usenetSettingsStore.js";

// Android TV's UsenetStartupDiagnostics report, with the timings Smart can measure:
// resolve, the engine's /nzb/create answer, the handoff to the player and the first
// frame. Engine-internal marks are absent and show as "—" in settings.
const STORE_KEY = "usenetStartupDiagnostics";
const MAX_TRACES = 4;

let traces = new Map();
let latest = LocalStore.get(STORE_KEY, null);
let revision = 0;
const listeners = new Set();

function notify() {
  revision += 1;
  listeners.forEach((listener) => {
    try {
      listener(revision);
    } catch (_) {
      // A settings screen that went away must not stop diagnostics.
    }
  });
}

function begin() {
  const settings = UsenetSettingsStore.get() || {};
  return {
    fastMkvStartup: Boolean(settings.fastMkvStartup),
    fastNzbFetch: settings.fastNzbFetch !== false,
    recordedAtMs: Date.now(),
    startedAtMs: Date.now(),
    marksMs: {},
    engine: {},
    finished: false
  };
}

function markTrace(trace, name) {
  if (!trace || trace.finished || !name || trace.marksMs[name] != null) return;
  trace.marksMs[name] = Math.max(0, Date.now() - trace.startedAtMs);
}

function bind(url, trace) {
  if (!url || !trace) return;
  traces.set(String(url), trace);
  while (traces.size > MAX_TRACES) traces.delete(traces.keys().next().value);
}

export const UsenetStartupDiagnostics = {
  get revision() {
    return revision;
  },
  begin,
  mark(trace, name) {
    markTrace(trace, name);
  },
  bind,
  markUrl(url, name) {
    markTrace(url ? traces.get(String(url)) : null, name);
  },
  complete(url, engine = null) {
    const key = String(url || "");
    const trace = traces.get(key);
    if (!trace || trace.finished || trace.marksMs.first_frame == null) return null;
    if (engine && typeof engine === "object") trace.engine = engine;
    trace.finished = true;
    const report = {
      fastMkvStartup: trace.fastMkvStartup,
      fastNzbFetch: trace.fastNzbFetch,
      recordedAtMs: trace.recordedAtMs,
      marksMs: { ...trace.marksMs },
      engine: trace.engine || {}
    };
    latest = report;
    traces.delete(key);
    LocalStore.set(STORE_KEY, report);
    notify();
    return report;
  },
  latest() {
    return latest;
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  clear() {
    traces = new Map();
    latest = null;
    LocalStore.remove(STORE_KEY);
    notify();
  }
};
