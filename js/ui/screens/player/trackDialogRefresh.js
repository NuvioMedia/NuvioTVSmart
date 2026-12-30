// One player event can refresh the tracks up to six times, and every refresh lists
// them again. The refreshes asked for inside `work` run once, at its end.
export function batchTrackDialogRefresh(screen, work) {
  screen.trackDialogBatchDepth = Number(screen.trackDialogBatchDepth || 0) + 1;
  try {
    return work();
  } finally {
    screen.trackDialogBatchDepth -= 1;
    if (!screen.trackDialogBatchDepth && screen.trackDialogBatchPending) {
      screen.trackDialogBatchPending = false;
      screen.refreshTrackDialogs();
    }
  }
}

export function deferTrackDialogRefresh(screen) {
  if (!screen.trackDialogBatchDepth) {
    return false;
  }
  screen.trackDialogBatchPending = true;
  return true;
}

// The TV reports each track of a new source with its own event, all in a row.
export function scheduleTrackListRefresh(screen, refresh) {
  // The last event wins: one left from the previous source must not hold back the next.
  clearTimeout(screen.trackListRefreshTimer);
  const mountToken = screen.playerMountToken;
  const playbackUrl = screen.activePlaybackUrl;
  screen.trackListRefreshTimer = setTimeout(() => {
    screen.trackListRefreshTimer = null;
    if (screen.isActiveMountToken(mountToken) && screen.activePlaybackUrl === playbackUrl) {
      refresh();
    }
  }, 0);
}
