// Same limit as the network service of the other TVs.
const MAX_ACTIVE_REQUESTS = 10;
// The address the phone setup pages use for that service. Requests to it are
// answered by the native shell (see vegaFetch.js).
const SERVICE_PORT = 2711;
export const VEGA_SERVICE_URL = `http://127.0.0.1:${SERVICE_PORT}`;

// The WebView enforces CORS and forbidden headers, so plugin requests run in the
// native shell (vega/src/pluginFetch.ts) and come back through injectJavaScript.
const pending = new Map();

function bridge() {
  return typeof globalThis.ReactNativeWebView?.postMessage === "function"
    ? globalThis.ReactNativeWebView
    : null;
}

function post(message) {
  bridge()?.postMessage(JSON.stringify(message));
}

// Plugins may read the response as text or as bytes, so return both.
function withText(result) {
  if (typeof result.bodyBase64 !== "string") return result;
  const bytes = Uint8Array.from(atob(result.bodyBase64), (char) => char.charCodeAt(0));
  const charset = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(result.headers?.["content-type"] || "");
  let decoder;
  try {
    decoder = new TextDecoder(charset?.[1] || "utf-8");
  } catch (_) {
    decoder = new TextDecoder();
  }
  return { ...result, body: decoder.decode(bytes) };
}

function settle(id, error, result) {
  const entry = pending.get(id);
  if (!entry) return;
  pending.delete(id);
  clearTimeout(entry.timer);
  entry.signal?.removeEventListener?.("abort", entry.abort);
  if (error) entry.reject(error);
  else entry.resolve(result);
}

function abortRequest(id, reason) {
  if (!pending.has(id)) return;
  post({ type: "plugin-cancel", id });
  settle(id, new Error(reason));
}

let workerPromise = null;

// file:// pages cannot start a Worker from a packaged file. The staged script
// publishes the worker as a Blob URL; it loads only when a plugin runs.
export function prepareVegaPluginWorker() {
  if (globalThis.__NUVIO_PLUGIN_WORKER_URL__) return Promise.resolve();
  workerPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "assets/runtime/plugin-worker-blob.js";
    script.onload = script.onerror = () => {
      script.remove();
      if (globalThis.__NUVIO_PLUGIN_WORKER_URL__) resolve();
      else {
        workerPromise = null;
        reject(new Error("Missing packaged plugin worker"));
      }
    };
    document.head.appendChild(script);
  });
  return workerPromise;
}

export const VegaPluginService = {
  async health() {
    if (!bridge()) throw new Error("Vega native bridge unavailable");
    return {
      returnValue: true,
      protocolVersion: 1,
      serviceVersion: 1,
      runtimeVersion: "nuvio-plugin-network/1",
      quickjsVersion: "quickjs-emscripten/0.32.0 (app-worker)",
      workerSupport: typeof Worker === "function",
      maxConcurrency: MAX_ACTIVE_REQUESTS,
      memoryTier: "bounded",
      jsPluginCapability: true,
      networkBoundary: true,
      port: SERVICE_PORT
    };
  },

  fetch(payload, { timeoutMs = 30000, signal } = {}) {
    if (!bridge()) return Promise.reject(new Error("Vega native bridge unavailable"));
    if (signal?.aborted) return Promise.reject(new Error("Plugin request cancelled"));
    globalThis.__NUVIO_VEGA_PLUGIN_REPLY__ = (id, result) => settle(id, null, withText(result));
    const id = payload.requestId;
    return new Promise((resolve, reject) => {
      const abort = () => abortRequest(id, "Plugin request cancelled");
      const timer = setTimeout(() => abortRequest(id, "Plugin request timed out"), timeoutMs);
      pending.set(id, { resolve, reject, timer, signal, abort });
      signal?.addEventListener?.("abort", abort, { once: true });
      post({ type: "plugin-fetch", id, payload });
    });
  },

  cancel({ requestId }) {
    abortRequest(requestId, "Plugin request cancelled");
    return Promise.resolve(true);
  },

  clearCache() {
    return Promise.resolve(true);
  }
};
