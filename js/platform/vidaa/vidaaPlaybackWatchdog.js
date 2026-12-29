// Adapted from boulete31/nuvio-vidaa (GPL-3.0), tested there on a Hisense M2SE Pro.
// After a resume or a slow range request the projector can report a ready,
// unpaused video whose clock has stopped: frozen picture, no sound, no error
// (reproduced on the TV, 2026-12-18). Seeking a hair forward restarts it.
const CHECK_INTERVAL_MS = 1500;
const STILL_CHECKS_BEFORE_NUDGE = 3;
const MAX_NUDGES = 3;

/** Watches one player screen; returns the function that stops the watch. */
export function watchVidaaFrozenPlayback(screen, controller) {
  let lastTime = -1;
  let stillChecks = 0;
  let nudges = 0;
  const timer = setInterval(() => {
    const video = controller.video;
    const shouldMove =
      video &&
      !video.paused &&
      !video.error &&
      !video.seeking &&
      video.readyState >= 3 &&
      !screen.paused &&
      !screen.isStartupErrorVisible();
    const time = shouldMove ? video.currentTime : -1;
    if (!shouldMove || Math.abs(time - lastTime) > 0.2) {
      if (shouldMove && lastTime >= 0) {
        nudges = 0;
        // The picture moves: a startup mute left behind by the freeze must go.
        if (video.muted && !screen.startupAudioGateActive) {
          controller.setStartupPresentationAudioMuted(false);
        }
      }
      lastTime = time;
      stillChecks = 0;
      return;
    }
    stillChecks += 1;
    if (stillChecks < STILL_CHECKS_BEFORE_NUDGE || nudges >= MAX_NUDGES) return;
    stillChecks = 0;
    nudges += 1;
    video.currentTime = time + 0.01;
    video.play().catch(() => {});
  }, CHECK_INTERVAL_MS);
  return () => clearInterval(timer);
}
