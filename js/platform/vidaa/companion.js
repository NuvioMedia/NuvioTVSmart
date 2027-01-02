import { withRequestTimeout } from "../../core/network/requestTimeout.js";

let sessionRenewal = null;

function vidaaError(message, errorCode, status) {
  const error = new Error(message);
  error.errorCode = errorCode;
  error.errorText = message;
  error.status = status;
  return error;
}

function renewVidaaSession(previous) {
  if (globalThis.__NUVIO_VIDAA_SESSION__ !== previous) return Promise.resolve();
  if (!sessionRenewal) {
    sessionRenewal = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch("/", {
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal: controller.signal
        });
        if (
          !response.ok ||
          response.redirected ||
          !response.url ||
          new URL(response.url).origin !== globalThis.location.origin ||
          !/^text\/html/i.test(response.headers.get("content-type") || "")
        ) {
          throw vidaaError(
            "VIDAA session unavailable",
            "VIDAA_SESSION_REFRESH_FAILED",
            response.status
          );
        }
        const html = await response.text();
        const match = /window\.__NUVIO_VIDAA_SESSION__="([0-9a-f]{64})"/.exec(html);
        if (!match || match[1] === previous) {
          throw vidaaError("VIDAA session expired", "VIDAA_SESSION_STALE", 403);
        }
        if (globalThis.__NUVIO_VIDAA_SESSION__ === previous) {
          globalThis.__NUVIO_VIDAA_SESSION__ = match[1];
        }
      } finally {
        clearTimeout(timer);
      }
    })().finally(() => {
      sessionRenewal = null;
    });
  }
  return sessionRenewal;
}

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
      let retried = false;
      for (;;) {
        const session = globalThis.__NUVIO_VIDAA_SESSION__;
        const response = await fetch("/_vidaa/rpc", {
          method: "POST",
          cache: "no-store",
          credentials: "omit",
          signal: abortSignal,
          headers: {
            "Content-Type": "application/json",
            "X-Nuvio-Session": session
          },
          body: JSON.stringify({ method, parameters })
        });
        const raw = await response.text();
        let payload = null;
        try {
          payload = JSON.parse(raw);
        } catch (_) {}
        if (!retried && response.status === 403 && payload?.errorCode === "VIDAA_SESSION_EXPIRED") {
          retried = true;
          await renewVidaaSession(session);
          continue;
        }
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw vidaaError(
            `VIDAA HTTP ${response.status} ${raw.trim() ? "invalid JSON" : "empty response"}`,
            `VIDAA_HTTP_${response.status}`,
            response.status
          );
        }
        if (!response.ok || payload.returnValue === false) {
          const error = new Error(payload.errorText || "VIDAA request failed");
          throw Object.assign(error, {
            errorCode: payload.errorCode,
            errorText: error.message,
            status: response.status
          });
        }
        return { serviceId: "vidaa", payload };
      }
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

const VIDAA_DEBRID_PROXY_HOSTS = new Set([
  "api.torbox.app",
  "www.premiumize.me",
  "api.real-debrid.com"
]);

