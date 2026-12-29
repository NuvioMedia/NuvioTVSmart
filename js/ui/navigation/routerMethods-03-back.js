import { requestAppExit } from "./appExit.js";
import * as internals from "./router.js";

const HISTORY_BACK_FALLBACK_MS = 220;

function getTimerApi() {
  const schedule =
    typeof globalThis?.setTimeout === "function"
      ? globalThis.setTimeout
      : typeof window?.setTimeout === "function"
        ? window.setTimeout.bind(window)
        : null;
  const cancel =
    typeof globalThis?.clearTimeout === "function"
      ? globalThis.clearTimeout
      : typeof window?.clearTimeout === "function"
        ? window.clearTimeout.bind(window)
        : null;
  return { schedule, cancel };
}

function detachScreenTrailerIframesForHistoryBack(screen) {
  if (!screen) {
    return;
  }
  try {
    if (typeof screen.clearHomeTrailerLayers === "function") {
      screen.clearHomeTrailerLayers();
    }
    if (typeof screen.stopTrailerPlaybackForNavigation === "function") {
      screen.stopTrailerPlaybackForNavigation();
    }
  } catch (_) {}
}

function notifyRouteChanged() {
  if (typeof globalThis.dispatchEvent === "function" && typeof Event === "function") {
    globalThis.dispatchEvent(new Event("nuvio-route-changed"));
  }
}

