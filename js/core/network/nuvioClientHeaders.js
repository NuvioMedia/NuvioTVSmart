/* global __NUVIO_APP_VERSION__ */

// Smart TV fetch cannot set User-Agent (browser forbidden header), so addon and
// plugin requests carry the same identity in a custom header instead.
export const NUVIO_USER_AGENT = `NuvioTV/${
  typeof __NUVIO_APP_VERSION__ !== "undefined" ? __NUVIO_APP_VERSION__ : "0.0.0"
}`;

// A custom header triggers a CORS preflight. Remember origins that reject it so
// later requests skip the header instead of failing again.
const nuvioHeaderUnsupportedOrigins = new Set();

function originOf(url) {
  try {
    return new URL(String(url || "")).origin;
  } catch (_) {
    return "";
  }
}

export function shouldSendNuvioUserAgentHeader(url) {
  const origin = originOf(url);
  return Boolean(origin) && !nuvioHeaderUnsupportedOrigins.has(origin);
}

export function markNuvioUserAgentHeaderUnsupported(url) {
  const origin = originOf(url);
  if (origin) nuvioHeaderUnsupportedOrigins.add(origin);
}

export function withNuvioUserAgentHeader(headers = {}) {
  return { ...headers, "X-User-Agent": NUVIO_USER_AGENT };
}

export async function withNuvioUserAgentFallback(url, headers, request) {
  const baseHeaders = headers || {};
  if (!shouldSendNuvioUserAgentHeader(url)) return request(baseHeaders);
  try {
    return await request(withNuvioUserAgentHeader(baseHeaders));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    markNuvioUserAgentHeaderUnsupported(url);
    return request(baseHeaders);
  }
}
