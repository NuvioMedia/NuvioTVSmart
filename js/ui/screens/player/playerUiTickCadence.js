// The player position tick runs at ~4 Hz so the seek bar and clock stay smooth.
// Metadata and next-up work does not need that cadence; it runs once a second
// or immediately when a visibility/dialog state changes.
export const PLAYER_SLOW_TICK_INTERVAL_MS = 1000;

function stateFlag(value) {
  return value ? 1 : 0;
}

export function buildPlayerSlowTickStateKey(screen = {}) {
  return [
    stateFlag(screen.controlsVisible),
    stateFlag(screen.paused),
    stateFlag(screen.loadingVisible),
    stateFlag(screen.bufferingActive),
    stateFlag(screen.audioDialogVisible),
    stateFlag(screen.subtitleDialogVisible),
    stateFlag(screen.sourcesPanelVisible),
    stateFlag(screen.chaptersPanelVisible),
    stateFlag(screen.episodePanelVisible),
    stateFlag(screen.speedDialogVisible),
    stateFlag(screen.moreActionsVisible),
    stateFlag(screen.partyPanelVisible),
    stateFlag(screen.pauseOverlayVisible),
    stateFlag(screen.stillWatchingPromptVisible),
    stateFlag(screen.parentalGuideVisible),
    stateFlag(screen.nextEpisodeLaunching),
    stateFlag(screen.nextEpisodeCardDismissed),
    stateFlag(screen.nextEpisodeCardTriggered),
    stateFlag(screen.postPlayLastVisible),
    stateFlag(screen.isStartupErrorVisible?.())
  ].join("");
}

export function shouldRunPlayerSlowTick({
  now = Date.now(),
  lastSlowTickAt = 0,
  stateKey = "",
  lastStateKey = ""
} = {}) {
  if (!Number.isFinite(Number(now))) {
    return true;
  }
  if (!Number(lastSlowTickAt)) {
    return true;
  }
  if (String(stateKey) !== String(lastStateKey)) {
    return true;
  }
  return Number(now) - Number(lastSlowTickAt) >= PLAYER_SLOW_TICK_INTERVAL_MS;
}
