import { PlayerController } from "../../../core/player/playerController.js";
import { openWebOsAudioConversionSource } from "../../../platform/webos/webosDtsAudioTranscoder.js";
import { USENET_UNAVAILABLE_BADGE } from "../../../core/usenet/usenetRelease.js";
import { StreamLinkCacheStore, activeStreamLinkProfile } from "../../../data/local/streamLinkCacheStore.js";
import { SimklAuthService } from "../../../data/repository/simklAuthService.js";
import { SimklSyncService } from "../../../data/repository/simklSyncService.js";
import { SimklRewatchConsent } from "../../../data/repository/simklRewatchConsent.js";
import {
  activeRewatchSessionId,
  isSimklRewatchPlanEligible,
  shouldAskToStartSimklRewatch
} from "../../../data/repository/simklRewatchMode.js";
import { SimklRewatchMode, TraktSettingsStore } from "../../../data/local/traktSettingsStore.js";
import * as internals from "./streamScreen.js";

export function createStreamScreenMethods10() {
  const {
    Router,
    streamRepository,
    watchProgressRepository,
    isWatchProgressInProgress,
    STREAM_DPAD_REPEAT_THROTTLE_MS,
    clamp,
    getDpadDirection,
    isBackEvent,
    normalizeType,
    DirectDebridResolver,
    UsenetResolver,
    WebOsEngineFsResolver,
    TizenStreamingServerResolver,
    TorrentSettingsStore,
    NuvioDialog,
    t
  } = internals;

  return {
    shouldAskP2pConsent(stream = {}) {
      if (!DirectDebridResolver.isTorrentStream(stream)) {
        return false;
      }
      if (TorrentSettingsStore.get().p2pEnabled) {
        return false;
      }
      const resolveContext = {
        season: this.params?.season == null ? null : Number(this.params.season),
        episode: this.params?.episode == null ? null : Number(this.params.episode)
      };
      if (DirectDebridResolver.canResolveStream(stream, resolveContext)) {
        return false;
      }
      return Boolean(WebOsEngineFsResolver.supportsP2p() || TizenStreamingServerResolver.supportsP2p());
    },
    openP2pConsentDialog(streamId, options = {}) {
      if (this.p2pConsentDialog) {
        return;
      }
      this.pendingP2pPlay = { streamId, options: { ...options } };
      let bodyEl = null;
      const dialog = new NuvioDialog({
        title: t("p2p_consent_title", {}, "P2P Streaming"),
        widthVw: 54.2,
        usePlatformDefaultWidth: false,
        panelClassName: "stream-p2p-consent-panel",
        actionsClassName: "stream-p2p-consent-actions",
        suppressEnterUntilKeyUp: true,
        content: () => {
          bodyEl = document.createElement("div");
          bodyEl.className = "stream-p2p-consent-body";
          bodyEl.textContent = t("p2p_consent_body");
          return bodyEl;
        },
        onKey: (key) => {
          if (!bodyEl || (!key.isUp && !key.isDown)) {
            return false;
          }
          const maxScroll = Math.max(0, bodyEl.scrollHeight - bodyEl.clientHeight);
          if (!maxScroll) {
            return false;
          }
          const nextScroll = Math.max(0, Math.min(maxScroll, bodyEl.scrollTop + (key.isDown ? 100 : -100)));
          if (nextScroll === bodyEl.scrollTop) {
            return false;
          }
          bodyEl.scrollTop = nextScroll;
          return true;
        },
        buttons: [
          {
            key: "cancel",
            label: t("p2p_consent_cancel", {}, "Cancel"),
            onAction: () => this.finishP2pConsent(false)
          },
          {
            key: "enable",
            label: t("p2p_consent_enable", {}, "Enable P2P"),
            onAction: () => this.finishP2pConsent(true)
          }
        ],
        onDismiss: () => {
          this.p2pConsentDialog = null;
          this.pendingP2pPlay = null;
          this.revealStreamPickerFromAutoPlay();
        }
      });
      this.p2pConsentDialog = dialog;
      dialog.mount(document.body);
    },
    finishP2pConsent(enable) {
      const pending = this.pendingP2pPlay;
      if (!pending) {
        return;
      }
      this.pendingP2pPlay = null;
      const dialog = this.p2pConsentDialog;
      this.p2pConsentDialog = null;
      dialog?.destroy();
      if (enable) {
        TorrentSettingsStore.setP2pEnabled(true);
        void this.playStream(pending.streamId, pending.options);
        return;
      }
      this.revealStreamPickerFromAutoPlay();
    },
    async prepareSimklRewatchPrompt(progressPercent = 0) {
      if (!SimklAuthService.isAuthenticated()) return;
      const mode = TraktSettingsStore.get()?.simklRewatchMode || SimklRewatchMode.OFF;
      if (mode !== SimklRewatchMode.SEMI_AUTOMATIC) return;
      const accountType = SimklAuthService.getCurrentAuthState().accountType;
      if (!isSimklRewatchPlanEligible(accountType)) return;
      const itemType = normalizeType(this.params?.itemType || "movie");
      const isSeries = ["series", "tv", "anime"].includes(String(itemType || "").toLowerCase());
      const season = isSeries && this.params?.season != null ? Number(this.params.season) : null;
      const episode = isSeries && this.params?.episode != null ? Number(this.params.episode) : null;
      const item = {
        itemId: String(this.params?.itemId || this.params?.imdbId || "").trim(),
        imdbId: this.params?.imdbId || this.params?.imdb_id || null,
        tmdbId: this.params?.tmdbId ?? this.params?.tmdb_id ?? null,
        traktId: this.params?.traktId ?? this.params?.trakt_id ?? null,
        contentType: isSeries ? "series" : "movie",
        itemType,
        title: String(this.params?.itemTitle || this.params?.title || ""),
        year: Number(this.params?.year ?? this.params?.releaseYear ?? 0) || null,
        season,
        episode
      };
      const snapshot = SimklSyncService.getSnapshot();
      const entry = SimklSyncService.findEntry(snapshot, item);
      const ids = SimklSyncService.externalIds(item, entry);
      const mediaRef = {
        contentId: String(item.itemId || item.imdbId || ""),
        imdbId: item.imdbId || ids.imdb || null,
        tmdbId: item.tmdbId ?? ids.tmdb ?? null,
        ids,
        contentType: item.contentType,
        title: item.title,
        episode: isSeries && episode != null ? { season, number: episode } : null
      };
      const runningSessionId = activeRewatchSessionId(snapshot.rewatchSessions || [], mediaRef, snapshot.entries || []);
      if (runningSessionId != null) {
        SimklRewatchConsent.releaseGrant(mediaRef);
        return;
      }
      const priorWatch = SimklSyncService.priorWatchForMark(snapshot, item);
      if (
        !shouldAskToStartSimklRewatch({
          mode,
          accountType,
          priorWatch,
          nowEpochMs: Date.now(),
          progressPercent: Number(progressPercent) || 0
        })
      ) {
        return;
      }
      if (!SimklRewatchConsent.ask(mediaRef)) return;
      await this.showSimklRewatchPrompt();
    },
    showSimklRewatchPrompt() {
      return new Promise((resolve) => {
        let settled = false;
        let unsubscribe = () => {};
        let dialog = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          unsubscribe();
          dialog?.destroy?.();
          this.simklRewatchPromptDialog = null;
          this.cancelSimklRewatchPrompt = null;
          resolve();
        };
        unsubscribe = SimklRewatchConsent.subscribe((question) => {
          if (!question) finish();
        });
        dialog = new NuvioDialog({
          title: t("rewatch_prompt_title", {}, "You already finished this title."),
          subtitle: t("rewatch_prompt_subtitle", {}, "Start a rewatch session on Simkl?"),
          widthVw: 54.2,
          usePlatformDefaultWidth: false,
          initialFocusIndex: 1,
          suppressEnterUntilKeyUp: true,
          buttons: [
            {
              key: "decline",
              label: t("rewatch_prompt_dismiss", {}, "No"),
              onAction: () => SimklRewatchConsent.decline()
            },
            {
              key: "grant",
              label: t("rewatch_prompt_confirm", {}, "Yes"),
              onAction: () => SimklRewatchConsent.grant()
            }
          ],
          onDismiss: () => SimklRewatchConsent.dismiss()
        });
        this.simklRewatchPromptDialog = dialog;
        this.cancelSimklRewatchPrompt = () => {
          if (!settled) {
            SimklRewatchConsent.dismiss();
            finish();
          }
        };
        dialog.mount(document.body);
      });
    },
    async playStream(streamId, { cachedLink = null, autoSelected = false } = {}) {
      const loadToken = this.loadToken;
      const profileId = activeStreamLinkProfile();
      this.cancelAutoPlaySelectionWait();
      const filtered = this.getFilteredStreams();
      let selected = filtered.find((stream) => stream.id === streamId) || filtered[0];
      if (!selected) {
        if (autoSelected) {
          this.revealStreamPickerFromAutoPlay();
        }
        return;
      }
      if (this.shouldAskP2pConsent(selected)) {
        this.openP2pConsentDialog(streamId, { cachedLink, autoSelected });
        return;
      }
      const startFromBeginning = Boolean(this.params?.startFromBeginning);
      const routeResumeProgress = {
        positionMs: Number(this.params?.resumePositionMs || 0) || 0,
        progressPercent: this.params?.resumeProgressPercent,
        durationMs: Number(this.params?.resumeDurationMs || 0) || 0
      };
      await this.prepareSimklRewatchPrompt(
        !startFromBeginning && Number(routeResumeProgress.progressPercent) > 0 ? Number(routeResumeProgress.progressPercent) : 0
      );
      if (loadToken !== this.loadToken || Router.getCurrent() !== "stream" || profileId !== activeStreamLinkProfile()) return;
      if (UsenetResolver?.canResolveStream?.(selected)) {
        const resolvedUsenet = await UsenetResolver?.resolve?.(selected, {
          season: this.params?.season ?? null,
          episode: this.params?.episode ?? null
        });
        if (loadToken !== this.loadToken || Router.getCurrent() !== "stream" || profileId !== activeStreamLinkProfile()) return;
        if (resolvedUsenet?.status !== "success" || !resolvedUsenet.stream?.url) {
          this.showStreamToast?.(resolvedUsenet?.detail || t("usenet_playback_failed", {}, "Could not start this Usenet stream."));
          if (resolvedUsenet?.unavailable) {
            const badges = (selected.badges || selected.raw?.badges || []).filter((badge) => badge?.name !== "AVAILABLE");
            this.replaceStreamInList(selected.id, { badges: [USENET_UNAVAILABLE_BADGE, ...badges] });
            this.requestRender({ delayMs: 0 });
          }
          if (autoSelected) {
            this.revealStreamPickerFromAutoPlay();
          }
          if (cachedLink) {
            // The remembered release was the whole list: search the sources as usual.
            StreamLinkCacheStore.remove(this.params || {}, profileId);
            void this.loadStreams({ forceRefresh: false });
          }
          return;
        }
        selected = { ...selected, ...resolvedUsenet.stream };
        this.replaceStreamInList(selected.id, selected);
      }
      streamRepository.setLocalPluginSearchPaused(true);
      const playerStreamCandidates = this.getFilteredStreams();
      const itemType = normalizeType(this.params?.itemType);
      const playerEpisodes =
        itemType === "series" || itemType === "tv" ? (Array.isArray(this.params?.episodes) ? this.params.episodes : null) : [];
      const hasRouteResume = !startFromBeginning && isWatchProgressInProgress(routeResumeProgress);
      let resumePositionMs = hasRouteResume ? routeResumeProgress.positionMs : 0;
      let resumeProgressPercent = hasRouteResume ? routeResumeProgress.progressPercent : null;
      let resumeDurationMs = hasRouteResume ? routeResumeProgress.durationMs : 0;
      if (!startFromBeginning && resumePositionMs <= 0 && !(Number(resumeProgressPercent) > 0)) {
        const resumeTarget =
          itemType === "series" || itemType === "tv"
            ? {
                videoId: this.params?.videoId || null,
                season: this.params?.season,
                episode: this.params?.episode
              }
            : {};
        const resumeProgress = await watchProgressRepository.getResumeByContentId(this.params?.itemId, resumeTarget).catch((error) => {
          console.warn("Stream resume lookup failed", error);
          return null;
        });
        resumePositionMs = Number(resumeProgress?.positionMs || 0) || 0;
        resumeProgressPercent = resumeProgress?.progressPercent ?? resumeProgressPercent;
        resumeDurationMs = Number(resumeProgress?.durationMs || 0) || resumeDurationMs;
      }

      if (loadToken !== this.loadToken || Router.getCurrent() !== "stream" || profileId !== activeStreamLinkProfile()) return;
      const filename = selected.behaviorHints?.filename || selected.raw?.behaviorHints?.filename;
      // With request headers the player opens the local proxy URL, not this one.
      if (PlayerController.mayNeedWebOsAudioConversion(filename) && !Object.keys(this.getStreamRequestHeaders(selected)).length)
        openWebOsAudioConversionSource(selected.url, resumePositionMs / 1000);
      // Android auto-play navigates with popUpTo(Stream, inclusive = true): the
      // source list leaves the back stack, so Back from the player reaches the
      // screen playback started from rather than the source screen.
      const playerNavigationOptions = autoSelected ? { dropCurrentRoute: true, replaceHistory: true } : undefined;
      Router.navigate(
        "player",
        {
          streamUrl: selected.url || selected.externalUrl || null,
          itemId: this.params?.itemId || null,
          itemType: itemType || "movie",
          imdbId: this.params?.imdbId || null,
          tmdbId: this.params?.tmdbId || this.params?.tmdb_id || null,
          traktId: this.params?.traktId || this.params?.trakt_id || null,
          contentLanguage:
            cachedLink?.contentLanguage ||
            this.params?.contentLanguage ||
            this.params?.originalLanguage ||
            this.params?.original_language ||
            null,
          videoId: this.params?.videoId || null,
          resumePositionMs,
          resumeProgressPercent,
          resumeDurationMs,
          startFromBeginning,
          episodeLabel: this.params?.season && this.params?.episode ? `S${this.params.season}E${this.params.episode}` : null,
          playerTitle: this.params?.itemTitle || this.params?.playerTitle || "Untitled",
          playerSubtitle: this.params?.episodeTitle || this.params?.playerSubtitle || "",
          playerEpisodeTitle: this.params?.episodeTitle || "",
          playerReleaseYear: cachedLink?.year || this.params?.year || this.params?.playerReleaseYear || "",
          playerBackdropUrl: this.getBackdropUrl() || null,
          playerLogoUrl: this.params?.logo || null,
          parentalWarnings: this.params?.parentalWarnings || null,
          parentalGuide: this.params?.parentalGuide || null,
          season: this.params?.season == null ? null : Number(this.params.season),
          episode: this.params?.episode == null ? null : Number(this.params.episode),
          episodes: playerEpisodes,
          streamCandidates: playerStreamCandidates,
          preferredStreamId: selected.id,
          playbackSourceContext: selected.streamOrigin || {
            addonId: selected.addonId || "",
            addonBaseUrl: selected.addonBaseUrl || "",
            addonName: selected.addonName || "",
            addonOrderIndex: Number.isFinite(Number(selected.addonOrderIndex)) ? Number(selected.addonOrderIndex) : null,
            sourceProviderId: selected.sourceProviderId || "",
            sourceIds: Array.isArray(selected.sources) ? selected.sources : [],
            selectedStreamId: selected.id || ""
          },
          returnToStreamOnBack: !autoSelected,
          fromLinkCache: Boolean(cachedLink),
          // Android autoPlayNav: picked by auto source selection, so it may fall back.
          autoPlayNav: Boolean(autoSelected),
          streamRouteParams: this.params ? { ...this.params } : null,
          fromDetailRoute: Boolean(this.params?.fromDetailRoute),
          nextEpisodeVideoId: this.params?.nextEpisodeVideoId || null,
          nextEpisodeLabel: this.params?.nextEpisodeLabel || null,
          nextEpisodeSeason: this.params?.nextEpisodeSeason ?? null,
          nextEpisodeEpisode: this.params?.nextEpisodeEpisode ?? null,
          nextEpisodeTitle: this.params?.nextEpisodeTitle || "",
          nextEpisodeReleased: this.params?.nextEpisodeReleased || "",
          nextEpisodeMetadataResolved: this.params?.nextEpisodeMetadataResolved ?? null
        },
        playerNavigationOptions
      );
    },
    refreshStreams() {
      this.streamVirtualFocusReset = true;
      void this.loadStreams({ forceRefresh: true });
      this.render();
    },
    onPointerFocus(target) {
      if (!target || !this.container?.contains(target)) {
        return false;
      }
      const { chips } = this.getFocusLists();
      const chipTarget = target.closest?.(".stream-route-chip.focusable") || target;
      const chipIndex = chips.indexOf(chipTarget);
      if (chipIndex >= 0) {
        this.streamUserMovedFocus = true;
        this.focusState = { zone: "filter", index: chipIndex };
        this.focusList(chips, chipIndex);
        return true;
      }
      const cardAction = target.closest?.("[data-stream-row][data-card-action]");
      if (cardAction) {
        this.streamUserMovedFocus = true;
        this.focusState = {
          zone: "card",
          row: Math.max(0, Number(cardAction.dataset.streamRow || 0)),
          action: String(cardAction.dataset.cardAction || "play")
        };
        this.focusElement(cardAction);
        return true;
      }
      return false;
    },
    onPointerActivate(target) {
      if (!target || !this.container?.contains(target)) {
        return false;
      }
      const actionTarget = target.closest?.("[data-action]") || target;
      this.onPointerFocus(actionTarget);
      const action = String(actionTarget.dataset.action || "");
      if (action === "refreshStreams") {
        this.refreshStreams();
        return true;
      }
      if (action === "setFilter") {
        const addon = String(actionTarget.dataset.addon || "all");
        const { chips } = this.getFocusLists();
        this.setAddonFilter(addon, "filter", Math.max(0, chips.indexOf(actionTarget)));
        return true;
      }
      if (action === "playStream") {
        this.playStream(actionTarget.dataset.streamId);
        return true;
      }
      if (action === "openNativePlayer") {
        void this.openStreamInNativePlayer(actionTarget.dataset.streamId);
        return true;
      }
      return false;
    },
    onKeyDown(event) {
      if (isBackEvent(event)) {
        event?.preventDefault?.();
        if (!this.navigateBackFromStream()) {
          Router.back();
        }
        return;
      }

      if (this.directAutoPlayOverlayActive || this.autoResumeUiActive) {
        event?.preventDefault?.();
        return;
      }

      const direction = getDpadDirection(event);
      if (direction && event?.repeat) {
        const now = Date.now();
        const lastRepeatAt = Number(this.streamLastNavigationRepeatAt || 0);
        if (now - lastRepeatAt < STREAM_DPAD_REPEAT_THROTTLE_MS) {
          event?.preventDefault?.();
          return;
        }
        this.streamLastNavigationRepeatAt = now;
      }
      if (direction) {
        this.streamUserMovedFocus = true;
        let { chips, rows, rowCount, virtualized } = this.getFocusLists();
        const zone = this.focusState?.zone || (rowCount ? "card" : "filter");
        let index = Number(this.focusState?.index || 0);
        event?.preventDefault?.();

        if (zone === "card" && virtualized) {
          const focusedRowIndex = clamp(Number(this.focusState?.row || 0), 0, Math.max(0, rowCount - 1));
          if (!rows[focusedRowIndex]) {
            this.ensureStreamVirtualRowMounted(focusedRowIndex);
            this.streamFocusDomCache = null;
            ({ chips, rows, rowCount, virtualized } = this.getFocusLists());
          }
        }

        if (zone === "filter") {
          if (direction === "left" || direction === "right") {
            if (chips.length) {
              const nextIndex = clamp(index + (direction === "left" ? -1 : 1), 0, chips.length - 1);
              const target = chips[nextIndex];
              if (target?.dataset.action === "refreshStreams") {
                this.focusState = { zone: "filter", index: nextIndex };
                this.applyFocus();
              } else {
                this.setAddonFilter(String(target?.dataset.addon || "all"), "filter", nextIndex);
              }
            }
            return;
          }
          if (direction === "down" && rowCount) {
            this.focusState = { zone: "card", row: 0, action: "play" };
            this.applyFocus();
          }
          return;
        }

        if (zone === "card") {
          const rowIndex = clamp(Number(this.focusState?.row || 0), 0, Math.max(0, rowCount - 1));
          const currentRow = rows[rowIndex] || null;
          const currentAction = String(this.focusState?.action || "play");
          if (direction === "up") {
            if (rowIndex > 0) {
              const previousRow = rows[rowIndex - 1] || null;
              const target = this.resolveCardActionForRow(previousRow, currentAction);
              this.focusState = {
                zone: "card",
                row: rowIndex - 1,
                action: String(target?.dataset?.cardAction || currentAction)
              };
              this.applyFocus();
              return;
            }
            this.focusState = {
              zone: "filter",
              index: 1 + Math.max(0, ["all", ...this.getOrderedFilterNames()].indexOf(this.addonFilter))
            };
            this.applyFocus();
            return;
          }
          if (direction === "down") {
            const nextRowIndex = clamp(rowIndex + 1, 0, Math.max(0, rowCount - 1));
            const nextRow = rows[nextRowIndex] || null;
            const target = this.resolveCardActionForRow(nextRow, currentAction);
            this.focusState = {
              zone: "card",
              row: nextRowIndex,
              action: String(target?.dataset?.cardAction || currentAction)
            };
            this.applyFocus();
            return;
          }
          if (direction === "left") {
            if (currentAction === "native" && currentRow?.play) {
              this.focusState = { zone: "card", row: rowIndex, action: "play" };
              this.applyFocus();
              return;
            }
            const ordered = ["all", ...this.getOrderedFilterNames()];
            const currentIndex = Math.max(0, ordered.indexOf(this.addonFilter));
            const nextFilter = ordered[clamp(currentIndex - 1, 0, ordered.length - 1)] || "all";
            this.setAddonFilter(nextFilter, "card", rowIndex);
            return;
          }
          if (direction === "right") {
            if (currentAction === "play" && currentRow?.native) {
              this.focusState = { zone: "card", row: rowIndex, action: "native" };
              this.applyFocus();
              return;
            }
            const ordered = ["all", ...this.getOrderedFilterNames()];
            const currentIndex = Math.max(0, ordered.indexOf(this.addonFilter));
            const nextFilter = ordered[clamp(currentIndex + 1, 0, ordered.length - 1)] || "all";
            this.setAddonFilter(nextFilter, "card", rowIndex);
            return;
          }
        }
        return;
      }

      if (Number(event?.keyCode || 0) !== 13) {
        return;
      }

      let current = this.container.querySelector(".focusable.focused");
      if (!current && this.streamVirtualized && this.focusState?.zone === "card") {
        this.applyFocus();
        current = this.container.querySelector(".focusable.focused");
      }
      if (!current) {
        return;
      }
      const action = String(current.dataset.action || "");
      if (action === "refreshStreams") {
        this.refreshStreams();
        return;
      }
      if (action === "setFilter") {
        const addon = String(current.dataset.addon || "all");
        this.setAddonFilter(addon, "filter", Array.from(this.container.querySelectorAll(".stream-route-chip.focusable")).indexOf(current));
        return;
      }
      if (action === "playStream") {
        this.playStream(current.dataset.streamId);
        return;
      }
      if (action === "openNativePlayer") {
        void this.openStreamInNativePlayer(current.dataset.streamId);
      }
    }
  };
}
