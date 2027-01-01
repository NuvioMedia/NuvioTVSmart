import { Router } from "./routerState.js";
import { focusWithoutScroll } from "./focusWithoutScroll.js";
import { Platform } from "../../platform/index.js";

// Hold detection must use when the key was pressed/released, not when a busy main thread got to the
// event: a late keyup would otherwise turn a short OK press into a long press (Android uses key events too).
function keyEventTime(event) {
  const timeStamp = Number(event?.timeStamp);
  return Number.isFinite(timeStamp) && timeStamp > 0 ? timeStamp : 0;
}

function buildNormalizedEvent(event) {
  const normalizedKey = Platform.normalizeKey(event);
  const normalizedCode = Number(normalizedKey.keyCode || 0);

  return {
    key: normalizedKey.key,
    code: normalizedKey.code,
    keyName: normalizedKey.keyName,
    target: event?.target || null,
    altKey: Boolean(event?.altKey),
    ctrlKey: Boolean(event?.ctrlKey),
    shiftKey: Boolean(event?.shiftKey),
    metaKey: Boolean(event?.metaKey),
    repeat: Boolean(event?.repeat),
    defaultPrevented: Boolean(event?.defaultPrevented),
    isComposing: Boolean(event?.isComposing),
    keyCode: normalizedCode,
    which: normalizedCode,
    originalKeyCode: Number(normalizedKey.originalKeyCode || event?.keyCode || 0),
    keyDownDurationMs: 0,
    preventDefault: () => {
      if (typeof event?.preventDefault === "function") {
        event.preventDefault();
      }
    },
    stopPropagation: () => {
      if (typeof event?.stopPropagation === "function") {
        event.stopPropagation();
      }
    },
    stopImmediatePropagation: () => {
      if (typeof event?.stopImmediatePropagation === "function") {
        event.stopImmediatePropagation();
      }
    }
  };
}

function hasActiveModal() {
  return Boolean(globalThis?.document?.body?.classList?.contains("nuvio-modal-open"));
}

const BACK_DEBOUNCE_MS = 250;
const VIDAA_KEY_RELEASE_RECOVERY_MS = 1000;

function isVidaaDpadKey(event) {
  return (
    Platform.isVidaa() && (event.keyCode === 13 || (event.keyCode >= 37 && event.keyCode <= 40))
  );
}

function consumeEvent(event) {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
}

function nativeTextKeyIdentity(event) {
  const code = Number(event.keyCode || 0);
  return [27, 461, 10009].includes(code) ? "back" : `code:${code}`;
}

