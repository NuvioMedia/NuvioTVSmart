export const WATCH_PROGRESS_STARTED_THRESHOLD = 0.02;
export const WATCH_PROGRESS_COMPLETED_THRESHOLD = 0.9;
// MDBList reports completion earlier than local progress, so Android treats its
// rows as finished at 80% instead of 90%.
export const WATCH_PROGRESS_MDBLIST_COMPLETED_THRESHOLD = 0.8;
// Android keeps a small in-progress marker when a player cannot expose a
// meaningful duration (the usual case for live streams).
export const WATCH_PROGRESS_UNKNOWN_DURATION_PERCENT = 5;

// Android WatchProgress.isProviderPlaybackPosition: a playback row Simkl or MDBList keeps open is a
// position, not a finished watch. It ends at the credits marker, which the row does not carry, so it
// never completes on its percentage; a watch the provider really recorded arrives as history.
const PROVIDER_PLAYBACK_SOURCES = new Set(["simkl_playback", "mdblist_playback"]);

export function isProviderPlaybackPosition(progress = {}) {
  return (
    progress?.isProviderPlaybackPosition === true ||
    PROVIDER_PLAYBACK_SOURCES.has(String(progress?.source || ""))
  );
}

// Android snapshots use camelCase, older imports and RPC results can use snake_case.
export function progressMetadata(row = {}) {
  const threshold = Number(row.completionThresholdOverride ?? row.completion_threshold_override);
  const episodeId = Number(row.traktEpisodeId ?? row.trakt_episode_id);
  const addon = row.addonBaseUrl ?? row.addon_base_url;
  return {
    ...(threshold > 0 && threshold <= 1 ? { completionThresholdOverride: threshold } : {}),
    ...(Number.isSafeInteger(episodeId) && episodeId > 0 ? { traktEpisodeId: episodeId } : {}),
    ...(typeof addon === "string" && addon.trim() ? { addonBaseUrl: addon.trim() } : {})
  };
}

export function watchProgressCompletedThreshold(progress = {}) {
  // Every completion check compares a fraction with this threshold, so such a row never reaches it.
  if (isProviderPlaybackPosition(progress)) return Number.POSITIVE_INFINITY;
  // Android completionThreshold(): the bar a save carried wins, so a later read agrees with it.
  const override = Number(
    progress?.completionThresholdOverride ?? progress?.completion_threshold_override
  );
  if (Number.isFinite(override) && override > 0 && override <= 1) return override;
  const source = String(progress?.source || "");
  // MDBList's own rows count from 80%; a local save while MDBList is the source uses the local bar.
  return source.startsWith("mdblist") && source !== "mdblist_local"
    ? WATCH_PROGRESS_MDBLIST_COMPLETED_THRESHOLD
    : WATCH_PROGRESS_COMPLETED_THRESHOLD;
}

export function getWatchProgressFraction(progress = {}) {
  const positionMs = Number(progress?.positionMs || 0);
  const durationMs = Number(progress?.durationMs || 0);
  if (
    Number.isFinite(positionMs) &&
    Number.isFinite(durationMs) &&
    positionMs > 0 &&
    durationMs > 0
  ) {
    return Math.max(0, Math.min(1, positionMs / durationMs));
  }
  if (progress?.progressPercent != null && progress.progressPercent !== "") {
    const explicitPercent = Number(progress.progressPercent);
    if (Number.isFinite(explicitPercent)) {
      return Math.max(0, Math.min(1, explicitPercent / 100));
    }
  }
  return 0;
}

export function isWatchProgressCompleted(progress = {}) {
  return getWatchProgressFraction(progress) >= watchProgressCompletedThreshold(progress);
}

export function isWatchProgressInProgress(progress = {}) {
  // No start threshold, same as Android and the mobile app: any saved progress
  // that is not completed counts as in progress and can be resumed.
  return !isWatchProgressCompleted(progress) && hasWatchProgressStarted(progress);
}

export function hasWatchProgressStarted(progress = {}) {
  return Number(progress?.positionMs || 0) > 0 || Number(progress?.progressPercent || 0) > 0;
}

// Providers whose playback rows keep only a percentage of the title. The duration such a row
// carries is the runtime the provider or the metadata lists, not the length of the stream, so
// scaling the percentage by it starts a shorter file past the point the user left (Android parity).
const PERCENT_ONLY_RESUME_SOURCES = new Set([
  "trakt_playback",
  "simkl_playback",
  "mdblist_playback"
]);

export function isPercentOnlyResume(progress = {}) {
  return (
    Number(progress?.positionMs || 0) <= 0 &&
    Number(progress?.progressPercent || 0) > 0 &&
    (PERCENT_ONLY_RESUME_SOURCES.has(String(progress?.source || "")) ||
      String(progress?.trackingProviderId || "") === "mdblist")
  );
}

export function resolveWatchProgressResumePositionMs(progress = {}, actualDurationMs = 0) {
  // The player starts a percentage-only resume at 0 and seeks once the stream's own duration is known.
  if (isPercentOnlyResume(progress)) {
    return 0;
  }
  const positionMs = Number(progress?.positionMs || 0);
  const durationMs = Number(actualDurationMs || progress?.durationMs || 0);
  if (Number.isFinite(positionMs) && positionMs > 0) {
    return Number.isFinite(durationMs) && durationMs > 0
      ? Math.max(0, Math.min(Math.trunc(positionMs), Math.trunc(durationMs)))
      : Math.trunc(positionMs);
  }
  const explicitPercent = Number(progress?.progressPercent);
  if (
    Number.isFinite(explicitPercent) &&
    explicitPercent > 0 &&
    Number.isFinite(durationMs) &&
    durationMs > 0
  ) {
    return Math.trunc((durationMs * Math.max(0, Math.min(100, explicitPercent))) / 100);
  }
  return 0;
}
