import { requestVegaCompanionService } from "./vegaCompanionService.js";
import { VegaPluginService, VEGA_SERVICE_URL } from "./vegaPluginService.js";

// Samsung and LG let packaged apps read any origin; the Vega WebView enforces
// CORS, which Real-Debrid, TorBox and some add-ons do not allow. Reads that the
// browser blocks are repeated through the native shell, and writes go there at
// once so that a blocked answer cannot make the page send them twice.
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const nativeOrigins = new Set();
let sequence = 0;

async function nativeFetch(url, init, method) {
  const body = init.body == null ? "" : String(init.body);
  const headers = Object.fromEntries(new Headers(init.headers || {}));
  if (init.body instanceof URLSearchParams && !headers["content-type"]) {
    headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";
  }
  let result;
  try {
    result = await VegaPluginService.fetch(
      {
        requestId: `page-${(sequence += 1)}`,
        url,
        method,
        headers,
        bodyKind: body ? "text" : "none",
        body,
        maxResponseBytes: MAX_RESPONSE_BYTES
      },
      { timeoutMs: 60000, signal: init.signal }
    );
  } catch (error) {
    if (init.signal?.aborted) throw new DOMException("Request aborted", "AbortError");
    throw new TypeError(error.message, { cause: error });
  }
  if (!result.status || result.truncated) throw new TypeError("Failed to fetch");
  const empty = [204, 205, 304].includes(result.status) || method === "HEAD";
  const bytes = Uint8Array.from(atob(result.bodyBase64 || ""), (char) => char.charCodeAt(0));
  const response = new Response(empty ? null : bytes, {
    status: result.status,
    headers: result.headers
  });
  Object.defineProperty(response, "url", { value: result.url || url });
  return response;
}

// The local service of the other TVs, whose phone pages the shell runs.
async function fetchLocalService(url, init) {
  const { payload } = await requestVegaCompanionService({
    method: "phoneService",
    parameters: { route: new URL(url).pathname, payload: JSON.parse(init.body || "{}") }
  });
  return new Response(JSON.stringify(payload.json), {
    status: payload.status,
    headers: { "content-type": "application/json" }
  });
}

// file:// pages cannot fetch packaged files either; scripts/stage-vega.mjs wraps
// the ones the app fetches in a script.
function fetchPackagedFile(path) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${path}.js`;
    script.onload = script.onerror = () => {
      script.remove();
      if (!script.base64) return reject(new TypeError(`Missing packaged file: ${path}`));
      resolve(new Response(Uint8Array.from(atob(script.base64), (char) => char.charCodeAt(0))));
    };
    document.head.appendChild(script);
  });
}

export function installVegaFetch(scope = globalThis) {
  const webFetch = scope.fetch.bind(scope);
  scope.fetch = async (input, init = {}) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : "";
    if (url.startsWith("assets/")) return fetchPackagedFile(url);
    if (url.startsWith(`${VEGA_SERVICE_URL}/`)) return fetchLocalService(url, init);
    // The shell's own media servers admit the page.
    if (url.startsWith("http://127.0.0.1:")) return webFetch(input, init);
    const bodySupported =
      init.body == null || typeof init.body === "string" || init.body instanceof URLSearchParams;
    if (!/^https?:\/\//i.test(url) || !bodySupported) return webFetch(input, init);
    const { origin } = new URL(url);
    const method = String(init.method || "GET").toUpperCase();
    const read = method === "GET" || method === "HEAD";
    if (read && !nativeOrigins.has(origin)) {
      try {
        return await webFetch(input, init);
      } catch (error) {
        if (init.signal?.aborted || error?.name === "AbortError") throw error;
        const response = await nativeFetch(url, init, method);
        nativeOrigins.add(origin);
        return response;
      }
    }
    return nativeFetch(url, init, method);
  };
}
