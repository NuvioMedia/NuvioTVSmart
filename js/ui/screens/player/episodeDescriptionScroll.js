// Android FocusScrollingText: a clipped description scrolls to its end while its card is
// focused, returns to the top, and repeats a few times.
const START_DELAY_MS = 5000;
const END_HOLD_MS = 5000;
const MAX_CYCLES = 3;
// Android paces the scroll at 9dp/s and the return at 45dp/s, for a 16dp line.
const REVEAL_LINES_PER_SECOND = 9 / 16;
const RETURN_LINES_PER_SECOND = 45 / 16;
const VISIBLE_LINES = 2;

/** Starts the scroll on a clipped box holding one text element. Returns the stop function. */
export function startEpisodeDescriptionScroll(box) {
  const text = box?.firstElementChild;
  if (!text) {
    return () => {};
  }
  let timer = null;
  let cycle = 0;

  const moveTo = (offset, durationMs) => {
    text.style.transition = `transform ${durationMs}ms linear`;
    text.style.transform = `translateY(${-offset}px)`;
  };
  const runCycle = () => {
    timer = setTimeout(() => {
      const distance = text.offsetHeight - box.clientHeight;
      if (distance <= 0) {
        return;
      }
      const lines = distance / (box.clientHeight / VISIBLE_LINES);
      const revealMs = Math.round((lines / REVEAL_LINES_PER_SECOND) * 1000);
      const returnMs = Math.round((lines / RETURN_LINES_PER_SECOND) * 1000);
      moveTo(distance, revealMs);
      timer = setTimeout(() => {
        moveTo(0, returnMs);
        cycle += 1;
        if (cycle < MAX_CYCLES) {
          timer = setTimeout(runCycle, returnMs);
        }
      }, revealMs + END_HOLD_MS);
    }, START_DELAY_MS);
  };

  runCycle();
  return () => {
    clearTimeout(timer);
    // Android snaps the description back to its start as soon as the focus leaves.
    if (text.style.transform) {
      text.style.transition = "";
      text.style.transform = "";
    }
  };
}
