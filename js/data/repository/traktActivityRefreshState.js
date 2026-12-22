// Trakt last_activities tracking shared by Continue Watching and the watched
// lists, mirroring Android's TraktProgressService refresh gating:
// - polls read last_activities and skip the remote reads when nothing changed;
// - only the watched list whose activity changed is refetched;
// - a watch action opens a short forced window; one completed forced refresh
//   closes it, and the first poll after the window rechecks playback and
//   history once more in case Trakt had not caught up with the action yet.

const DEFAULT_FORCE_REFRESH_WINDOW_MS = 30_000;

let forceRefreshWindowMs = DEFAULT_FORCE_REFRESH_WINDOW_MS;
let scopeKey = null;
let state = createState();
let actionGeneration = 0;

function createState() {
  return {
    lastKnownActivityFingerprint: null,
    lastKnownMoviesWatchedAt: null,
    lastKnownEpisodeActivityFingerprint: null,
    lastKnownShowsDroppedAt: null,
    lastKnownShowsHiddenAt: null,
    lastKnownMoviesRatedAt: null,
    lastKnownShowsRatedAt: null,
    lastKnownEpisodesRatedAt: null,
    // Set when last_activities changed and cleared once a refresh completes, so
    // a superseded refresh does not leave that change unfetched.
    activityRefreshPending: false,
    watchedMoviesStale: true,
    watchedShowsStale: true,
    droppedShowsStale: true,
    ratingsStale: true,
    forceRefreshUntilMs: 0,
    progressRecheckAtMs: 0
  };
}

const RATE_LIMIT_FALLBACK_MS = 5 * 60_000;
const RATE_LIMIT_MINIMUM_MS = 60_000;
// Kept across profile and scope resets: a profile switch must not discard a server deadline.
let activityLimits = [];

/** Android TraktActivityRateLimit: a 420 or 429 on last_activities stops the checks until Retry-After. */
export function recordTraktActivityLimit({ profileId, account = null, retryAfterMs = null }) {
  const delayMs = Math.max(RATE_LIMIT_MINIMUM_MS, retryAfterMs ?? RATE_LIMIT_FALLBACK_MS);
  activityLimits.push({ profileId, account, untilMs: Date.now() + delayMs });
}

/** The limit belongs to the Trakt account, so it also holds in other profiles that use it. */
export function isTraktActivityLimited({ profileId, account = null }) {
  if (!activityLimits.length) return false;
  const now = Date.now();
  activityLimits = activityLimits.filter((limit) => limit.untilMs > now);
  if (!account) return activityLimits.some((limit) => limit.profileId === profileId);
  // Device login saves the credentials first: attach the deadline once the account is known.
  activityLimits.forEach((limit) => {
    if (!limit.account && limit.profileId === profileId) limit.account = account;
  });
  return activityLimits.some((limit) => limit.account === account);
}

export function useTraktActivityScope(key) {
  const normalized = String(key || "");
  if (scopeKey !== normalized) {
    scopeKey = normalized;
    state = createState();
  }
  return state;
}

export function resetTraktActivityState() {
  scopeKey = null;
  state = createState();
  actionGeneration += 1;
}

export function getTraktActivityState() {
  return state;
}

/** Bumped by watch actions so an in-flight refresh started before them is not reused. */
export function getTraktActivityActionGeneration() {
  return actionGeneration;
}

export function setTraktForceRefreshWindowMs(ms) {
  forceRefreshWindowMs = Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_FORCE_REFRESH_WINDOW_MS;
}

/** Android refreshNow()/requestFastSync(): force refreshes for a short window after a watch action. */
export function requestTraktRefreshAfterWatchAction({ movies = false, shows = false } = {}) {
  if (movies) state.watchedMoviesStale = true;
  if (shows) state.watchedShowsStale = true;
  state.forceRefreshUntilMs = Date.now() + forceRefreshWindowMs;
  actionGeneration += 1;
}

/**
 * Applies a last_activities payload. Returns whether the activity fingerprint
 * changed, or null when last_activities could not be read.
 */
