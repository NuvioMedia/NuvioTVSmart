/**
 * TV media pipelines can outlive the state of the HTML <video> element. Tizen
 * AVPlay does not drive that element at all, and webOS can keep it paused while
 * the native pipeline still plays. A track reload is the common trigger. The
 * controller's play intent is authoritative on TV targets, so a stale
 * `video.paused` value must not turn the player UI into the "Play" state.
 */
export function isTvPlaybackIntentActive({ isTvPlatform = false, isPlaying = false, ended = false } = {}) {
  return Boolean(isTvPlatform && isPlaying && !ended);
}

export function resolvePlaybackControlPaused({ paused = false, conversion = null, playbackIntentActive = false } = {}) {
  // Native decoder pauses during a track reload are not user commands.
  if (conversion && (conversion.preparing || conversion.cancelReload || conversion.buffering)) {
    return Boolean(conversion.controlPaused);
  }
  if (playbackIntentActive) {
    return false;
  }
  return Boolean(paused);
}
