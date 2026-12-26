/* global __NUVIO_APP_VERSION__ */
import { logSources, shortError } from "../diagnostics/sourceSearchLog.js";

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

// Test build for #2485: names the request without its URL, which can carry add-on keys.
function requestLabel(url) {
  const kind =
    String(url).match(/\/(manifest\.json|stream|meta|subtitles|catalog)\b/)?.[1] || "other";
  return `${originOf(url) === "https://torrentio.strem.fun" ? "Torrentio" : "add-on"} ${kind}`;
}

async function timedAttempt(label, run) {
  const startedAt = Date.now();
  try {
    const value = await run();
    logSources(`${label}: ok ${Date.now() - startedAt} ms`);
    return { value };
  } catch (error) {
    logSources(
      `${label}: ${error?.name} ${Date.now() - startedAt} ms status=${error?.status ?? "-"} ${shortError(error?.message)}`
    );
    return { error };
  }
}

// "Failed to fetch" covers both a dropped connection and an answer without CORS headers.
// The no-cors probe only resolves when the server answered, so together with a plain retry
// started at the same moment it tells the two apart.
async function retryAndProbe(url, baseHeaders, request, firstError) {
  const name = requestLabel(url);
  const [retry] = await Promise.all([
    timedAttempt(`${name} retry`, () => request(baseHeaders)),
    timedAttempt(`${name} probe`, () => fetch(url, { mode: "no-cors", credentials: "omit" }))
  ]);
  if (!retry.error) return retry.value;
  if (!(retry.error instanceof TypeError)) throw retry.error;
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const late = await timedAttempt(`${name} late retry`, () => request(baseHeaders));
  if (late.error) throw firstError;
  return late.value;
}

export async function withNuvioUserAgentFallback(url, headers, request) {
  const baseHeaders = headers || {};
  const startedAt = Date.now();
  if (shouldSendNuvioUserAgentHeader(url)) {
    try {
      return await request(withNuvioUserAgentHeader(baseHeaders));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      markNuvioUserAgentHeaderUnsupported(url);
      logSources(
        `${requestLabel(url)} with header failed ${Date.now() - startedAt} ms ${shortError(error.message)}`
      );
    }
  }
  const plainStartedAt = Date.now();
  try {
    return await request(baseHeaders);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    logSources(
      `${requestLabel(url)} failed ${Date.now() - plainStartedAt} ms online=${globalThis.navigator?.onLine} ${shortError(error.message)}`
    );
    return retryAndProbe(url, baseHeaders, request, error);
  }
}