export function createRouterMethods03() {
  const { getStackEntryRoute, getStackEntryParams } = internals;

  return {
    cancelPendingHistoryBackFallback() {
      if (this._historyBackFallbackOwnsSkipConsume) {
        this._historyBackFallbackOwnsSkipConsume = false;
        this.skipConsumeNextPopstate = false;
      }
      if (!this._historyBackFallbackTimer) {
        return;
      }
      const { cancel } = getTimerApi();
      try {
        cancel?.(this._historyBackFallbackTimer);
      } catch (_) {}
      this._historyBackFallbackTimer = null;
    },
    async back(options = {}) {
      if (this.pendingHistoryReturn || this.pendingPostPlayNavigation) {
        return;
      }
      this.cancelPendingHistoryBackFallback();

      const historyBackSeqBeforeConsume = Number(this._historyBackRequestSeq || 0);
      const currentScreen = this.getCurrentScreen();
      const consumeResult = !options?.skipConsume ? currentScreen?.consumeBackRequest?.() : false;
      if (consumeResult) {
        if (consumeResult !== "history" && Number(this._historyBackRequestSeq || 0) === historyBackSeqBeforeConsume) {
          this.suppressNextPopstate();
        }
        return;
      }

      const navigationSequence = Number(this._navigationSequence || 0) + 1;
      this._navigationSequence = navigationSequence;

      if (this.current === "home") {
        requestAppExit();
        return;
      }

      if (!options?.skipHistory && window?.history && typeof window.history.back === "function" && this.historyInitialized) {
        const sourceRoute = this.current;
        const sourceParams = this.currentParams;
        const sourceGuardNavigationId = this.routeReturnBackGuardNavigationId;
        const sourceHistoryState = window.history.state;
        const hadSkipConsume = Boolean(options?.skipConsume);
        if (hadSkipConsume) {
          this.skipConsumeNextPopstate = true;
        }
        // This history traversal is an explicit Router.back() navigation. Clear
        // any stale one-shot or timed popstate suppression (such as an overlay
        // dismiss <700 ms earlier) so its popstate is not swallowed and
        // re-pushed onto browser history.
        this.ignoreNextPopstate = false;
        this.suppressPopstateUntil = 0;
        // Detach active trailer iframes before history.back() so a YouTube
        // embed cannot keep focus or consume the shared joint session history.
        detachScreenTrailerIframesForHistoryBack(currentScreen);
        this._historyBackRequestSeq = Number(this._historyBackRequestSeq || 0) + 1;
        window.history.back();

        const { schedule } = getTimerApi();
        if (
          typeof schedule === "function" &&
          this.current === sourceRoute &&
          this.currentParams === sourceParams &&
          this.routeReturnBackGuardNavigationId === sourceGuardNavigationId
        ) {
          this._historyBackFallbackOwnsSkipConsume = hadSkipConsume;
          this._historyBackFallbackTimer = schedule(() => {
            this._historyBackFallbackTimer = null;
            this._historyBackFallbackOwnsSkipConsume = false;
            if (
              this.pendingHistoryReturn ||
              this.pendingPostPlayNavigation ||
              this.current !== sourceRoute ||
              this.currentParams !== sourceParams ||
              this.routeReturnBackGuardNavigationId !== sourceGuardNavigationId
            ) {
              if (hadSkipConsume) {
                this.skipConsumeNextPopstate = false;
              }
              return;
            }
            const liveState = window?.history?.state;
            if (liveState !== sourceHistoryState && String(liveState?.route || "") !== sourceRoute) {
              return;
            }
            if (hadSkipConsume) {
              this.skipConsumeNextPopstate = false;
            }
            this.suppressNextPopstate?.();
            void this.back({ skipConsume: true, skipHistory: true, syncHistoryState: true });
          }, HISTORY_BACK_FALLBACK_MS);
        }
        return;
      }

      if (this.stack.length === 0) {
        if (this.current && this.current !== "home" && this.routes.home) {
          const previousRoute = this.current;
          const guardId = this.beginRouteReturnBackGuard?.(true);
          try {
            this.routes[this.current].cleanup?.();
            this.current = "home";
            this.currentParams = {};
            notifyRouteChanged();
            await this.routes.home.mount(
              {},
              {
                isBackNavigation: true,
                previousRoute
              }
            );
          } finally {
            this.completeRouteReturnBackGuard?.(guardId);
          }
          if (
            options?.syncHistoryState &&
            this.current === "home" &&
            window?.history &&
            typeof window.history.replaceState === "function"
          ) {
            window.history.replaceState({ route: "home", params: {}, previousRoute, stackDepth: 0 }, "");
          }
          this.persistWebOsResumeRoute("home", {});
          return;
        }

        requestAppExit();
        return;
      }

      const previous = this.stack[this.stack.length - 1];
      const previousRoute = getStackEntryRoute(previous);
      const previousParams = getStackEntryParams(previous);
      const previousEntry = this.routes[previousRoute];

      if (!previousRoute || !previousEntry) {
        return;
      }

      let previousScreen = previousEntry;
      if (previousEntry.__nuvioChunkedRoute) {
        previousScreen = typeof this.resolveRouteScreen === "function" ? await this.resolveRouteScreen(previousRoute) : previousEntry;
        if (!previousScreen) {
          return;
        }
        if (this._navigationSequence !== navigationSequence) {
          return;
        }
      }
      this.stack.pop();

      const fromRoute = this.current;
      const guardId = this.beginRouteReturnBackGuard?.(true);
      try {
        this.captureCurrentRouteState();
        this.routes[this.current].cleanup?.();
        this.current = previousRoute;
        this.currentParams = previousParams;
        notifyRouteChanged();
        const navigationContext = this.resolveNavigationContext(previousRoute, previousParams, {
          isBackNavigation: true,
          previousRoute: fromRoute
        });

        await previousScreen.mount(previousParams, navigationContext);
      } finally {
        this.completeRouteReturnBackGuard?.(guardId);
      }
      if (
        options?.syncHistoryState &&
        this.current === previousRoute &&
        this.currentParams === previousParams &&
        window?.history &&
        typeof window.history.replaceState === "function"
      ) {
        window.history.replaceState(
          { route: this.current, params: this.currentParams, previousRoute: fromRoute || null, stackDepth: this.stack.length },
          ""
        );
      }
      this.persistWebOsResumeRoute(this.current, this.currentParams);
    },
    getCurrent() {
      return this.current;
    },
    getCurrentScreen() {
      if (!this.current) {
        return null;
      }
      return this.routes[this.current] || null;
    }
  };
}
