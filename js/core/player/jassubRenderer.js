import { stripAssSubtitleSdh } from "./subtitleSdhFilter.js";
import { findUncoveredLetters } from "./assScriptLetters.js";
import { disableJassub, isJassubSupported, loadJassubRuntime } from "./jassubLoader.js";
import { createSubtitleClock } from "./subtitleClock.js";
import { createSystemFonts } from "./systemFonts.js";

/**
 * JASSUB (libass) lifecycle adapter with the interface of createAssRenderer.
 * The only module that touches the JASSUB API, and only its public part:
 * - checks that every letter of a script has a font before drawing it;
 * - draws on every frame with the playback clock, without a <video> element;
 * - loads the next script into the running worker (setBody);
 * - adds the fonts of the video file once they are read;
 * - reports a worker that stops, so that the caller can use ass.js instead.
 */

// Counted in steps: the time an app was suspended or blocked is one step only.
const ANSWER_STEP_MS = 500;
const ANSWER_STEPS = 16;
const DRAW_TIMEOUT_MS = 6000;
const MAX_FAILED_DRAWS = 5;
const PAUSED_POLL_MS = 100;
const PICTURE_POLL_MS = 1000;
// A resized canvas is empty until the text changes, and the size arrives twice:
// with the draw request and from the observer inside JASSUB.
const SETTLE_MS = 250;

const failure = (error, detail = "") => ({ ok: false, error, detail });

