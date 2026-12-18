import { isAmbientTrailerPlaying } from "./ambientPlaybackPolicy.js";
import { focusWithoutScroll } from "../navigation/focusWithoutScroll.js";
import { WebOSPlayerExtensions } from "../../platform/webos/webosPlayerExtensions.js";
import { TizenScreenSaver } from "../../platform/tizen/tizenScreenSaver.js";
import { Platform } from "../../platform/index.js";
import { AmbientModeStore } from "../../data/local/ambientModeStore.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { Router } from "../navigation/routerState.js";
import { loadAmbientSlides } from "./ambientCatalogs.js";
import { getTvRuntimePerformanceProfile } from "../../platform/tvRuntimePerformance.js";

export const AMBIENT_MOTIONS = [
  [1, 1.06, 0, 0, 0, 0],
  [1.07, 1.01, 0, 0, 0, 0],
  [1.06, 1.06, -0.025, 0.025, 0, 0],
  [1.06, 1.06, 0.025, -0.025, 0, 0],
  [1.06, 1.06, 0, 0, 0.02, -0.02],
  [1.02, 1.08, 0, -0.025, 0, -0.02],
  [1.02, 1.08, 0, 0.025, 0, 0.02]
];
const BLOCKED_ROUTES = new Set([
  "player",
  "profileSelection",
  "account",
  "experienceModeSelection",
  "essentialAddonSetup",
  "authQrSignIn",
  "authSignIn",
  "serverConnection"
]);
const TIZEN_SCREEN_SAVER_BLOCK_IDLE_MS = 10000;
const AMBIENT_TICK_MS = 1000;
const AMBIENT_CONSTRAINED_TICK_MS = 3000;
const now = () => globalThis.performance?.now?.() ?? Date.now();
function isConstrainedAmbientRuntime() {
  try {
    if (
      typeof getTvRuntimePerformanceProfile === "function" &&
      getTvRuntimePerformanceProfile()?.isPerformanceConstrained === true
    ) {
      return true;
    }
  } catch (_) {}
  try {
    return Boolean(globalThis.document?.body?.classList?.contains("performance-constrained"));
  } catch (_) {
    return false;
  }
}
let lastImageFailure = "";
function logImageFailure(url, reason) {
  let host = "";
  try {
    host = new URL(url).host;
  } catch (_) {
    /* Keep the reason when the URL is not parseable. */
  }
  const key = `${reason}:${host}`;
  if (key === lastImageFailure) return;
  lastImageFailure = key;
  console.warn("Ambient image failed", { reason, host });
}
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit"
]);

// An element that opens the TV's on-screen keyboard while it has focus.
function isTextEntryElement(element) {
  if (!element) return false;
  if (element.isContentEditable) return true;
  const tag = String(element.tagName || "").toUpperCase();
  if (tag === "TEXTAREA") return true;
  return tag === "INPUT" && !NON_TEXT_INPUT_TYPES.has(String(element.type || "text").toLowerCase());
}