function isVidaaDebridProxyUrl(url) {
  try {
    const parsed = new URL(String(url || "").trim());
    return (
      parsed.protocol === "https:" && VIDAA_DEBRID_PROXY_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch (_) {
    return false;
  }
}

function headersToObject(headers) {
  const result = {};
  if (!headers) return result;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    headers.forEach((value, name) => {
      result[name] = value;
    });
    return result;
  }
  if (Array.isArray(headers)) {
    headers.forEach(([name, value]) => {
      if (name != null) result[String(name)] = String(value);
    });
    return result;
  }
  Object.entries(headers).forEach(([name, value]) => {
    if (value != null) result[name] = String(value);
  });
  return result;
}

function hasHeader(headers, name) {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

function setHeaderIfMissing(headers, name, value) {
  if (!hasHeader(headers, name)) headers[name] = value;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function prepareVidaaProxyRequestBody(body, headers) {
  if (body == null) return { headers };
  if (typeof body === "string") return { headers, bodyKind: "text", body };
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    setHeaderIfMissing(headers, "Content-Type", "application/x-www-form-urlencoded;charset=UTF-8");
    return { headers, bodyKind: "text", body: body.toString() };
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const boundary =
      "----NuvioVidaaForm" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const encoder = new TextEncoder();
    const chunks = [];
    for (const [name, value] of body.entries()) {
      const escapedName = String(name).replace(/"/g, "%22");
      if (typeof value === "string") {
        chunks.push(
          encoder.encode(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapedName}"\r\n\r\n${value}\r\n`
          )
        );
      } else if (typeof Blob !== "undefined" && value instanceof Blob) {
        const filename = String(value.name || "blob").replace(/"/g, "%22");
        chunks.push(
          encoder.encode(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapedName}"; filename="${filename}"\r\nContent-Type: ${value.type || "application/octet-stream"}\r\n\r\n`
          )
        );
        chunks.push(new Uint8Array(await value.arrayBuffer()));
        chunks.push(encoder.encode("\r\n"));
      } else {
        chunks.push(
          encoder.encode(
            `--${boundary}\r\nContent-Disposition: form-data; name="${escapedName}"\r\n\r\n${String(value)}\r\n`
          )
        );
      }
    }
    chunks.push(encoder.encode(`--${boundary}--\r\n`));
    const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const bytes = new Uint8Array(size);
    let offset = 0;
    chunks.forEach((chunk) => {
      bytes.set(chunk, offset);
      offset += chunk.length;
    });
    setHeaderIfMissing(headers, "Content-Type", `multipart/form-data; boundary=${boundary}`);
    return { headers, bodyKind: "base64", bodyBase64: bytesToBase64(bytes) };
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    setHeaderIfMissing(headers, "Content-Type", body.type || "application/octet-stream");
    return {
      headers,
      bodyKind: "base64",
      bodyBase64: bytesToBase64(new Uint8Array(await body.arrayBuffer()))
    };
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    const bytes =
      body instanceof ArrayBuffer
        ? new Uint8Array(body)
        : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    return { headers, bodyKind: "base64", bodyBase64: bytesToBase64(bytes) };
  }
  return null;
}

// TorBox/Premiumize/Real-Debrid APIs do not allow the loopback origin in
// CORS, so authenticated debrid calls go through the same-origin VIDAA service.
export async function fetchViaVidaaDebridProxy(url, fetchOptions = {}) {
  if (!hasVidaaRuntime() || !isVidaaDebridProxyUrl(url)) return null;
  const headers = headersToObject(fetchOptions.headers);
  const prepared = await prepareVidaaProxyRequestBody(fetchOptions.body, headers).catch(() => null);
  if (!prepared) return null;
  const parameters = {
    url: String(url),
    method: String(fetchOptions.method || "GET").toUpperCase(),
    headers: prepared.headers,
    responseEncoding: "base64",
    maxResponseBytes: 5 * 1024 * 1024
  };
  if (prepared.bodyKind === "text") {
    parameters.body = prepared.body;
    parameters.bodyKind = "text";
  } else if (prepared.bodyKind === "base64") {
    parameters.bodyBase64 = prepared.bodyBase64;
    parameters.bodyKind = "base64";
  }
  const result = await requestVidaaService({
    method: "pluginFetch",
    parameters,
    timeoutMs: 35000,
    signal: fetchOptions.signal
  })
    .then((response) => response.payload)
    .catch(() => null);
  const status = Number(result?.status || 0);
  if (!result || status < 100 || status > 599) return null;
  const responseHeaders = {};
  if (result.headers && typeof result.headers === "object") {
    for (const [name, value] of Object.entries(result.headers)) {
      if (
        /^(?:content-length|content-encoding|transfer-encoding|connection|set-cookie)$/i.test(name)
      )
        continue;
      responseHeaders[name] = value;
    }
  }
  const body = [204, 205, 304].includes(status) ? null : base64ToBytes(result.bodyBase64);
  return new Response(body, {
    status,
    statusText: String(result.statusText || ""),
    headers: responseHeaders
  });
}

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
