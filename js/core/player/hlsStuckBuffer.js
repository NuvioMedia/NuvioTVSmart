const POLL_MS = 500;
const STUCK_MS = 2000;
const NUDGE_SECONDS = 0.1;
const MAX_NUDGES = 3;

function secondsAhead(video) {
  const time = video.currentTime;
  for (let i = 0; i < video.buffered.length; i += 1) {
    if (video.buffered.start(i) <= time && time < video.buffered.end(i))
      return video.buffered.end(i) - time;
  }
  return 0;
}

// After a stall some TVs do not start again when new video arrives (#2702). hls.js moves
// the position a little to wake them up, but only when the buffer is split in several
// ranges. Do the same with one range, and end like hls.js when it does not help: a fatal
// stall, which the player already recovers from.
export function nudgeStuckLiveBuffer(hls, Hls, video) {
  let timer = null;
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  const watch = () => {
    let position = video.currentTime;
    let stuckMs = 0;
    let nudges = 0;
    timer = setInterval(() => {
      if (video.paused || video.ended || video.currentTime !== position) {
        stop();
        return;
      }
      const ready = !video.seeking && video.readyState >= 3 && secondsAhead(video) > 1;
      stuckMs = ready ? stuckMs + POLL_MS : 0;
      if (stuckMs < STUCK_MS) return;
      stuckMs = 0;
      if (nudges < MAX_NUDGES) {
        nudges += 1;
        video.currentTime = position + NUDGE_SECONDS * nudges;
        position = video.currentTime;
        return;
      }
      stop();
      const error = new Error(`Playback does not move at ${position} with enough video ready`);
      hls.trigger(Hls.Events.ERROR, {
        type: Hls.ErrorTypes.MEDIA_ERROR,
        details: Hls.ErrorDetails.BUFFER_STALLED_ERROR,
        fatal: true,
        error
      });
    }, POLL_MS);
  };
  hls.on(Hls.Events.ERROR, (_, data) => {
    if (data?.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR && !data.fatal && !timer) watch();
  });
  hls.on(Hls.Events.DESTROYING, stop);
}
