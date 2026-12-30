import { XboxBridge } from "./xboxBridge.js";

// WebView2 enforces CORS on https://app.nuvio.local/. Debrid APIs (Real-Debrid,
// TorBox, AllDebrid, Premiumize), external subtitle servers, and some Stremio
// add-ons omit CORS headers. Reads blocked by CORS retry through the UWP native
// HTTP bridge (net.fetch) and remember that origin; writes go through net.fetch
// directly so a blocked response never causes duplicate mutations.
const nativeOrigins = new Set();

function base64ToUint8Array(base64) {
  const binary = atob(base64 || "");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function nativeFetch(url, init, method, bridge) {
  const body = init.body == null ? null : String(init.body);
  const headers = Object.fromEntries(new Headers(init.headers || {}));
  if (init.body instanceof URLSearchParams && !headers["content-type"]) {
    headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";
  }

  let result;
  try {
    result = await bridge.request(
      "net.fetch",
      {
        url,
        method,
        headers,
        body
      },
      { timeoutMs: 60000, signal: init.signal }
    );
  } catch (error) {
    if (init.signal?.aborted || error?.name === "AbortError") {
      throw new DOMException("Request aborted", "AbortError");
    }
    throw new TypeError(error?.message || "Failed to fetch", { cause: error });
  }

  if (!result || !result.status) {
    throw new TypeError("Failed to fetch");
  }
  const emptyBody = [204, 205, 304].includes(Number(result.status)) || method === "HEAD";
  const bytes = emptyBody ? null : base64ToUint8Array(result.bodyBase64);
  const response = new Response(bytes, {
    status: Number(result.status),
    headers: result.headers || {}
  });
  Object.defineProperty(response, "url", { value: result.url || url });
  return response;
}

export function clearXboxNativeFetchOriginsForTests() {
  nativeOrigins.clear();
}

export function installXboxFetch(scope = globalThis, bridge = XboxBridge) {
  if (!bridge.isAvailable(scope) || typeof scope.fetch !== "function") {
    return false;
  }
  const webFetch = scope.fetch.bind(scope);
  const appOrigin = scope.location?.origin || "https://app.nuvio.local";

  scope.fetch = async (input, init = {}) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : "";
    if (!/^https?:\/\//i.test(url)) {
      return webFetch(input, init);
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return webFetch(input, init);
    }
    if (parsed.origin === appOrigin) {
      return webFetch(input, init);
    }
    const bodySupported =
      init.body == null || typeof init.body === "string" || init.body instanceof URLSearchParams;
    if (!bodySupported) {
      return webFetch(input, init);
    }

    const method = String(init.method || "GET").toUpperCase();
    const isRead = method === "GET" || method === "HEAD";
    if (isRead && !nativeOrigins.has(parsed.origin)) {
      try {
        return await webFetch(input, init);
      } catch (error) {
        if (init.signal?.aborted || error?.name === "AbortError") {
          throw error;
        }
        const response = await nativeFetch(url, init, method, bridge);
        nativeOrigins.add(parsed.origin);
        return response;
      }
    }
    return nativeFetch(url, init, method, bridge);
  };
  return true;
}
