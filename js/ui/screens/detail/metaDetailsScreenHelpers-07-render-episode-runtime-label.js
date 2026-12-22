import { formatRuntimeMinutes } from "./metaDetailsScreenHelpers-04-detect-quality.js";
import { escapeHtml } from "./metaDetailsScreenHelpers-05-get-addon-badge-label.js";

export function renderEpisodeRuntimeLabel(runtimeMinutes = 0) {
  const runtime = formatRuntimeMinutes(runtimeMinutes);
  if (!runtime) {
    return "";
  }
  return `
    <span class="series-episode-runtime">
      <svg class="series-episode-runtime-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 10.1 3.3 3.3-1.4 1.4L11 12.9V6h2v6.1Z"></path>
      </svg>
      <span>${escapeHtml(runtime)}</span>
    </span>
  `;
}

export { formatPlaybackTime } from "./episodeCardMetadata.js";

export function normalizeTrailerProxyStatePayload(payload, fallbackMuted = false, fallbackCaptionsEnabled = false) {
  const source = payload && typeof payload === "object" ? payload : {};
  const nestedState = source.state && typeof source.state === "object" ? source.state : null;
  const candidate = nestedState || source;
  return {
    currentTime: Number(candidate.currentTime || 0),
    duration: Number(candidate.duration || 0),
    playerState: Number(candidate.playerState ?? -1),
    ended: Boolean(candidate.ended),
    paused: Boolean(candidate.paused),
    muted: candidate.muted == null ? Boolean(fallbackMuted) : Boolean(candidate.muted),
    captionsEnabled: candidate.captionsEnabled == null ? Boolean(fallbackCaptionsEnabled) : Boolean(candidate.captionsEnabled),
    loading: Boolean(candidate.loading),
    controllable: candidate.controllable !== false
  };
}

export function captureHorizontalScrollMap(container) {
  const state = {};
  Array.from(container?.querySelectorAll("[data-scroll-key]") || []).forEach((node) => {
    const key = String(node.dataset.scrollKey || "").trim();
    if (!key) {
      return;
    }
    state[key] = Number(node.scrollLeft || 0);
  });
  return state;
}
