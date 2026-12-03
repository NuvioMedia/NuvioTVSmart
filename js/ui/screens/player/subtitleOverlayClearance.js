import { getSubtitleVerticalOffsetVh } from "../../../core/player/subtitleVerticalOffset.js";

// The controls overlay fades out over 200ms (components-30.css). Subtitle clearance has to
// follow the fade, not the logical visibility flag, or subtitles jump while controls are still
// on screen.
export const CONTROLS_HIDE_TRANSITION_MS = 200;

export function keepControlsClearance({
  controlsVisible = false,
  hideUntil = 0,
  now = Date.now()
} = {}) {
  return Boolean(controlsVisible) || Number(now) < Number(hideUntil || 0);
}

// HTML bottom cues and capable ASS renderers receive selective placement.
// Authored positions and opaque native subtitle planes retain their coordinates.
const lastNoOverlayAssState = new WeakMap();
// The playback tick calls this up to three times with the same overlays. Keep
// the last layout signature so only real visibility/content changes pay for
// getBoundingClientRect()/getComputedStyle() on constrained TVs.
const lastClearanceState = new WeakMap();

// The controls, skip button and next-episode card animate their bottom offset
// over 120-200ms when the OSD opens. Measure again once that window ends so
// subtitles follow the real geometry instead of the pre-animation one.
export const OVERLAY_LAYOUT_SETTLE_MS = 220;

const assRendererTokens = new WeakMap();
let nextAssRendererToken = 1;

function assRendererToken(renderer) {
  if (!renderer) {
    return 0;
  }
  let token = assRendererTokens.get(renderer);
  if (!token) {
    token = nextAssRendererToken++;
    assRendererTokens.set(renderer, token);
  }
  return token;
}

function nodeVisibilityToken(node) {
  if (!node) {
    return "-";
  }
  return node.classList?.contains("hidden") ? "h" : "v";
}

function buildClearanceSignature(screen, controlsEnabled, candidates) {
  return [
    controlsEnabled ? 1 : 0,
    screen.subtitleDialogVisible ? 1 : 0,
    screen.seekOverlayVisible ? 1 : 0,
    String(screen.renderedControlSignature || ""),
    String(screen.skipIntroRenderedKey || ""),
    String(screen.activeSkipInterval?.type || ""),
    String(screen.activeSkipInterval?.startTime || ""),
    String(screen.activeSkipInterval?.endTime || ""),
    String(screen.params?.playerTitle || ""),
    String(screen.params?.playerSubtitle || ""),
    String(screen.params?.playerEpisodeTitle || ""),
    String(screen.controlFocusZone || ""),
    screen.livePlaybackLatched ? 1 : 0,
    Number(globalThis.innerWidth || 0),
    Number(globalThis.innerHeight || 0),
    Number(screen.subtitleStyleSettings?.verticalOffset || 0),
    assRendererToken(screen.assSubtitleRenderer),
    candidates.map(([node]) => nodeVisibilityToken(node)).join("")
  ].join("|");
}

// A new ASS instance starts without the screen placement, so renderer identity
// is part of the signature. Keep one extra measurement after the overlay
// transition settles, then reuse the result until the layout changes again.
function markClearanceMeasured(screen, signature, now) {
  const state = lastClearanceState.get(screen);
  if (!state || state.signature !== signature) {
    lastClearanceState.set(screen, {
      signature,
      settleUntil: now + OVERLAY_LAYOUT_SETTLE_MS,
      settled: false
    });
    return;
  }
  if (now >= state.settleUntil) {
    state.settled = true;
  }
}