export function createJassubRenderer({
  body,
  stripSdh = false,
  allowEmpty = false,
  container,
  selectionToken,
  isCurrentSelection,
  getCurrentTime,
  isPaused,
  getPlaybackRate,
  getPicture,
  readAttachedFonts,
  onFailure
}) {
  if (!body || !container) {
    return failure("ass-renderer-missing-arguments");
  }
  const readClock = createSubtitleClock({ getCurrentTime, isPaused, getPlaybackRate });
  const loadSystemFonts = createSystemFonts();
  // The latest request, also while the worker still draws the one before.
  let script = { body, stripSdh, allowEmpty, selectionToken, isCurrentSelection };
  let instance = null;
  let canvas = null;
  let destroyed = false;
  let hidden = false;
  let updates = Promise.resolve();
  let pendingUpdates = 0;
  let abort = null;
  const aborted = new Promise((_, reject) => {
    abort = () => reject(new Error("The renderer was destroyed"));
  });
  aborted.catch(() => {});
  const fontReading = new AbortController();

  let frame = 0;
  let timer = 0;
  let settleTimer = 0;
  let picture = null;
  let pictureCheckedAt = 0;
  let repaint = true;
  let drawnTime = NaN;
  let finishedDraws = 0;
  let failedDraws = 0;
  let checkedDraws = 0;
  let waitingMs = 0;
  let tickedAt = 0;

  const active = () => !destroyed && script.isCurrentSelection();

  /** Waits for a promise, but not forever and not after destroy(). */
  const answerOf = (promise) => {
    let timeoutId = 0;
    const timeout = new Promise((_, reject) => {
      const wait = (steps) => {
        if (!steps) reject(new Error("JASSUB does not answer"));
        else timeoutId = setTimeout(wait, ANSWER_STEP_MS, steps - 1);
      };
      wait(ANSWER_STEPS);
    });
    return Promise.race([promise, timeout, aborted]).finally(() => clearTimeout(timeoutId));
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    abort();
    fontReading.abort();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    clearTimeout(settleTimer);
    // Not awaited: a worker that never started does not answer this either.
    instance?.destroy().catch(() => {});
    instance = null;
    canvas?.remove();
  };

  const stop = (error) => {
    if (destroyed) return;
    destroy();
    disableJassub();
    // Otherwise the pending setBody() reports it, with the script to go on with.
    if (!pendingUpdates) onFailure(error);
  };

  const loadFonts = async (letters) => {
    let wanted = true;
    try {
      return await answerOf(loadSystemFonts(letters, () => wanted));
    } catch (_) {
      return null;
    } finally {
      wanted = false;
    }
  };

  /** The text for libass and the fonts it lacks, or why it cannot draw the script. */
  const prepare = async (next) => {
    const content = String(next.stripSdh ? stripAssSubtitleSdh(next.body) : next.body)
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .replace(/\0/g, "");
    const hasDialogue =
      // libass skips "dialogue:" and "Dialogue :".
      /^[ \t]*\[Events\][ \t]*$/im.test(content) && /^[ \t]*Dialogue:/m.test(content);
    if (!hasDialogue && !next.allowEmpty) return failure("ass-renderer-empty-script");
    const letters = findUncoveredLetters(content);
    const fonts = letters.size ? await loadFonts(letters) : [];
    return fonts ? { ok: true, content, fonts } : failure("ass-renderer-missing-letters");
  };

  const repaintTwice = () => {
    repaint = true;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      repaint = true;
    }, SETTLE_MS);
  };

  /** The script is on screen by now. It changes to these fonts, or stays as it is. */
  const addAttachedFonts = async () => {
    try {
      const fonts = await readAttachedFonts(fontReading.signal);
      if (destroyed || !fonts.length) return;
      // All at once, because libass opens every font again after each call.
      await answerOf(instance.renderer.addFonts(fonts));
      repaintTwice();
    } catch (error) {
      if (!destroyed) console.warn("The fonts of the video file are not used", error);
    }
  };

  const syncPicture = () => {
    const next = getPicture();
    // During a seek AVPlay must not be asked. The last picture still fits.
    if (!next) return;
    // AVPlay tells the picture only after it has opened the video, so reading
    // the fonts does not delay that.
    if (!picture) void addAttachedFonts();
    if (picture && Object.keys(next).every((side) => next[side] === picture[side])) return;
    picture = next;
    for (const side of Object.keys(next)) canvas.style[side] = `${next[side]}px`;
    repaintTwice();
  };

  const draw = (time) => {
    // JASSUB drops a repaint while it is drawing, so that request has to wait.
    const forced = repaint && !instance.busy;
    const counted = !instance.busy;
    const before = finishedDraws;
    if (forced) repaint = false;
    drawnTime = time;
    void instance
      .manualRender({ mediaTime: time, width: picture.width, height: picture.height }, forced)
      .then(() => {
        // JASSUB only logs a failed draw. Then its frame callback is not called.
        if (!counted || destroyed) return;
        failedDraws = finishedDraws === before ? failedDraws + 1 : 0;
        if (failedDraws) repaint = true;
        if (failedDraws >= MAX_FAILED_DRAWS) stop(new Error("JASSUB cannot draw"));
      })
      .catch(stop);
  };

  const watchWorker = (now) => {
    // Not longer than a few frames: the time an app was suspended does not count.
    const passed = Math.min(now - tickedAt, 2 * PAUSED_POLL_MS);
    tickedAt = now;
    waitingMs = instance.busy && finishedDraws === checkedDraws ? waitingMs + passed : 0;
    checkedDraws = finishedDraws;
    if (waitingMs > DRAW_TIMEOUT_MS) stop(new Error("JASSUB stopped drawing"));
  };

  const tick = () => {
    if (destroyed) return;
    const now = performance.now();
    watchWorker(now);
    if (destroyed) return;
    if (!hidden) {
      if (!picture || now - pictureCheckedAt > PICTURE_POLL_MS) {
        pictureCheckedAt = now;
        syncPicture();
      }
      const time = readClock(now);
      if (picture && (repaint || time !== drawnTime)) draw(time);
    }
    if (isPaused()) timer = setTimeout(tick, PAUSED_POLL_MS);
    else frame = requestAnimationFrame(tick);
  };

  const start = async () => {
    const [runtime, prepared] = await Promise.all([answerOf(loadJassubRuntime()), prepare(script)]);
    if (!prepared.ok) return prepared;
    if (!active()) return failure("ass-renderer-stale");
    canvas = document.createElement("canvas");
    canvas.className = "player-ass-canvas";
    container.textContent = "";
    container.appendChild(canvas);
    instance = new runtime.JASSUB({
      ...runtime.urls,
      canvas,
      subContent: prepared.content,
      fonts: [...runtime.fonts, ...prepared.fonts],
      defaultFont: "Liberation Sans",
      queryFonts: false,
      // The defaults allow more memory than a TV can spare.
      libassMemoryLimit: 32,
      libassGlyphLimit: 1000,
      maxRenderHeight: 1080,
      // Needed for the frame callback below.
      debug: true
    });
    instance.debug.onsubtitleFrameCallback = () => {
      finishedDraws += 1;
    };
    await answerOf(instance.ready);
    return active() ? { ok: true } : failure("ass-renderer-stale");
  };

  const load = async (next, isCurrentRequest) => {
    const stale = () => destroyed || script !== next || !isCurrentRequest();
    if (stale()) return failure("ass-renderer-stale");
    try {
      const prepared = await prepare(next);
      if (!prepared.ok) return stale() ? failure("ass-renderer-stale") : prepared;
      // Also for a request that is out of date by now: these fonts count as loaded.
      if (prepared.fonts.length) await answerOf(instance.renderer.addFonts(prepared.fonts));
      if (stale()) return failure("ass-renderer-stale");
      await answerOf(instance.renderer.setTrack(prepared.content));
      repaintTwice();
      return { ok: true };
    } catch (error) {
      return failure("ass-renderer-parse-failed", error?.message || String(error || ""));
    }
  };

  return {
    get sourceBody() {
      return script.body;
    },
    get stripSdh() {
      return Boolean(script.stripSdh);
    },
    get token() {
      return Number(script.selectionToken || 0);
    },
    get active() {
      return active();
    },
    /** Whether setBody() can load the next script. It waits for a start that still runs. */
    get reusable() {
      return !destroyed;
    },
    // Like Android TV: the text stays where the author put it.
    supportsPlacement: false,
    init() {
      const first = script;
      const starting = isJassubSupported()
        ? start().catch((error) => {
            const detail = error?.message || String(error || "");
            // Another script may work. Any other reason would only repeat the wait.
            if (!destroyed && !/rejected the subtitle/.test(detail)) disableJassub();
            return failure("ass-renderer-load-failed", detail);
          })
        : Promise.resolve(failure("ass-renderer-unsupported"));
      const update = starting.then((result) => {
        if (result.ok) {
          tickedAt = performance.now();
          repaintTwice();
          tick();
        } else destroy();
        return { ...result, superseded: script !== first };
      });
      updates = update;
      return update;
    },
    /**
     * Loads another script into the running worker. The old one stays until then.
     * A later call replaces this one, which then resolves as superseded.
     */
    setBody(next, isCurrentRequest) {
      script = next;
      pendingUpdates += 1;
      const update = updates
        .then(() => load(next, isCurrentRequest))
        .then((result) => {
          pendingUpdates -= 1;
          return { ...result, superseded: script !== next };
        });
      updates = update;
      return update;
    },
    /** Delay in milliseconds; positive = later. */
    setDelay(delayMs) {
      if (!instance || !active()) return false;
      instance.timeOffset = -Number(delayMs || 0) / 1000;
      repaint = true;
      return true;
    },
    show() {
      hidden = false;
      repaint = true;
      if (canvas) canvas.style.visibility = "";
    },
    hide() {
      hidden = true;
      if (canvas) canvas.style.visibility = "hidden";
    },
    destroy
  };
}