export function applyTraktLastActivities(activities) {
  if (activities === null || activities === undefined) return null;
  if (typeof activities !== "object" || Array.isArray(activities)) return true;
  const moviesWatchedAt = activities.movies?.watched_at ?? null;
  if (moviesWatchedAt !== state.lastKnownMoviesWatchedAt) {
    state.watchedMoviesStale = true;
    state.lastKnownMoviesWatchedAt = moviesWatchedAt;
  }
  const episodeFingerprint = [activities.episodes?.paused_at, activities.episodes?.watched_at]
    .filter((value) => value != null)
    .join("|");
  if (episodeFingerprint !== state.lastKnownEpisodeActivityFingerprint) {
    state.lastKnownEpisodeActivityFingerprint = episodeFingerprint;
    state.watchedShowsStale = true;
  }
  const compareActivity = (value, key, staleFlag) => {
    const next = value ?? null;
    if (next !== state[key]) {
      state[key] = next;
      state[staleFlag] = true;
    }
  };
  compareActivity(activities.shows?.dropped_at, "lastKnownShowsDroppedAt", "droppedShowsStale");
  compareActivity(activities.shows?.hidden_at, "lastKnownShowsHiddenAt", "droppedShowsStale");
  compareActivity(activities.movies?.rated_at, "lastKnownMoviesRatedAt", "ratingsStale");
  compareActivity(activities.shows?.rated_at, "lastKnownShowsRatedAt", "ratingsStale");
  compareActivity(activities.episodes?.rated_at, "lastKnownEpisodesRatedAt", "ratingsStale");
  const fingerprint = [
    activities.movies?.paused_at,
    activities.movies?.watched_at,
    activities.episodes?.paused_at,
    activities.episodes?.watched_at,
    activities.shows?.dropped_at,
    activities.shows?.hidden_at,
    activities.movies?.rated_at,
    activities.shows?.rated_at,
    activities.episodes?.rated_at
  ]
    .filter((value) => value != null)
    .join("|");
  const changed = fingerprint !== state.lastKnownActivityFingerprint;
  state.lastKnownActivityFingerprint = fingerprint;
  return changed;
}

/** The last_activities fingerprints a stored snapshot was built from. */
export function getTraktActivityFingerprints() {
  return {
    lastKnownActivityFingerprint: state.lastKnownActivityFingerprint,
    lastKnownMoviesWatchedAt: state.lastKnownMoviesWatchedAt,
    lastKnownEpisodeActivityFingerprint: state.lastKnownEpisodeActivityFingerprint,
    lastKnownShowsDroppedAt: state.lastKnownShowsDroppedAt,
    lastKnownShowsHiddenAt: state.lastKnownShowsHiddenAt,
    lastKnownMoviesRatedAt: state.lastKnownMoviesRatedAt,
    lastKnownShowsRatedAt: state.lastKnownShowsRatedAt,
    lastKnownEpisodesRatedAt: state.lastKnownEpisodesRatedAt
  };
}

/**
 * Restores the fingerprints of a stored snapshot on a cold start, so the first last_activities read
 * compares against what that snapshot holds instead of treating everything as changed.
 */
export function restoreTraktActivityFingerprints(fingerprints = {}) {
  if (state.lastKnownActivityFingerprint !== null) return false;
  state.lastKnownActivityFingerprint = fingerprints.lastKnownActivityFingerprint ?? null;
  state.lastKnownMoviesWatchedAt = fingerprints.lastKnownMoviesWatchedAt ?? null;
  state.lastKnownEpisodeActivityFingerprint =
    fingerprints.lastKnownEpisodeActivityFingerprint ?? null;
  state.lastKnownShowsDroppedAt = fingerprints.lastKnownShowsDroppedAt ?? null;
  state.lastKnownShowsHiddenAt = fingerprints.lastKnownShowsHiddenAt ?? null;
  state.lastKnownMoviesRatedAt = fingerprints.lastKnownMoviesRatedAt ?? null;
  state.lastKnownShowsRatedAt = fingerprints.lastKnownShowsRatedAt ?? null;
  state.lastKnownEpisodesRatedAt = fingerprints.lastKnownEpisodesRatedAt ?? null;
  state.watchedMoviesStale = false;
  state.watchedShowsStale = false;
  state.droppedShowsStale = false;
  state.ratingsStale = false;
  return true;
}
