import { withRequestTimeout } from "../../core/network/requestTimeout.js";

export function hasVidaaRuntime() {
  return (
    globalThis.__NUVIO_PLATFORM__ === "vidaa" &&
    globalThis.location?.hostname === "127.0.0.1" &&
    typeof globalThis.__NUVIO_VIDAA_SESSION__ === "string" &&
    globalThis.__NUVIO_VIDAA_SESSION__.length === 64
  );
}

export async function requestVidaaService({ method, parameters = {}, timeoutMs = 30000, signal }) {
  if (!hasVidaaRuntime()) throw new Error("VIDAA runtime unavailable");
  return withRequestTimeout(
    async (abortSignal) => {
      const response = await fetch("/_vidaa/rpc", {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        signal: abortSignal,
        headers: {
          "Content-Type": "application/json",
          "X-Nuvio-Session": globalThis.__NUVIO_VIDAA_SESSION__
        },
        body: JSON.stringify({ method, parameters })
      });
      const payload = await response.json();
      if (!response.ok || payload.returnValue === false) {
        const error = new Error(payload.errorText || "VIDAA request failed");
        throw Object.assign(error, { errorCode: payload.errorCode, errorText: error.message });
      }
      return { serviceId: "vidaa", payload };
    },
    timeoutMs,
    signal
  );
}

async function call(method, parameters, options = {}) {
  return (await requestVidaaService({ method, parameters, ...options })).payload;
}

export const VidaaPluginService = {
  async health() {
    const health = await call("health");
    return {
      ...health,
      workerSupport: typeof Worker === "function" && typeof WebAssembly === "object"
    };
  },
  capabilities() {
    return this.health();
  },
  diagnostics() {
    return call("diagnostics");
  },
  fetch(request, options) {
    return call("pluginFetch", request, options);
  },
  cancel({ requestId }) {
    return call("cancel", { requestId }).then((result) => result.cancelled);
  },
  clearCache() {
    return call("clearCache").then((result) => result.cleared);
  }
};

export const VidaaPlaybackProxy = {
  requiresProxy(url, headers = {}) {
    return (
      /^https?:\/\//i.test(url) &&
      !url.startsWith(globalThis.location.origin + "/") &&
      (Object.keys(headers || {}).length > 0 || /\.(m3u8|mpd)(?:[?#]|$)/i.test(url))
    );
  },
  async resolve(url, headers = {}) {
    if (!this.requiresProxy(url, headers)) return { status: "not-required", url, proxied: false };
    let payload;
    try {
      payload = await call("media", { url, headers });
    } catch (error) {
      return { status: "unavailable", url, proxied: false, detail: error.message };
    }
    return {
      status: "success",
      proxied: true,
      url: payload.url,
      baseUrl: globalThis.location.origin,
      headerNames: Object.keys(headers || {})
    };
  }
};

// Retry only reads that failed before the browser received an HTTP response.
// Never repeat a mutation or a request cancelled by the caller.
export async function fetchVidaaRead(url, init) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (
      !hasVidaaRuntime() ||
      init.signal?.aborted ||
      (init.method || "GET") !== "GET" ||
      !/^https?:\/\//i.test(url) ||
      url.startsWith(globalThis.location.origin + "/")
    )
      throw error;
    const result = await call(
      "pluginFetch",
      {
        url,
        method: "GET",
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        responseEncoding: "base64",
        maxResponseBytes: 5 * 1024 * 1024
      },
      { signal: init.signal }
    );
    if (result.truncated) throw error;
    const bytes = Uint8Array.from(atob(result.bodyBase64), (c) => c.charCodeAt(0));
    return new Response([204, 205, 304].includes(result.status) ? null : bytes, {
      status: result.status,
      headers: result.headers
    });
  }
}