export function syncHtmlSubtitleClearance(screen) {
  const refs = screen.uiRefs;
  const root = refs?.root;
  if (!root?.style || typeof root.getBoundingClientRect !== "function") return;
  const controlsEnabled =
    !screen.subtitleDialogVisible &&
    keepControlsClearance({
      controlsVisible: screen.controlsVisible,
      hideUntil: screen.controlsHideUntil
    }) &&
    !refs.controlsOverlay?.classList.contains("modal-blocked");
  const isCandidate = (node, enabled) =>
    Boolean(!screen.subtitleDialogVisible && enabled && node && !node.classList.contains("hidden"));
  const candidates = [
    [refs.controlsBottom, controlsEnabled],
    [refs.skipIntro, true],
    [refs.nextEpisodeCard, true],
    [refs.seekOverlay, screen.seekOverlayVisible && !screen.controlsVisible]
  ].filter(([node, enabled]) => isCandidate(node, enabled));

  const now = Date.now();
  const clearanceSignature = buildClearanceSignature(screen, controlsEnabled, candidates);
  const clearanceState = lastClearanceState.get(screen);
  if (
    clearanceState?.signature === clearanceSignature &&
    (clearanceState.settled || now < clearanceState.settleUntil)
  ) {
    return;
  }

  if (candidates.length === 0) {
    // Nothing overlaps the subtitle band, so the lift is 0 at any viewport size.
    if (root.style.getPropertyValue("--player-subtitle-clearance") !== "0px") {
      root.style.setProperty("--player-subtitle-clearance", "0px");
    }
    const renderer = screen.assSubtitleRenderer;
    if (typeof renderer?.setPlacement !== "function") {
      lastNoOverlayAssState.delete(screen);
      markClearanceMeasured(screen, clearanceSignature, now);
      return;
    }
    const verticalOffsetVh = getSubtitleVerticalOffsetVh(
      screen.subtitleStyleSettings?.verticalOffset
    );
    // #playerUiRoot is inset:0 inside the fixed player surface, so its rect only
    // changes with the viewport; innerHeight is the cheap invalidation key.
    const winHeight = typeof globalThis.innerHeight === "number" ? globalThis.innerHeight : null;
    const prev = lastNoOverlayAssState.get(screen);
    if (
      prev &&
      prev.renderer === renderer &&
      prev.verticalOffsetVh === verticalOffsetVh &&
      prev.winHeight === winHeight
    ) {
      markClearanceMeasured(screen, clearanceSignature, now);
      return;
    }
    const viewport = root.getBoundingClientRect();
    if (!(viewport.height > 0)) return;
    renderer.setPlacement({
      viewportBottom: viewport.bottom,
      overlayTop: null,
      userOffsetPx: -(viewport.height * verticalOffsetVh) / 100
    });
    lastNoOverlayAssState.set(screen, { renderer, verticalOffsetVh, winHeight });
    markClearanceMeasured(screen, clearanceSignature, now);
    return;
  }

  lastNoOverlayAssState.delete(screen);
  const viewport = root.getBoundingClientRect();
  if (!(viewport.height > 0)) return;
  const gap = (viewport.height * 8) / 540;
  let clearance = 0;
  const include = (node) => {
    if (!node.getClientRects().length) return;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return;
    const rect = node.getBoundingClientRect();
    if (rect.height > 0) clearance = Math.max(clearance, viewport.bottom - rect.top + gap);
  };
  candidates.forEach(([node]) => include(node));
  const bottom =
    (viewport.height *
      (8 - getSubtitleVerticalOffsetVh(screen.subtitleStyleSettings?.verticalOffset))) /
    100;
  const lift = Math.max(0, Math.min(viewport.height / 2, clearance) - bottom);
  const value = `${Math.round(lift)}px`;
  if (root.style.getPropertyValue("--player-subtitle-clearance") !== value)
    root.style.setProperty("--player-subtitle-clearance", value);
  screen.assSubtitleRenderer?.setPlacement?.({
    viewportBottom: viewport.bottom,
    overlayTop: clearance > 0 ? viewport.bottom - Math.min(viewport.height / 2, clearance) : null,
    userOffsetPx:
      -(
        viewport.height * getSubtitleVerticalOffsetVh(screen.subtitleStyleSettings?.verticalOffset)
      ) / 100
  });
  markClearanceMeasured(screen, clearanceSignature, now);
}