export const FocusEngine = {
  lastBackHandledAt: 0,
  lastPointerFocusTarget: null,
  pointerMoveFrame: null,
  pendingPointerMoveEvent: null,
  activeKeyDownStartedAt: new Map(),
  activeBackKeyIdentities: new Set(),
  nativeTextKeyIdentities: new Set(),
  vidaaKeyLastSeenAt: new Map(),
  overlayHandler: null,

  setOverlayHandler(handler) {
    this.overlayHandler = handler || null;
  },

  // webOS delivers the remote Back through browser history instead of a key
  // event, so the Router asks the active overlay before navigating.
  consumeOverlayBack() {
    return this.overlayHandler?.consumeBackRequest?.() === true;
  },

  init() {
    this.boundHandleKey = this.handleKey.bind(this);
    this.boundHandleKeyUp = this.handleKeyUp.bind(this);
    // Android drops the keys of a window that lost focus. A TV can background
    // the app with a key still held, so its keyup never arrives; drop the
    // tracking here too or the Back latch swallows the next Back press.
    this.boundResetActiveKeys = this.resetActiveKeys.bind(this);
    this.boundResetActiveKeysWhenHidden = () => {
      if (document.hidden || document.webkitHidden) {
        this.boundResetActiveKeys();
      }
    };
    this.boundHandlePointerMove = this.handlePointerMove.bind(this);
    this.boundHandlePointerClick = this.handlePointerClick.bind(this);
    document.addEventListener("keydown", this.boundHandleKey, true);
    document.addEventListener("keyup", this.boundHandleKeyUp, true);
    window.addEventListener("blur", this.boundResetActiveKeys);
    document.addEventListener("visibilitychange", this.boundResetActiveKeysWhenHidden);
    document.addEventListener("webkitvisibilitychange", this.boundResetActiveKeysWhenHidden);
    if (Platform.isWebOS()) {
      document.addEventListener("mousemove", this.boundHandlePointerMove, true);
      document.addEventListener("pointermove", this.boundHandlePointerMove, true);
      document.addEventListener("click", this.boundHandlePointerClick, true);
      document.documentElement?.classList?.add("webos-pointer-remote");
      document.body?.classList?.add("webos-pointer-remote");
    }
  },

  handleBack(event, normalizedEvent = buildNormalizedEvent(event)) {
    const now = Date.now();
    const elapsedSinceHandled = now - Number(this.lastBackHandledAt || 0);
    if (normalizedEvent.repeat || elapsedSinceHandled < BACK_DEBOUNCE_MS) {
      normalizedEvent.preventDefault();
      normalizedEvent.stopPropagation();
      normalizedEvent.stopImmediatePropagation();
      Router.consumeRouteReturnBackGuard?.();
      return;
    }
    this.lastBackHandledAt = now;

    normalizedEvent.preventDefault();
    normalizedEvent.stopPropagation();
    normalizedEvent.stopImmediatePropagation();

    if (Router.consumeRouteReturnBackGuard?.()) {
      return;
    }

    const currentScreen = Router.getCurrentScreen();
    const consumeResult = currentScreen?.consumeBackRequest?.();
    if (consumeResult) {
      if (consumeResult === "history") {
        return;
      }
      Router.suppressNextPopstate?.();
      return;
    }

    if (hasActiveModal()) {
      Router.suppressNextPopstate?.();
      return;
    }

    Router.back();
  },

  handleKey(event) {
    if (event?.target && !document.contains(event.target)) {
      return;
    }

    const normalizedEvent = buildNormalizedEvent(event);
    if (Platform.handleTextInputKey(normalizedEvent)) {
      const identity = nativeTextKeyIdentity(normalizedEvent);
      this.nativeTextKeyIdentities.add(identity);
      this.activeKeyDownStartedAt.delete(identity);
      return;
    }
    if (hasActiveModal()) {
      return;
    }

    const keyIdentity = this.getKeyIdentity(normalizedEvent);
    if (keyIdentity && Platform.isVidaa()) {
      this.syncVidaaKeyCycle(keyIdentity, normalizedEvent);
    }
    if (keyIdentity && (!normalizedEvent.repeat || !this.activeKeyDownStartedAt.has(keyIdentity))) {
      this.activeKeyDownStartedAt.set(keyIdentity, {
        at: Date.now(),
        timeStamp: keyEventTime(event)
      });
    }

    const overlay = this.overlayHandler;
    if (overlay?.isFocused?.() && overlay.handleKeyDown?.(normalizedEvent)) {
      normalizedEvent.preventDefault();
      normalizedEvent.stopPropagation();
      normalizedEvent.stopImmediatePropagation();
      return;
    }

    if (
      Platform.isBackEvent({
        target: normalizedEvent.target,
        key: normalizedEvent.key,
        code: normalizedEvent.code,
        keyName: normalizedEvent.keyName,
        keyCode: normalizedEvent.keyCode,
        originalKeyCode: normalizedEvent.originalKeyCode
      })
    ) {
      // Samsung TV delivers the mandatory Back key through keydown/keyup. A
      // held remote key can emit another keydown after the 250 ms timing
      // debounce, while the first Player -> Sources transition is still
      // mounting. Treat one keydown/keyup cycle as one Android-style Back
      // action; a later press is released first and therefore remains valid.
      // Samsung exposes the mandatory TV Back key through a few equivalent
      // DOM representations (10009, 461, Back, XF86Back). They are one
      // Android-style action, not separate keys. Canonicalize them before the
      // key-cycle latch so an alias change cannot navigate a second route.
      const backKeyIdentity = "back";
      if (this.activeBackKeyIdentities.has(backKeyIdentity)) {
        normalizedEvent.preventDefault();
        normalizedEvent.stopPropagation();
        normalizedEvent.stopImmediatePropagation();
        Router.consumeRouteReturnBackGuard?.();
        return;
      }
      this.activeBackKeyIdentities.add(backKeyIdentity);
      this.handleBack(event, normalizedEvent);
      return;
    }

    if (isVidaaDpadKey(normalizedEvent)) {
      // The VIDAA browser moves its own focus on these keys.
      consumeEvent(normalizedEvent);
      if (normalizedEvent.keyCode === 13 && normalizedEvent.repeat) return;
    }

    const currentScreen = Router.getCurrentScreen();
    const isUp =
      normalizedEvent.keyCode === 38 ||
      String(normalizedEvent.key || "").toLowerCase() === "arrowup" ||
      String(normalizedEvent.keyName || "").toLowerCase() === "up";

    if (currentScreen?.onKeyDown) {
      let beforeFocused = null;
      if (isUp && this.overlayHandler?.isAvailable?.()) {
        beforeFocused =
          currentScreen.container?.querySelector?.(".focused") || document.activeElement || null;
      }
      let result;
      try {
        result = currentScreen.onKeyDown(normalizedEvent);
      } catch (error) {
        console.warn("Screen keydown handler failed", error);
      }
      if (result && typeof result.then === "function") {
        result.catch((error) => {
          console.warn("Screen keydown handler failed", error);
        });
      }
      if (isUp && beforeFocused && this.overlayHandler?.isAvailable?.() && !hasActiveModal()) {
        const afterFocused =
          currentScreen.container?.querySelector?.(".focused") || document.activeElement || null;
        if (afterFocused === beforeFocused && beforeFocused.isConnected !== false) {
          if (this.overlayHandler.focusFromContent?.(beforeFocused)) {
            normalizedEvent.preventDefault();
            normalizedEvent.stopPropagation();
          }
        }
      }
    }
  },

  handleKeyUp(event) {
    const normalizedEvent = buildNormalizedEvent(event);
    const keyIdentity = this.getKeyIdentity(normalizedEvent);
    this.vidaaKeyLastSeenAt.delete(keyIdentity);
    const textIdentity = nativeTextKeyIdentity(normalizedEvent);
    if (
      this.nativeTextKeyIdentities.delete(textIdentity) ||
      Platform.handleTextInputKey(normalizedEvent, { keyUp: true })
    ) {
      this.activeKeyDownStartedAt.delete(textIdentity);
      normalizedEvent.stopPropagation();
      normalizedEvent.stopImmediatePropagation();
      return;
    }
    if (
      Platform.isBackEvent({
        target: normalizedEvent.target,
        key: normalizedEvent.key,
        code: normalizedEvent.code,
        keyName: normalizedEvent.keyName,
        keyCode: normalizedEvent.keyCode,
        originalKeyCode: normalizedEvent.originalKeyCode
      })
    ) {
      this.activeBackKeyIdentities.delete("back");
    }
    if (event?.target && !document.contains(event.target)) return;
    if (hasActiveModal()) {
      if (keyIdentity) {
        this.activeKeyDownStartedAt.delete(keyIdentity);
      }
      return;
    }

    if (keyIdentity) {
      const started = this.activeKeyDownStartedAt.get(keyIdentity);
      const releasedAt = keyEventTime(event);
      normalizedEvent.keyDownDurationMs = started
        ? Math.max(
            0,
            started.timeStamp && releasedAt
              ? releasedAt - started.timeStamp
              : Date.now() - started.at
          )
        : 0;
      this.activeKeyDownStartedAt.delete(keyIdentity);
    }

    if (this.overlayHandler?.isFocused?.()) {
      return;
    }
    if (isVidaaDpadKey(normalizedEvent)) consumeEvent(normalizedEvent);

    const currentScreen = Router.getCurrentScreen();
    if (!currentScreen?.onKeyUp) {
      return;
    }
    Promise.resolve(currentScreen.onKeyUp(normalizedEvent)).catch((error) => {
      console.warn("Screen keyup handler failed", error);
    });
  },

  resetActiveKeys() {
    this.activeBackKeyIdentities.clear();
    this.activeKeyDownStartedAt.clear();
    this.nativeTextKeyIdentities.clear();
    this.vidaaKeyLastSeenAt.clear();
  },

  // VIDAA firmware can omit KeyboardEvent.repeat, and its overlays can swallow a
  // keyup. Rebuild `repeat` from the key cycle, and expire a cycle gone silent.
  syncVidaaKeyCycle(identity, event) {
    const now = Date.now();
    const lastSeenAt = this.vidaaKeyLastSeenAt.get(identity);
    if (
      lastSeenAt != null &&
      (now < lastSeenAt || now - lastSeenAt >= VIDAA_KEY_RELEASE_RECOVERY_MS)
    ) {
      this.activeKeyDownStartedAt.delete(identity);
      if (identity === "back") this.activeBackKeyIdentities.delete(identity);
    }
    this.vidaaKeyLastSeenAt.set(identity, now);
    if (isVidaaDpadKey(event)) {
      const held = this.activeKeyDownStartedAt.has(identity);
      event.repeat = held || (event.keyCode === 13 && event.repeat);
    }
  },

  getKeyIdentity(event) {
    if (Platform.isBackEvent(event)) {
      return "back";
    }
    const keyCode = Number(event?.keyCode || event?.which || 0);
    if (keyCode) {
      return `code:${keyCode}`;
    }
    const key = String(event?.key || event?.code || event?.keyName || "").trim();
    return key ? `key:${key}` : "";
  },

  getPointerFocusable(event) {
    const target =
      event?.target?.closest?.(".focusable") ||
      event?.target?.closest?.(
        "button, [role='button'], a[href], input, textarea, select, [data-action], [data-action-id]"
      );
    if (!target || !(target instanceof HTMLElement) || !document.contains(target)) {
      return null;
    }
    if (
      target.disabled ||
      target.classList.contains("is-disabled") ||
      target.classList.contains("disabled") ||
      target.getAttribute("aria-disabled") === "true"
    ) {
      return null;
    }
    const rect = target.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    return target;
  },

  focusPointerTarget(target, event = null) {
    if (!target) {
      return false;
    }
    if (hasActiveModal() && !target.closest?.(".nuvio-dialog-backdrop")) {
      return false;
    }
    const currentScreen = Router.getCurrentScreen();
    const screenContainer =
      currentScreen?.container instanceof HTMLElement
        ? currentScreen.container
        : target.closest(".screen");
    if (screenContainer && !screenContainer.contains(target)) {
      return false;
    }

    const focusRoot = screenContainer || document;
    focusRoot.querySelectorAll?.(".focused")?.forEach((node) => {
      if (node !== target) {
        node.classList.remove("focused");
      }
    });
    target.classList.add("focused");
    focusWithoutScroll(target);
    currentScreen?.onPointerFocus?.(target, event);
    this.lastPointerFocusTarget = target;
    return true;
  },

  handlePointerMove(event) {
    if (!Platform.isWebOS()) {
      return;
    }
    this.pendingPointerMoveEvent = event;
    if (this.pointerMoveFrame) {
      return;
    }
    const run = () => {
      this.pointerMoveFrame = null;
      const pendingEvent = this.pendingPointerMoveEvent;
      this.pendingPointerMoveEvent = null;
      this.processPointerMove(pendingEvent);
    };
    if (typeof requestAnimationFrame === "function") {
      this.pointerMoveFrame = requestAnimationFrame(run);
    } else {
      this.pointerMoveFrame = setTimeout(run, 16);
    }
  },

  processPointerMove(event) {
    if (!Platform.isWebOS()) {
      return;
    }
    const currentScreen = Router.getCurrentScreen();
    currentScreen?.onPointerMove?.(event);
    const target = this.getPointerFocusable(event);
    const activeElement = document.activeElement;
    // Hover must not end an editing session while the Magic Remote travels
    // toward the system keyboard. Explicit clicks and D-pad navigation still
    // move focus through their existing handlers.
    if (
      activeElement !== target &&
      activeElement?.matches?.(
        "input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='password'], input[type='url'], input[type='tel'], input[type='number'], textarea"
      ) &&
      !activeElement.disabled &&
      !activeElement.readOnly
    ) {
      return;
    }
    if (!target || target === this.lastPointerFocusTarget) {
      return;
    }
    if (hasActiveModal() && !target.closest?.(".nuvio-dialog-backdrop")) {
      return;
    }
    this.focusPointerTarget(target, event);
  },

  handlePointerClick(event) {
    if (!Platform.isWebOS()) {
      return;
    }
    const target = this.getPointerFocusable(event);
    const currentScreen = Router.getCurrentScreen();
    if (!target) {
      const handled = currentScreen?.onPointerSurfaceActivate?.(event?.target, event);
      if (handled && typeof handled.then === "function") {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        event?.stopImmediatePropagation?.();
        handled.catch((error) => console.warn("Screen pointer surface handler failed", error));
      } else if (handled) {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        event?.stopImmediatePropagation?.();
      }
      return;
    }
    if (hasActiveModal() && !target.closest?.(".nuvio-dialog-backdrop")) {
      return;
    }
    this.focusPointerTarget(target, event);
    if (hasActiveModal()) {
      return;
    }
    if (typeof currentScreen?.onPointerActivate !== "function") {
      return;
    }
    const handled = currentScreen.onPointerActivate(target, event);
    if (handled && typeof handled.then === "function") {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      event?.stopImmediatePropagation?.();
      handled.catch((error) => console.warn("Screen pointer activation failed", error));
      return;
    }
    if (handled) {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      event?.stopImmediatePropagation?.();
    }
  }
};
