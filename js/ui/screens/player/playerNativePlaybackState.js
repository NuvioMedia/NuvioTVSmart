/**
 * webOS can keep the HTML video element paused while its native media pipeline
 * continues playing (notably during an audio/subtitle track reload). The
 * controller's play intent is authoritative there, so a stale `video.paused`
 * value must not turn the player UI into the "Play" state.
 */
export function isWebOsNativePlaybackActive({ isWebOs = false, isUsingNativePlayback = false, isPlaying = false, ended = false } = {}) {
  return Boolean(isWebOs && isUsingNativePlayback && isPlaying && !ended);
}

export function resolvePlaybackControlPaused({ paused = false, conversion = null, nativePlaybackActive = false } = {}) {
  // Native decoder pauses during a track reload are not user commands.
  if (conversion && (conversion.preparing || conversion.cancelReload || conversion.buffering)) {
    return Boolean(conversion.controlPaused);
  }
  if (nativePlaybackActive) {
    return false;
  }
  return Boolean(paused);
}