function shuffled(values) {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function loadImage(url, signal) {
  return new Promise((resolve) => {
    if (!url || signal.aborted) return resolve(null);
    const image = new Image();
    // Some Tizen engines only complete an image load once it is in the
    // document. Keep it invisible until it is moved into the slide.
    image.setAttribute(
      "style",
      "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none"
    );
    document.body?.appendChild(image);
    let timer;
    const finish = (result) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("style");
      image.remove?.();
      resolve(result);
    };
    const cancel = () => {
      image.onload = null;
      image.onerror = null;
      image.src = "";
      finish(null);
    };
    // onload already proves the image is usable. Some TV engines report
    // naturalWidth as 0 until the image is attached, which left Ambient black.
    image.onload = () => finish(image);
    image.onerror = () => {
      logImageFailure(url, "error");
      finish(null);
    };
    signal.addEventListener("abort", cancel, { once: true });
    timer = setTimeout(() => {
      logImageFailure(url, "timeout");
      cancel();
    }, 10000);
    image.src = url;
  });
}
export const AmbientMode = {
  showing: false,
  slides: [],
  generation: 0,
  lastInteraction: 0,
  swallowedKey: null,
  exiting: false,
  start() {
    if (this.started) return;
    this.started = true;
    this.lastInteraction = now();
    window.addEventListener("keydown", (event) => this.key(event, false), true);
    window.addEventListener("keyup", (event) => this.key(event, true), true);
    for (const type of ["pointerdown", "mousedown", "click", "wheel", "touchstart"])
      document.addEventListener(
        type,
        (event) => {
          this.lastInteraction = now();
          if (this.showing) {
            this.dismiss();
            this.pointerSwallowUntil = now() + 500;
          }
          if (now() < (this.pointerSwallowUntil || 0)) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        },
        { capture: true, passive: false }
      );
    document.addEventListener(
      "mousemove",
      () => {
        if (!this.showing) this.lastInteraction = now();
      },
      true
    );
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.dismiss();
        if (!this.exiting) this.setTizenScreenSaverBlocked(false);
      }
      this.lastInteraction = now();
    });
    if (Platform.isTizen())
      document.addEventListener("nuvio:beforeExitApp", () => {
        // Android drops keepScreenOn with the window; the launcher then owns
        // the screensaver. Re-enabling the Samsung one here lets the TV's
        // black screensaver cover the exit and Smart Hub on sets where it is
        // due, which is the exit black screen reported on Tizen 6 (#1375).
        this.exiting = true;
      });
    this.scheduleNextTick();
    this.tick();
  },
  getTickIntervalMs() {
    return isConstrainedAmbientRuntime() ? AMBIENT_CONSTRAINED_TICK_MS : AMBIENT_TICK_MS;
  },
  scheduleNextTick() {
    if (this.exiting) return;
    const delayMs = this.getTickIntervalMs();
    // A chained timeout picks up a runtime tier change without restarting the
    // mode, and constrained TVs wake the main thread a third as often.
    this.interval = setTimeout(() => {
      this.interval = null;
      if (this.exiting) return;
      // Reschedule first so a throwing tick keeps the chain alive like setInterval.
      this.scheduleNextTick();
      this.tick();
    }, delayMs);
  },
  key(event, up) {
    this.lastInteraction = now();
    const code = event.keyCode || event.key;
    if ((this.swallowedKey === code && (up || event.repeat)) || (!up && this.showing)) {
      this.swallowedKey = up ? null : code;
      this.dismiss();
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    this.swallowedKey = null;
  },
  setTizenScreenSaverBlocked(blocked) {
    if (!Platform.isTizen() || this.exiting) return;
    if (blocked) TizenScreenSaver.block("ambient-mode");
    else TizenScreenSaver.unblock("ambient-mode");
  },
  allowed(settings) {
    const route = Router.getCurrent();
    return (
      settings.enabled &&
      route &&
      !BLOCKED_ROUTES.has(route) &&
      !this.trailerPlaying &&
      !document.hidden
    );
  },
  tick() {
    if (this.exiting) return;
    const route = Router.getCurrent();
    if (BLOCKED_ROUTES.has(route)) {
      // Playback and sign-in routes never show Ambient Mode. Skip the settings
      // read and JSON signature there: one storage parse per second for the
      // whole film competed with AVPlay and key handling (issue #1208). A
      // settings or profile change made on such a route is picked up by the
      // first tick after leaving it.
      this.lastInteraction = now();
      this.idleRoute = route;
      this.setTizenScreenSaverBlocked(false);
      if (this.showing) this.dismiss();
      return;
    }
    const trailerPlaying = isAmbientTrailerPlaying(Router.getCurrentScreen?.());
    if (route !== this.idleRoute || trailerPlaying || this.trailerPlaying !== trailerPlaying) {
      // A completed/paused trailer starts a fresh idle period, as on Android.
      this.lastInteraction = now();
    }
    this.idleRoute = route;
    this.trailerPlaying = trailerPlaying;
    const profileId = ProfileManager.getActiveProfileId();
    let rawAmbientSettings;
    try {
      if (typeof localStorage !== "undefined" && typeof localStorage?.getItem === "function") {
        rawAmbientSettings = localStorage.getItem("ambientModeSettings");
      }
    } catch (_) {
      rawAmbientSettings = undefined;
    }
    let settings;
    let signature;
    if (
      rawAmbientSettings !== undefined &&
      this.cachedAmbientSettings &&
      this.lastAmbientProfileId === profileId &&
      this.lastAmbientRaw === rawAmbientSettings &&
      this.lastAmbientSignature === this.signature
    ) {
      settings = this.cachedAmbientSettings;
      signature = this.signature;
    } else {
      settings = AmbientModeStore.get();
      signature = JSON.stringify([profileId, settings]);
      if (rawAmbientSettings !== undefined) {
        this.cachedAmbientSettings = settings;
        this.lastAmbientProfileId = profileId;
        this.lastAmbientRaw = rawAmbientSettings;
        this.lastAmbientSignature = signature;
      }
    }
    if (signature !== this.signature) {
      this.signature = signature;
      this.generation++;
      this.controller?.abort();
      this.loadingSignature = null;
      this.slides = [];
      this.loadedAt = 0;
      clearTimeout(this.preload);
      this.dismiss();
      if (settings.enabled)
        this.preload = setTimeout(() => {
          void this.refresh();
        }, 20000);
    }
    if (!this.allowed(settings)) {
      this.setTizenScreenSaverBlocked(false);
      if (this.showing) this.dismiss();
      return;
    }
    // The first AppCommon call loads Samsung's plugin synchronously (243 ms on
    // a UE50RU7400), and the first allowed tick lands while Home is mounting.
    // The TV screensaver needs minutes of idle, so wait for a quiet moment.
    if (now() - this.lastInteraction >= TIZEN_SCREEN_SAVER_BLOCK_IDLE_MS)
      this.setTizenScreenSaverBlocked(true);
    if (!this.showing && now() - this.lastInteraction >= settings.timeoutMinutes * 60000)
      this.show();
  },
  async refresh() {
    const signature = this.signature;
    const generation = this.generation;
    if (this.loadingSignature === signature) return;
    this.controller?.abort();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    this.controller = controller;
    this.loadingSignature = signature;
    try {
      const slides = await loadAmbientSlides(
        AmbientModeStore.get().catalogKeys,
        controller?.signal
      );
      if (
        this.generation !== generation ||
        this.signature !== signature ||
        controller?.signal.aborted
      )
        return;
      if (!slides.length) console.warn("Ambient catalog load returned no slides");
      if (slides.length || this.loadedSignature !== signature) this.slides = shuffled(slides);
      this.loadedSignature = signature;
      this.loadedAt = now();
    } catch (error) {
      /* Keep the last successful selection on transient failure. */
      console.warn("Ambient catalog load failed", error);
    } finally {
      if (this.generation === generation && this.controller === controller)
        this.loadingSignature = null;
    }
  },
  show() {
    if (this.showing) return;
    this.showing = true;
    if (Platform.isWebOS())
      WebOSPlayerExtensions.startAmbientKeepAwake(() => this.showing && !document.hidden);
    // On a Tizen 5 set the slide animations advanced but were only seen on
    // screen while something kept requesting frames, so Ambient Mode does.
    if (Platform.isTizen() && typeof requestAnimationFrame === "function") {
      const keepPresenting = () => {
        if (this.showing) requestAnimationFrame(keepPresenting);
      };
      requestAnimationFrame(keepPresenting);
    }
    const screen = Router.getCurrentScreen?.();
    screen?.stopTrailerPlayback?.();
    screen?.cancelFocusedPosterFlow?.();
    screen?.clearFocusedPosterFlowState?.();
    for (const layer of screen?.container?.querySelectorAll?.(
      ".home-trailer-layer, .home-hero-trailer-layer, .home-poster-trailer-layer"
    ) || [])
      screen?.clearTrailerLayer?.(layer);
    if (typeof screen?.dismissDialogsForAmbient === "function") screen.dismissDialogsForAmbient();
    else {
      screen?.closeOptionDialog?.();
      screen?.closeTextDialog?.();
    }
    // Ask owning dialogs to close themselves, preserving their own focus/state cleanup.
    document.dispatchEvent(new CustomEvent("nuvio:ambient-shown"));
    this.previousScreen = screen;
    this.previousProfileId = ProfileManager.getActiveProfileId();
    this.previousFocus = document.activeElement;
    // Android hides the on-screen keyboard when Ambient Mode starts. On TVs the
    // keyboard follows the focused text field, so release it; the field keeps
    // its D-pad highlight and is not refocused afterwards, so it stays closed.
    this.previousFocusWasTextEntry = isTextEntryElement(this.previousFocus);
    if (this.previousFocusWasTextEntry) this.previousFocus.blur?.();
    const root = document.createElement("div");
    root.className = "ambient-mode";
    root.setAttribute("role", "presentation");
    document.body.appendChild(root);
    this.root = root;
    if (
      this.loadedSignature !== this.signature ||
      now() - this.loadedAt > 1800000 ||
      !this.slides.length
    )
      void this.refresh();
    else this.slides = shuffled(this.slides);
    // Image loading only needs DOM cancellation events, available on older TV engines too.
    this.slideSignal = document.createDocumentFragment();
    this.slideSignal.aborted = false;
    this.index = 0;
    this.misses = 0;
    void this.nextSlide(this.slideSignal);
  },
  async nextSlide(signal) {
    if (signal.aborted || !this.showing) return;
    if (!this.slides.length) {
      this.slideTimer = setTimeout(() => {
        void this.nextSlide(signal);
      }, 500);
      return;
    }
    const slide = this.slides[this.index++ % this.slides.length];
    const [backdrop, logo] = await Promise.all([
      loadImage(slide.backdropUrl, signal),
      loadImage(slide.logoUrl, signal)
    ]);
    if (signal.aborted || !this.showing) return;
    if (!backdrop) {
      this.misses++;
      const delay = this.misses >= this.slides.length ? 15000 : 0;
      if (delay) this.misses = 0;
      this.slideTimer = setTimeout(() => {
        void this.nextSlide(signal);
      }, delay);
      return;
    }
    this.misses = 0;
    const motions = AMBIENT_MOTIONS.filter((motion) => motion !== this.motion);
    this.motion = motions[Math.floor(Math.random() * motions.length)];
    const [a, b, x, y, u, v] = this.motion;
    const stage = document.createElement("div");
    stage.className = "ambient-slide";
    stage.style.setProperty("--ambient-from", `translate(${x * 100}%,${u * 100}%) scale(${a})`);
    stage.style.setProperty("--ambient-to", `translate(${y * 100}%,${v * 100}%) scale(${b})`);
    backdrop.className = "ambient-backdrop";
    stage.appendChild(backdrop);
    const shade = document.createElement("div");
    shade.className = "ambient-shade";
    stage.appendChild(shade);
    const copy = document.createElement("div");
    copy.className = "ambient-copy";
    const title = logo || document.createElement("div");
    title.className = logo ? "ambient-logo ambient-title" : "ambient-title";
    if (!logo) title.textContent = slide.title;
    else title.alt = slide.title;
    copy.appendChild(title);
    if (slide.genres.length) {
      const genres = document.createElement("div");
      genres.className = "ambient-genres";
      genres.textContent = slide.genres.join("  •  ");
      copy.appendChild(genres);
    }
    stage.appendChild(copy);
    this.root.textContent = "";
    this.root.appendChild(stage);
    clearTimeout(this.paintTimer);
    this.paintTimer = setTimeout(() => {
      this.paintTimer = 0;
      if (signal.aborted || !this.showing || !stage.isConnected) return;
      const opacity = globalThis.getComputedStyle?.(backdrop)?.opacity;
      if (Number(opacity) !== 0) return;
      stage.classList.add("ambient-static");
    }, 500);
    this.slideTimer = setTimeout(() => {
      void this.nextSlide(signal);
    }, 13250);
  },
  dismiss() {
    if (Platform.isWebOS()) WebOSPlayerExtensions.stopAmbientKeepAwake();
    if (!this.showing) return;
    this.showing = false;
    this.lastInteraction = now();
    if (this.slideSignal) {
      this.slideSignal.aborted = true;
      this.slideSignal.dispatchEvent(new Event("abort"));
      this.slideSignal = null;
    }
    clearTimeout(this.slideTimer);
    clearTimeout(this.paintTimer);
    this.paintTimer = 0;
    this.root?.remove();
    this.root = null;
    const canRestoreFocus =
      Router.getCurrentScreen?.() === this.previousScreen &&
      ProfileManager.getActiveProfileId() === this.previousProfileId;
    if (canRestoreFocus && this.previousFocusWasTextEntry) {
      // Leave the keyboard closed, as Android does.
    } else if (
      canRestoreFocus &&
      this.previousFocus?.isConnected &&
      this.previousFocus !== document.body &&
      this.previousFocus !== document.documentElement
    ) {
      focusWithoutScroll(this.previousFocus);
    } else if (canRestoreFocus) {
      this.previousScreen?.applyFocus?.();
    }
    this.previousFocus = null;
    this.previousFocusWasTextEntry = false;
    this.previousScreen = null;
    this.previousProfileId = null;
  }
};
