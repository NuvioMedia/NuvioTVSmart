import { requestAppExit } from "./appExit.js";
import * as internals from "./router.js";

// A requested history traversal normally resolves in a few frames. If its
// popstate never arrives, complete the Android-style return in place instead
// of leaving every later Back blocked behind the pending state.
const PENDING_NAVIGATION_FALLBACK_MS = 400;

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

export function createRouterMethods01() {
  const { Platform, RouteStateStore, NON_BACKSTACK_ROUTES, getStackEntryRoute, getStackEntryParams, resolvePendingHistoryReturnParams } =
    internals;

  return {
    cancelPendingNavigationFallback() {
      if (!this._pendingNavigationFallbackTimer) {
        return;
      }
      const { cancel } = getTimerApi();
      try {
        cancel?.(this._pendingNavigationFallbackTimer);
      } catch (_) {}
      this._pendingNavigationFallbackTimer = null;
    },
    armPendingNavigationFallback(pending, kind) {
      this.cancelPendingNavigationFallback();
      const active = kind === "history" ? this.pendingHistoryReturn : this.pendingPostPlayNavigation;
      const { schedule } = getTimerApi();
      if (typeof schedule !== "function" || !pending || active !== pending) {
        return;
      }
      this._pendingNavigationFallbackTimer = schedule(async () => {
        this._pendingNavigationFallbackTimer = null;
        const stillPending = kind === "history" ? this.pendingHistoryReturn : this.pendingPostPlayNavigation;
        if (stillPending !== pending || this.current !== pending.sourceRoute) {
          return;
        }
        try {
          let targetParams = pending.params || {};
          if (kind === "history") {
            const state = window?.history?.state || null;
            if (state?.route === pending.route && (await this.consumePendingHistoryReturn(state))) {
              return;
            }
            this.pendingHistoryReturn = null;
            if (this.current === pending.route) {
              return;
            }
            // A lost traversal leaves browser state on the source route, so only
            // the target's own state may contribute params. The stack entry is
            // the Android back stack destination being restored; the pending
            // params carry the live return fields and win over both.
            targetParams = resolvePendingHistoryReturnParams(pending, state?.route === pending.route ? state : null, pending.stackEntry);
            const targetStackIndex = Number.isInteger(pending.targetStackIndex) ? pending.targetStackIndex : -1;
            if (
              targetStackIndex >= 0 &&
              this.stack.length === Number(pending.stackLength) &&
              getStackEntryRoute(this.stack[targetStackIndex]) === pending.route
            ) {
              this.stack.splice(targetStackIndex);
            }
          } else {
            const state = window?.history?.state || null;
            if (state?.route === pending.expectedRoute && (await this.consumePendingPostPlayNavigation(state))) {
              return;
            }
            this.pendingPostPlayNavigation = null;
            // The browser never applied the traversal, so the entry Android's
            // popUpTo keeps cannot be reached. Rewrite the Player entry as that
            // route; the pending push then mounts the recommendation on top of
            // it, leaving Back on the same root as the popUpTo would.
            if (pending.expectedRoute && typeof window?.history?.replaceState === "function") {
              window.history.replaceState(
                {
                  route: pending.expectedRoute,
                  params: pending.expectedParams || {},
                  previousRoute: null,
                  stackDepth: this.stack.length - 1
                },
                ""
              );
            }
          }
          this.suppressNextPopstate?.();
          await this.navigate(
            pending.route,
            targetParams,
            kind === "postPlay"
              ? pending.options || { skipStackPush: true, isBackNavigation: true }
              : { skipStackPush: true, replaceHistory: true, isBackNavigation: true }
          );
        } catch (error) {
          console.warn("Failed to complete pending navigation", pending.route, error);
        }
      }, PENDING_NAVIGATION_FALLBACK_MS);
    },
    getRouteStateKey(routeName, params = {}) {
      const screen = this.routes[routeName];
      if (!screen?.getRouteStateKey) {
        return null;
      }
      try {
        return screen.getRouteStateKey(params || {});
      } catch (error) {
        console.warn("Failed to resolve route state key", routeName, error);
        return null;
      }
    },
    captureCurrentRouteState() {
      if (!this.current) {
        return;
      }
      const screen = this.routes[this.current];
      if (!screen?.captureRouteState) {
        return;
      }
      const key = this.getRouteStateKey(this.current, this.currentParams);
      if (!key) {
        return;
      }
      try {
        RouteStateStore.set(key, screen.captureRouteState());
      } catch (error) {
        console.warn("Failed to capture route state", this.current, error);
      }
    },
    resolveNavigationContext(routeName, params = {}, options = {}) {
      const screen = this.routes[routeName];
      const key = this.getRouteStateKey(routeName, params);
      const shouldClear = Boolean(screen?.clearRouteStateOnMount?.(params || {}));
      if (shouldClear && key) {
        RouteStateStore.clear(key);
      }
      return {
        restoredState: !shouldClear && key ? RouteStateStore.get(key) : null,
        routeStateKey: key,
        fromHistory: Boolean(options?.fromHistory),
        isBackNavigation: Boolean(options?.isBackNavigation),
        previousRoute: String(options?.previousRoute || "")
      };
    },
    async consumePendingHistoryReturn(state = null) {
      const pending = this.pendingHistoryReturn;
      if (!pending) {
        return false;
      }

      this.pendingHistoryReturn = null;
      this.cancelPendingNavigationFallback();
      // This history traversal is the transition we explicitly requested. Any
      // stale one-shot/timed suppression belongs to a previous event and must not
      // swallow the route that Android would have revealed with popBackStack().
      this.ignoreNextPopstate = false;
      this.suppressPopstateUntil = 0;

      const targetStackIndex = Number.isInteger(pending.targetStackIndex) ? pending.targetStackIndex : this.stack.length - 1;
      const stackEntry = this.stack[targetStackIndex];
      const stackMatches =
        this.stack.length === Number(pending.stackLength) &&
        targetStackIndex >= 0 &&
        getStackEntryRoute(stackEntry) === pending.route &&
        (!pending.stackEntry || stackEntry === pending.stackEntry);
      const routeMatches = state?.route === pending.route;
      const sourceMatches = this.current === pending.sourceRoute;

      if (sourceMatches && stackMatches && routeMatches) {
        this.stack.splice(targetStackIndex);
        const targetParams = resolvePendingHistoryReturnParams(pending, state, stackEntry);
        await this.navigate(pending.route, targetParams, {
          fromHistory: true,
          skipStackPush: true,
          isBackNavigation: true
        });
        return true;
      }

      if (sourceMatches && stackMatches && !state?.route) {
        // A few TV browser builds can emit a null state when the app reaches the
        // first history entry. Keep the requested Android destination instead of
        // allowing the generic no-state path to jump to Home.
        this.stack.splice(targetStackIndex);
        await this.navigate(pending.route, resolvePendingHistoryReturnParams(pending, state, stackEntry), {
          skipStackPush: true,
          replaceHistory: true,
          isBackNavigation: true
        });
        return true;
      }

      if (sourceMatches) {
        // The browser has still completed the one Back traversal, but the route
        // stack changed before its popstate arrived. Let the browser state be
        // authoritative while preventing the old screen from consuming the
        // same event as a second Back request.
        this.skipConsumeNextPopstate = true;
      }
      return false;
    },
    async resumePendingHistoryReturn() {
      // Tizen can freeze a hidden page before the traversal it requested commits,
      // leaving every later Back blocked behind this pending return.
      const pending = this.pendingHistoryReturn;
      if (!pending || this.current !== pending.sourceRoute) {
        return false;
      }
      const completeInPlace = async (state = null) => {
        this.cancelPendingNavigationFallback();
        this.pendingHistoryReturn = null;
        this.skipConsumeNextPopstate = false;
        if (this.current !== pending.sourceRoute || !this.routes[pending.route]) {
          return false;
        }
        const targetStackIndex = Number.isInteger(pending.targetStackIndex) ? pending.targetStackIndex : -1;
        if (
          targetStackIndex >= 0 &&
          this.stack.length === Number(pending.stackLength) &&
          getStackEntryRoute(this.stack[targetStackIndex]) === pending.route
        ) {
          this.stack.splice(targetStackIndex);
        }
        this.suppressNextPopstate?.();
        await this.navigate(
          pending.route,
          resolvePendingHistoryReturnParams(pending, state?.route === pending.route ? state : null, pending.stackEntry),
          {
            skipStackPush: true,
            replaceHistory: true,
            isBackNavigation: true
          }
        );
        return true;
      };
      const state = window?.history?.state || null;
      if (state?.route !== pending.sourceRoute) {
        // The browser moved but its popstate was lost, or history drifted.
        const consumed = await this.consumePendingHistoryReturn(state);
        return consumed ? true : completeInPlace(state);
      }
      const historySteps = this.stack.length - pending.targetStackIndex;
      if (this.stack.length !== Number(pending.stackLength) || historySteps < 1) {
        return completeInPlace();
      }
      try {
        window.history.go(-historySteps);
        this.armPendingNavigationFallback(pending, "history");
        return true;
      } catch (error) {
        console.warn("Failed to resume pending history return", pending.route, error);
        return completeInPlace();
      }
    },
    restoreCurrentHistoryState(previousState = null) {
      if (!window?.history) {
        return;
      }
      const hasPreviousRouteMetadata = Object.prototype.hasOwnProperty.call(previousState || {}, "previousRoute");
      const currentState = {
        route: this.current,
        params: this.currentParams,
        previousRoute: hasPreviousRouteMetadata
          ? previousState.previousRoute || null
          : previousState?.route === this.current
            ? null
            : previousState?.route || null,
        stackDepth: this.stack.length
      };
      // Two consecutive movies share the route but are separate visits.
      const isEarlierVisit = previousState?.stackDepth < currentState.stackDepth;
      if (previousState?.route === currentState.route && !isEarlierVisit && typeof window.history.replaceState === "function") {
        // The browser already points at this route. Replace only the params so a
        // duplicate popstate does not append another identical history entry.
        window.history.replaceState(currentState, "");
        return;
      }
      if (typeof window.history.pushState === "function") {
        // A real late Back moved to an older route. Push the restored current
        // route so the older entry remains reachable on the next Back.
        window.history.pushState(currentState, "");
      }
    },
    init() {
      if (this.popstateBound) {
        return;
      }
      this.popstateBound = true;
      window.addEventListener("popstate", async (event) => {
        const state = event?.state || null;
        if (await this.consumePendingHistoryReturn(state)) {
          return;
        }
        if (await this.consumePendingPostPlayNavigation(state)) {
          return;
        }
        if (this.ignoreNextPopstate) {
          this.ignoreNextPopstate = false;
          return;
        }
        if (Date.now() < Number(this.suppressPopstateUntil || 0)) {
          this.restoreCurrentHistoryState(state);
          return;
        }
        if (this.consumeRouteReturnBackGuard()) {
          // A physical Tizen Back can also move browser history after its key
          // event has already completed an in-app route return. Keep that late
          // popstate on the restored screen instead of letting Home consume it
          // as a second Back and open the sidebar.
          this.restoreCurrentHistoryState(state);
          return;
        }
        if (Platform.isTizen() && this.current === "home" && state?.route === "home") {
          // A native history event can arrive after the timed route-return guard
          // has expired. Home is already restored, so forwarding this redundant
          // transition would make Home consume it as another Back and open the
          // sidebar.
          return;
        }
        if (this._historyBackFallbackTimer && state?.route === this.current && state.stackDepth === this.stack.length) {
          // This is the visit already on screen, restored earlier by the Back
          // fallback. The armed fallback completes the Back still in progress.
          return;
        }
        const shouldSkipConsume = Boolean(this.skipConsumeNextPopstate);
        this.skipConsumeNextPopstate = false;
        const currentScreen = this.getCurrentScreen();
        const shouldLetPlayerReturnToStream =
          this.current === "player" &&
          state?.route === "stream" &&
          currentScreen?.shouldReturnToStreamOnBack?.() !== false &&
          !currentScreen?.hasBackDismissableOverlay?.();
        const consumeResult = !shouldSkipConsume && !shouldLetPlayerReturnToStream ? currentScreen?.consumeBackRequest?.() : false;
        if (consumeResult) {
          if (consumeResult !== "history") {
            this.restoreCurrentHistoryState(state);
          }
          return;
        }
        if (this.current === "home" && (!state?.route || NON_BACKSTACK_ROUTES.has(state.route))) {
          requestAppExit();
          return;
        }
        if (state?.route && this.routes[state.route]) {
          await this.navigate(state.route, state.params || {}, {
            fromHistory: true,
            skipStackPush: true,
            isBackNavigation: true,
            stackDepth: state.stackDepth
          });
          return;
        }
        if (this.current && this.current !== "home" && this.routes.home) {
          await this.navigate(
            "home",
            {},
            {
              fromHistory: true,
              skipStackPush: true,
              isBackNavigation: true
            }
          );
        }
      });
    },
    suppressNextPopstate(durationMs = 700) {
      this.suppressPopstateUntil = Math.max(Number(this.suppressPopstateUntil || 0), Date.now() + Math.max(0, Number(durationMs || 0)));
    },
    ignoreSinglePopstate() {
      this.ignoreNextPopstate = true;
    },
    popToExistingRoute(routeName, fallbackParams = {}, options = {}) {
      const targetRoute = String(routeName || "").trim();
      if (!targetRoute || !this.routes[targetRoute] || this.current === targetRoute) {
        return false;
      }

      const allowSingleIntermediateRoute = Boolean(options?.allowSingleIntermediateRoute);

      if (this.pendingHistoryReturn) {
        return this.pendingHistoryReturn.route === targetRoute;
      }

      if (!this.historyInitialized || !window?.history) {
        return false;
      }

      const currentHistoryRoute = String(window.history.state?.route || "");
      if (currentHistoryRoute && currentHistoryRoute !== this.current) {
        // The current route is still mounting and has not written its browser
        // entry yet. Traversing history here would pop the caller's route instead
        // of the Player/Stream entry; let the conservative replacement path
        // finish the pending navigation first.
        return false;
      }

      const topStackIndex = this.stack.length - 1;
      const topStackRoute = getStackEntryRoute(this.stack[topStackIndex]);
      const targetStackIndex =
        topStackRoute === targetRoute ? topStackIndex : allowSingleIntermediateRoute && topStackIndex > 0 ? topStackIndex - 1 : -1;
      if (targetStackIndex < 0) {
        return false;
      }

      const stackEntry = this.stack[targetStackIndex];
      if (getStackEntryRoute(stackEntry) !== targetRoute) {
        return false;
      }

      if (targetRoute === "detail") {
        // Detail continues under the IMDb id it resolved for a "tmdb:" id, and so do Stream and Player.
        // Its stack entry and its saved state keep the id it was opened with.
        const openedParams = getStackEntryParams(stackEntry);
        const openedItemId = openedParams.itemId;
        const savedParams = RouteStateStore.get(this.getRouteStateKey(targetRoute, openedParams))?.params;
        if (openedItemId && savedParams?.originalItemId === openedItemId && savedParams.itemId === fallbackParams?.itemId) {
          fallbackParams = { ...fallbackParams, itemId: openedItemId };
        }
      }

      if (allowSingleIntermediateRoute && targetRoute === "detail") {
        const targetItemId = String(fallbackParams?.itemId || "").trim();
        const targetItemType = String(fallbackParams?.itemType || "")
          .trim()
          .toLowerCase();
        const stackParams = getStackEntryParams(stackEntry);
        const stackItemId = String(stackParams?.itemId || "").trim();
        const stackItemType = String(stackParams?.itemType || "")
          .trim()
          .toLowerCase();
        if ((targetItemId && stackItemId !== targetItemId) || (targetItemType && stackItemType && stackItemType !== targetItemType)) {
          return false;
        }
      }

      const historySteps = this.stack.length - targetStackIndex;
      if (historySteps > 1 && !allowSingleIntermediateRoute) {
        return false;
      }
      if (
        (historySteps === 1 && typeof window.history.back !== "function") ||
        (historySteps > 1 && typeof window.history.go !== "function")
      ) {
        return false;
      }

      const previousHistoryRoute = String(window.history.state?.previousRoute || "");
      const expectedPreviousRoute = historySteps === 1 ? targetRoute : topStackRoute;
      if (previousHistoryRoute && previousHistoryRoute !== expectedPreviousRoute) {
        // The explicit history predecessor prevents treating a stale stack entry
        // as the Android destination. For the natural-end path, one Sources
        // entry may sit between Player and the existing Detail.
        return false;
      }

      const pending = {
        route: targetRoute,
        params: fallbackParams && typeof fallbackParams === "object" ? fallbackParams : {},
        sourceRoute: this.current,
        stackLength: this.stack.length,
        stackEntry,
        targetStackIndex,
        requestedAt: Date.now()
      };
      this.pendingHistoryReturn = pending;

      try {
        if (historySteps === 1) {
          window.history.back();
        } else {
          window.history.go(-historySteps);
        }
        this.armPendingNavigationFallback(pending, "history");
        return true;
      } catch (error) {
        this.cancelPendingNavigationFallback();
        this.pendingHistoryReturn = null;
        console.warn("Failed to return to existing route", targetRoute, error);
        return false;
      }
    },
    beginRouteReturnBackGuard(isBackNavigation = false) {
      this.routeReturnBackGuardNavigationId += 1;
      const navigationId = this.routeReturnBackGuardNavigationId;
      const shouldGuard = Platform.isTizen() && Boolean(isBackNavigation);
      this.routeReturnBackGuardActive = shouldGuard;
      this.routeReturnBackGuardUntil = shouldGuard ? Number.POSITIVE_INFINITY : 0;
      return navigationId;
    }
  };
}
