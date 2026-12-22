/** The wait a Retry-After header asks for, in seconds or as an HTTP date; null without one. */
export function retryAfterDelayMs(headerValue, nowMs = Date.now()) {
  const value = String(headerValue || "").trim();
  if (!value) {
    return null;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(0, Math.trunc(seconds * 1000));
  }
  const dateMs = Date.parse(value);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : null;
}
