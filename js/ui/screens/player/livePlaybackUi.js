export const LIVE_DURATION_GROWTH_MS = 10_000;
const AVPLAY_IS_LIVE_RETRY_MS = 5000;

export class LiveDurationGrowth {
  constructor() {
    this.mediaKey = null;
    this.firstDurationMs = 0;
    this.grew = false;
  }
}

// Native players can seek live HLS inside what they have loaded, so their
// duration keeps growing instead of reporting a live window. Readings from the
// previous media are ignored until the requested source has presented.
export function nextLiveDurationGrowth(previous = null, mediaKey = "", durationMs = 0, fromRequestedMedia = true) {
  const state = previous instanceof LiveDurationGrowth ? previous : new LiveDurationGrowth();
  const key = String(mediaKey || "");
  if (state.mediaKey !== key) {
    state.mediaKey = key;
    state.firstDurationMs = 0;
    state.grew = false;
  }
  const duration = Number(durationMs);
  if (!fromRequestedMedia || !Number.isFinite(duration) || duration <= 0 || state.grew) {
    return state;
  }
  if (state.firstDurationMs === 0) {
    state.firstDurationMs = duration;
  } else if (duration > state.firstDurationMs + LIVE_DURATION_GROWTH_MS) {
    state.grew = true;
  }
  return state;
}

// Android LivePlaybackUiPolicy: a media window is not a watched duration.
export function isLivePlayback(screen, controller) {
  if (String(screen.params?.itemType || "").toLowerCase() === "channel" || screen.livePlaybackLatched) return true;
  // Ignore the previous media's native state while the new route is starting.
  if (!screen.hasPresentedPlaybackFrame) return false;
  try {
    const hls = controller.hlsInstance;
    const reportsLive =
      hls?.latestLevelDetails?.live === true || controller.dashInstance?.isDynamic?.() === true || controller.video?.duration === Infinity;
    if (reportsLive) return (screen.livePlaybackLatched = true);
    if (controller.isUsingAvPlay?.() && controller.avplayReady && !controller.avplaySeekInFlight) {
      const probeKey = String(controller.avplayUrl || screen.activePlaybackUrl || "");
      if (screen.livePlaybackAvPlayProbeKey === probeKey) {
        return Boolean(screen.livePlaybackLatched);
      }
      const now = Date.now();
      if (Number(screen.livePlaybackAvPlayProbeRetryAt || 0) > now) {
        return Boolean(screen.livePlaybackLatched);
      }
      const avplayLive = controller.getAvPlay?.()?.getStreamingProperty?.("IS_LIVE");
      const normalized = avplayLive == null ? "" : String(avplayLive).trim().toLowerCase();
      if (normalized === "1" || normalized === "true") {
        screen.livePlaybackAvPlayProbeKey = probeKey;
        screen.livePlaybackAvPlayProbeRetryAt = 0;
        screen.livePlaybackLatched = true;
      } else if (normalized === "0" || normalized === "false") {
        screen.livePlaybackAvPlayProbeKey = probeKey;
        screen.livePlaybackAvPlayProbeRetryAt = 0;
        screen.livePlaybackLatched = false;
      } else {
        screen.livePlaybackAvPlayProbeRetryAt = now + AVPLAY_IS_LIVE_RETRY_MS;
      }
    }
  } catch (_) {
    // Native/adaptive metadata can be unavailable during engine transitions.
    screen.livePlaybackAvPlayProbeRetryAt = Date.now() + AVPLAY_IS_LIVE_RETRY_MS;
  }
  return Boolean(screen.livePlaybackLatched);
}

export class LivePlaybackWatchClock {
  accumulatedMs = 0;
  segmentStartedAt = null;

  update(isLive, isPlaying, now = performance.now()) {
    if (!isLive) {
      this.accumulatedMs = 0;
      this.segmentStartedAt = null;
      return 0;
    }
    if (isPlaying) {
      if (this.segmentStartedAt == null) this.segmentStartedAt = now;
    } else if (this.segmentStartedAt != null) {
      this.accumulatedMs += Math.max(0, now - this.segmentStartedAt);
      this.segmentStartedAt = null;
    }
    return this.accumulatedMs + (this.segmentStartedAt == null ? 0 : Math.max(0, now - this.segmentStartedAt));
  }
}
