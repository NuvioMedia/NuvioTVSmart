/* eslint-disable no-unused-vars */
import * as internals from "./streamScreen.js";

const STREAM_BACK_NAV_GUARD_MS = 1000;

export function createStreamScreenMethods02() {
  const {
    Router,
    addonRepository,
    PlayerSettingsStore,
    DirectDebridStreamPreparer,
    directDebridPreparationKey,
    StreamBadgeSettingsStore,
    getCachedAddonLogoDisplayUrl,
    hasFailedAddonLogo,
    normalizeAddonLogoUrl,
    preloadAddonLogoImages,
    resolveAddonLogo,
    findStreamVirtualIndex,
    getStreamScrollTopForIndex,
    clamp,
    normalizeType
  } = internals;

  return {
    measureStreamVirtualRows() {
      if (!this.streamVirtualized || !this.container) {
        return;
      }
      const list = this.container.querySelector(".stream-route-list");
      const windowNode = list?.querySelector?.("[data-stream-virtual-window]");
      if (!list || !windowNode) {
        return;
      }
      if (!(this.streamVirtualHeights instanceof Map)) {
        this.streamVirtualHeights = new Map();
      }
      let changed = false;
      windowNode.querySelectorAll(".stream-route-card-row[data-stream-row]").forEach((row) => {
        const key = String(row.dataset.streamKey || "");
        const height = Number(row.offsetHeight || 0);
        if (!key || !Number.isFinite(height) || height <= 0) {
          return;
        }
        const previous = Number(this.streamVirtualHeights.get(key) || 0);
        if (Math.abs(previous - height) > 0.5) {
          this.streamVirtualHeights.set(key, height);
          changed = true;
        }
      });
      if (!changed) {
        return;
      }

      const previousModel = this.streamVirtualModel;
      const previousScrollTop = this.getListScrollTop(list);
      const previousAnchorIndex = previousModel ? findStreamVirtualIndex(previousModel.offsets, previousScrollTop) : -1;
      const previousAnchorKey = previousAnchorIndex >= 0 ? previousModel.keys[previousAnchorIndex] : "";
      const previousAnchorOffset = previousAnchorIndex >= 0 ? Number(previousModel.offsets[previousAnchorIndex] || 0) : 0;
      this.streamVirtualModel = null;
      const model = this.getStreamVirtualModel(this.streamVirtualItems);
      this.streamVirtualWindow = null;
      this.syncStreamVirtualization(null, { force: true });
      if (previousAnchorKey) {
        const nextAnchorIndex = model.keys.indexOf(previousAnchorKey);
        if (nextAnchorIndex >= 0) {
          const anchorOffset = previousScrollTop - previousAnchorOffset;
          const nextScrollTop = Math.max(0, Number(model.offsets[nextAnchorIndex] || 0) + anchorOffset);
          if (Math.abs(nextScrollTop - previousScrollTop) > 0.5) {
            this.setListScrollTop(list, nextScrollTop);
            this.requestStreamVirtualSync();
          }
        }
      }
    },
    ensureStreamVirtualRowMounted(index) {
      if (!this.streamVirtualized || !this.container) {
        return false;
      }
      const list = this.container.querySelector(".stream-route-list");
      if (!list) {
        return false;
      }
      const model = this.getStreamVirtualModel(this.streamVirtualItems);
      const rowIndex = clamp(Number(index || 0), 0, Math.max(0, model.keys.length - 1));
      if (this.getMountedStreamVirtualRow(rowIndex)) {
        return true;
      }
      const currentScrollTop = this.getListScrollTop(list);
      const nextScrollTop = getStreamScrollTopForIndex(model, rowIndex, {
        currentScrollTop,
        viewportHeight: this.getStreamVirtualViewportHeight(list),
        padding: 16
      });
      if (Math.abs(nextScrollTop - currentScrollTop) > 0.5) {
        this.setListScrollTop(list, nextScrollTop);
      }
      this.syncStreamVirtualization(rowIndex, { force: true });
      return Boolean(this.getMountedStreamVirtualRow(rowIndex));
    },
    requestRender({ delayMs = 0 } = {}) {
      if (!this.container || Router.getCurrent() !== "stream") {
        return;
      }
      const delay = Math.max(0, Number(delayMs || 0));
      if (delay === 0 && this.renderDelayTimer) {
        clearTimeout(this.renderDelayTimer);
        this.renderDelayTimer = null;
      }
      if (delay > 0) {
        if (this.renderFrame || this.renderDelayTimer) {
          return;
        }
        this.renderDelayTimer = setTimeout(() => {
          this.renderDelayTimer = null;
          this.requestRender();
        }, delay);
        return;
      }
      if (this.renderFrame) {
        return;
      }
      this.renderFrame = requestAnimationFrame(() => {
        this.renderFrame = null;
        if (!this.container || Router.getCurrent() !== "stream") {
          return;
        }
        this.render();
      });
    },
    applyAddonLogos(streams = []) {
      const lookup = this.addonLogoLookup || {};
      return (streams || []).map((stream) => {
        const currentLogo = normalizeAddonLogoUrl(stream?.addonLogo);
        if (currentLogo) {
          return stream;
        }
        const addonLogo = resolveAddonLogo(stream?.addonName, lookup);
        return addonLogo ? { ...stream, addonLogo } : stream;
      });
    },
    areAddonLogosReady(streams = []) {
      if (StreamBadgeSettingsStore.snapshot().showAddonLogo !== true) {
        return true;
      }
      return (streams || []).every((stream) => {
        const addonLogoUrl = normalizeAddonLogoUrl(stream?.addonLogo) || resolveAddonLogo(stream?.addonName, this.addonLogoLookup);
        if (!addonLogoUrl || hasFailedAddonLogo(addonLogoUrl)) {
          return true;
        }
        return Boolean(getCachedAddonLogoDisplayUrl(addonLogoUrl));
      });
    },
    requestAddonLogoPrerender(streams = []) {
      if (StreamBadgeSettingsStore.snapshot().showAddonLogo !== true) {
        return;
      }
      const urls = Array.from(
        new Set(
          (streams || [])
            .map((stream) => normalizeAddonLogoUrl(stream?.addonLogo) || resolveAddonLogo(stream?.addonName, this.addonLogoLookup))
            .filter((url) => url && !hasFailedAddonLogo(url) && !getCachedAddonLogoDisplayUrl(url))
        )
      );
      if (!urls.length) {
        return;
      }
      const key = urls.sort().join("|");
      if (this.pendingAddonLogoPrerenderKey === key) {
        return;
      }
      const token = this.loadToken || 0;
      this.pendingAddonLogoPrerenderKey = key;
      void preloadAddonLogoImages(streams, this.addonLogoLookup).finally(() => {
        if (this.pendingAddonLogoPrerenderKey === key) {
          this.pendingAddonLogoPrerenderKey = "";
        }
        if (this.container && Router.getCurrent() === "stream" && token === this.loadToken) {
          this.requestRender();
        }
      });
    },
    scheduleDebridPreparation() {
      const token = this.loadToken || 0;
      if (this.debridPreparationScheduled) {
        return;
      }
      this.debridPreparationScheduled = true;
      setTimeout(() => {
        this.debridPreparationScheduled = false;
        if (!this.container || Router.getCurrent() !== "stream" || token !== this.loadToken) {
          return;
        }
        const season = this.params?.season == null ? null : Number(this.params.season);
        const episode = this.params?.episode == null ? null : Number(this.params.episode);
        const playerSettings = PlayerSettingsStore.get();
        const installedAddonNames = new Set(
          (addonRepository.getCachedInstalledAddons() || [])
            .map((addon) => String(addon?.displayName || addon?.name || "").trim())
            .filter(Boolean)
        );
        void DirectDebridStreamPreparer.prepare(this.streams, {
          season,
          episode,
          playerSettings,
          installedAddonNames,
          onPrepared: (original, prepared) => {
            if (!this.container || Router.getCurrent() !== "stream" || token !== this.loadToken) {
              return;
            }
            const originalKey = directDebridPreparationKey(original);
            this.streams = this.streams.map((stream) =>
              directDebridPreparationKey(stream) === originalKey
                ? {
                    ...stream,
                    ...prepared,
                    addonName: stream.addonName,
                    addonLogo: stream.addonLogo,
                    badges: stream.badges
                  }
                : stream
            );
            this.requestRender();
          }
        });
      }, 0);
    },
    getBackdropUrl() {
      return this.params?.backdrop || this.params?.landscapePoster || this.params?.poster || "";
    },
    getRouteStateKey(params = {}) {
      const itemType = normalizeType(params?.itemType);
      const itemId = String(params?.itemId || "").trim();
      const videoId = String(params?.videoId || "").trim();
      if (!itemId && !videoId) {
        return null;
      }
      return `stream:${itemType}:${itemId}:${videoId}`;
    },
    clearStreamBackNavigationGuard() {
      if (this.streamBackNavigationGuardTimer) {
        clearTimeout(this.streamBackNavigationGuardTimer);
        this.streamBackNavigationGuardTimer = null;
      }
      this.streamBackNavigationInProgress = false;
    },
    armStreamBackNavigationGuard() {
      this.clearStreamBackNavigationGuard();
      this.streamBackNavigationInProgress = true;
      if (typeof setTimeout === "function") {
        this.streamBackNavigationGuardTimer = setTimeout(() => {
          this.streamBackNavigationGuardTimer = null;
          this.streamBackNavigationInProgress = false;
        }, STREAM_BACK_NAV_GUARD_MS);
      }
    },
    navigateBackFromStream() {
      if (this.streamBackNavigationInProgress) {
        // A pending history pop is the first Back transition. Do not let a
        // duplicate Tizen event turn it into the next Android stack transition.
        return "history";
      }
      const itemId = String(this.params?.itemId || "").trim();
      if (!itemId) {
        return false;
      }
      this.armStreamBackNavigationGuard();
      try {
        const itemType = normalizeType(this.params?.itemType);
        const isSeries = itemType === "series" || itemType === "tv";
        if (this.params?.continueWatchingBackHome && !isSeries) {
          // Android returns movies opened from Continue Watching straight Home;
          // only episodic content reconstructs a Detail route on Back.
          if (Router.popToExistingRoute?.("home", {})) {
            return "history";
          }
          if (typeof Router.navigate !== "function") {
            this.clearStreamBackNavigationGuard();
            return false;
          }
          void Promise.resolve(
            Router.navigate(
              "home",
              {},
              {
                skipStackPush: true,
                replaceHistory: true,
                isBackNavigation: true
              }
            )
          ).catch((error) => {
            this.clearStreamBackNavigationGuard();
            console.warn("Failed to navigate home from stream", error);
          });
          return true;
        }
        const detailParams = {
          itemId,
          itemType,
          imdbId: this.params?.imdbId || null,
          tmdbId: this.params?.tmdbId || null,
          traktId: this.params?.traktId || null,
          originalItemId: this.params?.originalItemId || null,
          fallbackTitle: this.params?.itemTitle || this.params?.playerTitle || "Untitled",
          returnToSearchOnBack: Boolean(this.params?.returnToSearchOnBack),
          returnHomeOnBack: Boolean(
            !this.params?.returnToSearchOnBack && (this.params?.continueWatchingBackHome || this.params?.returnHomeOnBack)
          )
        };
        if (Router.popToExistingRoute?.("detail", detailParams)) {
          return "history";
        }
        if (typeof Router.navigate !== "function") {
          this.clearStreamBackNavigationGuard();
          return false;
        }
        void Promise.resolve(
          Router.navigate("detail", detailParams, {
            skipStackPush: true,
            replaceHistory: true,
            isBackNavigation: true
          })
        ).catch((error) => {
          this.clearStreamBackNavigationGuard();
          console.warn("Failed to navigate to detail from stream", error);
        });
        return true;
      } catch (error) {
        this.clearStreamBackNavigationGuard();
        console.warn("Failed to navigate back from stream", error);
        return false;
      }
    },
    consumeBackRequest() {
      return this.navigateBackFromStream();
    },
    captureRouteState() {
      const list = this.container?.querySelector(".stream-route-list");
      return {
        params: this.params ? { ...this.params } : {},
        loading: Boolean(this.loading),
        error: String(this.error || ""),
        streams: Array.isArray(this.streams) ? this.streams.map((stream) => ({ ...stream })) : [],
        addonFilter: String(this.addonFilter || "all"),
        focusState: this.focusState ? { ...this.focusState } : { zone: "filter", index: 1 },
        sourceChips: Array.isArray(this.sourceChips) ? this.sourceChips.map((chip) => ({ ...chip })) : [],
        addonLogoLookup: this.addonLogoLookup ? { ...this.addonLogoLookup } : {},
        streamSearchCompleted: Boolean(this.streamSearchCompleted),
        listScrollTop: this.getListScrollTop(list)
      };
    }
  };
}
