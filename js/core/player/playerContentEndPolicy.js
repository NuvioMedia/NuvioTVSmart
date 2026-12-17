// Android PlayerContentEndPolicy.kt: where the content really ends, from the IntroDB marker.

// The outro of a series (its anime variants included) and the credits of a film.
export const CONTENT_END_SEGMENT_TYPES = new Set(["outro", "ed", "mixed-ed", "movie-credits"]);

// The marker comes from submissions, so a release a few seconds off still counts as finished.
export const CONTENT_END_TOLERANCE_SECONDS = 5;

/**
 * The earliest content end marker in percent of the playing duration. Only the marker is read,
 * never the skip setting; nonsense values return null so the user's threshold decides.
 */
export function contentEndPercent(skipIntervals = [], durationMs = 0) {
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const starts = (Array.isArray(skipIntervals) ? skipIntervals : [])
    .filter((interval) => CONTENT_END_SEGMENT_TYPES.has(String(interval?.type || "").toLowerCase()))
    .map((interval) => Number(interval?.startTime));
  if (!starts.length) return null;
  const creditsStartSeconds = Math.min(...starts);
  if (!Number.isFinite(creditsStartSeconds) || creditsStartSeconds <= 0) return null;
  const creditsStartMs = creditsStartSeconds * 1000;
  if (creditsStartMs >= duration) return null;
  return (creditsStartMs / duration) * 100;
}

/** The marker read CONTENT_END_TOLERANCE_SECONDS early, as a percentage of the same duration. */
export function contentEndWithTolerance(percent, durationMs = 0) {
  if (percent == null) return null;
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const tolerancePercent = ((CONTENT_END_TOLERANCE_SECONDS * 1000) / duration) * 100;
  return Math.max(0, Number(percent) - tolerancePercent);
}

export function currentContentEndPercent(skipIntervals = [], durationMs = 0) {
  return contentEndWithTolerance(contentEndPercent(skipIntervals, durationMs), durationMs);
}
