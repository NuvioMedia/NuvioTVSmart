// The player reads the AVPlay position at most once every 40 ms. Between two
// readings the clock runs on by itself, but not longer than this: a position
// that stays the same means that playback is waiting for data.
const MAX_AHEAD_MS = 400;
// A larger difference is a seek and not the usual inaccuracy of a reading.
const SEEK_MS = 250;
const CORRECTION = 0.1;

/** Playback position in seconds, smooth enough to move subtitles on every frame. */
export function createSubtitleClock({ getCurrentTime, isPaused, getPlaybackRate = () => 1 }) {
  let position = null;
  let base = 0;
  let baseAt = 0;
  let shown = 0;
  const restart = (value, now) => {
    base = value;
    baseAt = now;
    shown = value;
  };
  return (now = performance.now()) => {
    const value = Math.max(0, Number(getCurrentTime()) || 0) * 1000;
    const moved = value !== position;
    const first = position === null;
    position = value;
    if (first || isPaused()) {
      restart(value, now);
      return shown / 1000;
    }
    const rate = Number(getPlaybackRate()) || 1;
    const expected = base + Math.min((now - baseAt) * rate, MAX_AHEAD_MS);
    if (moved && Math.abs(value - expected) > SEEK_MS) {
      restart(value, now);
      return shown / 1000;
    }
    if (moved) {
      base = expected + (value - expected) * CORRECTION;
      baseAt = now;
    }
    // A correction may slow the clock down, but it never runs backwards.
    shown = Math.max(shown, moved ? base : expected);
    return shown / 1000;
  };
}
