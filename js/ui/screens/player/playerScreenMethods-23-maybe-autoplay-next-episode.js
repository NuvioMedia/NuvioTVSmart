import { buildNextFilename } from "../../../core/streams/filenameEpisodeMatcher.js";
import { scraperIdFromPluginBingeGroup } from "../../../core/streams/pluginBingeGroup.js";
import { USENET_GROUP_NAME } from "../../../core/usenet/builtInUsenetService.js";
import * as internals from "./playerScreenContext.js";

export function createPlayerScreenMethods23() {
  const {
    PlayerController,
    streamRepository,
    MediaServerRepository,
    addonRepository,
    PlayerSettingsStore,
    selectAutoPlayStream,
    orderStreamsByAddonOrder,
    DebridStreamPresentation,
    shouldEnterStillWatchingPrompt,
    shouldShowNextEpisodeCardRule,
    NEXT_EPISODE_SOURCE_RESOLVE_TIMEOUT_MS,
    normalizeItemType,
    isSeriesItemType,
    flattenStreamGroups,
    mergeStreamItems
  } = internals;

  return {
    maybeAutoplayNextEpisode() {
      const isAvPlayPlayback = typeof PlayerController.isUsingAvPlay === "function" && PlayerController.isUsingAvPlay();
      const isVideoPaused = !isAvPlayPlayback && Boolean(PlayerController.video?.paused);
      // Android: a dismissed card keeps auto-play off until the episode really ends.
      if (this.nextEpisodeLaunching || this.nextEpisodeCardDismissed || this.paused || isVideoPaused || !this.hasPresentedPlaybackFrame) {
        return false;
      }

      const nextEpisode = this.resolveNextEpisodeInfo();
      if (!nextEpisode || !isSeriesItemType(this.params?.itemType || "movie")) {
        this.nextEpisodeAutoplayAttemptedKey = "";
        return false;
      }

      const settings = PlayerSettingsStore.getSnapshot();
      if (!settings.autoplayNextEpisode || !nextEpisode.hasAired) {
        this.nextEpisodeAutoplayAttemptedKey = "";
        return false;
      }
      const effectiveSkipIntervals = settings.skipIntroEnabled ? this.skipIntervals : [];

      const durationSeconds = Number(this.getPlaybackDurationSeconds() || 0);
      const currentSeconds = Number(this.getPlaybackCurrentSeconds() || 0);
      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || !Number.isFinite(currentSeconds) || currentSeconds < 0) {
        return false;
      }
      if (!this.isNaturalPlaybackCompletionEligible(durationSeconds)) {
        this.nextEpisodeAutoplayAttemptedKey = "";
        return false;
      }

      if (
        !shouldShowNextEpisodeCardRule({
          positionSeconds: currentSeconds,
          durationSeconds,
          skipIntervals: effectiveSkipIntervals,
          thresholdMode: settings.nextEpisodeThresholdMode,
          thresholdPercent: settings.nextEpisodeThresholdPercent,
          thresholdMinutesBeforeEnd: settings.nextEpisodeThresholdMinutesBeforeEnd
        })
      ) {
        this.nextEpisodeAutoplayAttemptedKey = "";
        return false;
      }

      const attemptKey = [String(nextEpisode.videoId || ""), String(nextEpisode.season ?? ""), String(nextEpisode.episode ?? "")].join(":");
      if (this.nextEpisodeAutoplayAttemptedKey === attemptKey) {
        return false;
      }

      if (
        shouldEnterStillWatchingPrompt({
          stillWatchingEnabled: settings.stillWatchingEnabled,
          autoPlayNextEpisodeEnabled: settings.autoplayNextEpisode,
          nextEpisodeHasAired: nextEpisode.hasAired,
          consecutiveAutoPlayCount: this.consecutiveAutoPlayCount,
          threshold: settings.stillWatchingEpisodeThreshold
        })
      ) {
        this.nextEpisodeAutoplayAttemptedKey = "";
        this.enterStillWatchingPromptMode();
        return true;
      }

      this.nextEpisodeAutoplayAttemptedKey = attemptKey;
      void this.playNextEpisode({ userInitiated: false });
      return true;
    },
    async getPlayableStreamsForVideo(videoId, itemType, options = {}) {
      const normalizedVideoId = String(videoId || "").trim();
      const normalizedType = normalizeItemType(itemType || this.params?.itemType || "movie");
      if (!normalizedVideoId) {
        return [];
      }
      const forceRefresh = options.forceRefresh === true;
      let preferredAddonName = String(options.preferredAddonName || "").trim();
      if (!preferredAddonName) {
        const settings = PlayerSettingsStore.getSnapshot?.() || {};
        if (settings.streamAutoPlayPreferBingeGroupForNextEpisode) {
          const nextEpisode = this.resolveNextEpisodeInfo?.();
          if (nextEpisode && String(nextEpisode.videoId || "") === normalizedVideoId) {
            preferredAddonName = this.getCurrentStreamAddonName?.() || "";
          }
        }
      }
      const preferredSourceNames = MediaServerRepository.preferredStreamSourceNames(
        normalizedType,
        normalizedVideoId
      );
      const orderOptions = () => ({
        isDirectDebrid: (stream) => DebridStreamPresentation.isDirectDebrid(stream),
        firstAddonName: preferredAddonName,
        preferredNames: preferredSourceNames
      });
      const cacheKey = this.getStreamCacheKey(
        normalizedVideoId,
        normalizedType,
        options.season,
        options.episode,
        options.preferredPluginOnly === true
      );
      const cache = this.streamCandidatesByVideoId || (this.streamCandidatesByVideoId = new Map());
      if (!forceRefresh && cache.has(cacheKey)) {
        const cached = cache.get(cacheKey);
        const cachedStreams = orderStreamsByAddonOrder(Array.isArray(cached) ? cached.map((stream) => ({ ...stream })) : [], [], orderOptions());
        options.onChunk?.(cachedStreams);
        return cachedStreams;
      }
      const loadPromises = this.streamCandidatesLoadPromises || (this.streamCandidatesLoadPromises = new Map());
      if (forceRefresh) {
        loadPromises.delete(cacheKey);
      }
      // Progressive callers must subscribe to the repository session, including
      // an already running next-episode prefetch, rather than await its final result.
      if (!forceRefresh && !options.onChunk && loadPromises.has(cacheKey)) {
        const loaded = await loadPromises.get(cacheKey);
        const loadedStreams = orderStreamsByAddonOrder(Array.isArray(loaded) ? loaded.map((stream) => ({ ...stream })) : [], [], orderOptions());
        options.onChunk?.(loadedStreams);
        return loadedStreams;
      }

      let partialItems = [];
      const loadPromise = streamRepository
        .getStreamsFromAllAddons(normalizedType, normalizedVideoId, {
          itemId: String(this.params?.itemId || ""),
          season: options.season ?? null,
          episode: options.episode ?? null,
          forceRefresh,
          // Continuing a plugin series keeps the playing provider first and tries
          // only it until it returns nothing.
          priorityBingeGroup: options.priorityBingeGroup || null,
          preferredPluginOnly: options.preferredPluginOnly === true,
          onChunk: (chunkResult) => {
            const chunkItems = flattenStreamGroups(chunkResult);
            if (!chunkItems.length) {
              return;
            }
            partialItems = mergeStreamItems(partialItems, chunkItems);
            options.onChunk?.(
              orderStreamsByAddonOrder(partialItems, [], orderOptions()).map((stream) => ({ ...stream }))
            );
          }
        })
        .then((streamResult) => {
          const mergedItems = mergeStreamItems(
            partialItems,
            streamResult?.status === "success" ? flattenStreamGroups(streamResult) : []
          );
          if (mergedItems.length) {
            // Keep canonical source order in the cache so a later preferred
            // addon or preference change can reorder it without drift.
            cache.set(
              cacheKey,
              mergedItems.map((stream) => ({ ...stream }))
            );
          } else {
            // Android's repository cache does not retain failed/empty-only
            // sessions. Do not let an empty UI snapshot suppress the next
            // provider search or make the source panel look permanently empty.
            cache.delete(cacheKey);
          }
          return mergedItems;
        })
        .finally(() => {
          if (loadPromises.get(cacheKey) === loadPromise) {
            loadPromises.delete(cacheKey);
          }
        });
      loadPromises.set(cacheKey, loadPromise);

      const mergedItems = await loadPromise;
      return orderStreamsByAddonOrder(mergedItems, [], orderOptions());
    },
    getCurrentStreamBingeGroup() {
      const currentStream = this.getCurrentStreamCandidate() || this.getStreamCandidateByUrl(this.activePlaybackUrl);
      return String(currentStream?.behaviorHints?.bingeGroup || currentStream?.raw?.behaviorHints?.bingeGroup || "").trim();
    },
    getCurrentStreamAddonName() {
      const currentStream = this.getCurrentStreamCandidate() || this.getStreamCandidateByUrl?.(this.activePlaybackUrl);
      return String(
        currentStream?.addonName ||
          currentStream?.raw?.addonName ||
          currentStream?.streamOrigin?.addonName ||
          ""
      ).trim();
    },
    async selectNextEpisodeStreamByAutoPlayPolicy(streamItems = [], settings = PlayerSettingsStore.getSnapshot(), options = {}) {
      if (!Array.isArray(streamItems) || !streamItems.length) {
        return null;
      }

      const mode = String(settings.streamAutoPlayMode || "MANUAL").toUpperCase();
      const preferBingeGroup = Boolean(settings.streamAutoPlayPreferBingeGroupForNextEpisode);
      const shouldAutoSelectInManualMode = mode === "MANUAL" && (Boolean(settings.autoplayNextEpisode) || preferBingeGroup);
      const preferredBingeGroup = preferBingeGroup ? this.getCurrentStreamBingeGroup() : "";
      const resolvedNextEpisode =
        options.preferredAddonName === undefined ? this.resolveNextEpisodeInfo() : null;
      const next = options.nextEpisode || resolvedNextEpisode || this.resolveNextEpisodeInfo();
      let preferredAddonName = "";
      if (preferBingeGroup) {
        preferredAddonName =
          options.preferredAddonName !== undefined
            ? String(options.preferredAddonName || "").trim()
            : resolvedNextEpisode &&
                next &&
                String(resolvedNextEpisode.videoId || "") === String(next.videoId || "")
              ? this.getCurrentStreamAddonName()
              : "";
      }
      // Android: with "Fallback to first stream" off (or autoplay off) only the binge group may be picked.
      const bingeGroupOnlyManualMode =
        shouldAutoSelectInManualMode &&
        (!settings.autoplayNextEpisode || settings.streamAutoPlayNextEpisodeFallbackEnabled === false) &&
        preferBingeGroup;
      if (bingeGroupOnlyManualMode && !preferredBingeGroup && options.bingeGroupOnly) {
        return null;
      }
      const installedAddonNames =
        options.installedAddonNames instanceof Set
          ? options.installedAddonNames
          : new Set(
              ((await addonRepository.getInstalledAddons().catch(() => [])) || [])
                .map((addon) => String(addon?.displayName || addon?.name || "").trim())
                .filter(Boolean)
            );
      const current = this.getCurrentStreamCandidate();
      const filename = current?.behaviorHints?.filename || current?.raw?.behaviorHints?.filename || "";
      const expectedFilename = next
        ? buildNextFilename(filename, this.params?.season, this.params?.episode ?? 0, next.season, next.episode ?? 0) || filename
        : filename;
      return selectAutoPlayStream(streamItems, {
        preferredFilename: expectedFilename,
        filenameOnlyFallback: !options.bingeGroupOnly,
        mode: shouldAutoSelectInManualMode && (!bingeGroupOnlyManualMode || preferredBingeGroup) ? "FIRST_STREAM" : mode,
        source: shouldAutoSelectInManualMode ? "ALL_SOURCES" : String(settings.streamAutoPlaySource || "ALL_SOURCES"),
        regexPattern: shouldAutoSelectInManualMode ? "" : String(settings.streamAutoPlayRegex || ""),
        installedAddonNames,
        selectedAddons: shouldAutoSelectInManualMode ? [] : settings.streamAutoPlaySelectedAddons,
        selectedPlugins: shouldAutoSelectInManualMode ? [] : settings.streamAutoPlaySelectedPlugins,
        preferredBingeGroup,
        preferBingeGroupInSelection: preferBingeGroup,
        preferredAddonName,
        bingeGroupOnly: Boolean(options.bingeGroupOnly || bingeGroupOnlyManualMode)
      });
    },
    async resolveNextEpisodeStreamByAutoPlayPolicy(nextEpisode, itemType, settings) {
      streamRepository.setLocalPluginSearchPaused(false);
      const installedAddonNames = new Set(
        ((await addonRepository.getInstalledAddons().catch(() => [])) || [])
          .map((addon) => String(addon?.displayName || addon?.name || "").trim())
          .filter(Boolean)
      );
      let latestStreams = [];
      const timeoutSeconds = Math.max(0, Math.trunc(Number(settings.streamAutoPlayTimeoutSeconds || 0)));
      let timeoutElapsed = timeoutSeconds === 0;
      const preferBingeGroup = Boolean(settings.streamAutoPlayPreferBingeGroupForNextEpisode);
      const hasPreferredBingeGroup = Boolean(preferBingeGroup && this.getCurrentStreamBingeGroup());
      const preferredAddonName = preferBingeGroup ? this.getCurrentStreamAddonName() : "";
      const autoPlayMode = String(settings.streamAutoPlayMode || "MANUAL").toUpperCase();
      const shouldAutoSelectInManualMode =
        autoPlayMode === "MANUAL" &&
        (Boolean(settings.autoplayNextEpisode) || preferBingeGroup);
      const effectiveSource = shouldAutoSelectInManualMode
        ? "ALL_SOURCES"
        : String(settings.streamAutoPlaySource || "ALL_SOURCES").trim().toUpperCase();
      const selectedAddons = shouldAutoSelectInManualMode
        ? []
        : Array.isArray(settings.streamAutoPlaySelectedAddons)
          ? settings.streamAutoPlaySelectedAddons
          : [];
      const selectedPlugins = shouldAutoSelectInManualMode
        ? []
        : Array.isArray(settings.streamAutoPlaySelectedPlugins)
          ? settings.streamAutoPlaySelectedPlugins
          : [];
      const preferredIsInstalled = installedAddonNames.has(preferredAddonName);
      const preferredIsSource =
        preferredIsInstalled || preferredAddonName === USENET_GROUP_NAME;
      const preferredPassesFilters = preferredIsInstalled
        ? effectiveSource !== "ENABLED_PLUGINS_ONLY" &&
          (!selectedAddons.length || selectedAddons.includes(preferredAddonName))
        : effectiveSource !== "INSTALLED_ADDONS_ONLY" &&
          (!selectedPlugins.length || selectedPlugins.includes(preferredAddonName));
      let holdForWatchedAddon = Boolean(
        preferredAddonName &&
          preferredIsSource &&
          timeoutSeconds !== 0 &&
          (preferredPassesFilters || hasPreferredBingeGroup)
      );
      const watchedAddonOnly = (streams = []) => {
        const list = Array.isArray(streams) ? streams : [];
        if (!preferredAddonName) return [];
        return list.filter(
          (stream) =>
            String(
              stream?.addonName || stream?.raw?.addonName || stream?.streamOrigin?.addonName || ""
            ).trim() === preferredAddonName
        );
      };
      const selectionOptions = { installedAddonNames, nextEpisode, preferredAddonName };
      let settled = false;
      let resolveSelection;
      let selectionTimer = null;
      let hardTimeout = null;

      const selection = new Promise((resolve) => {
        resolveSelection = resolve;
      });
      const finish = (selectedStream, error = null) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(selectionTimer);
        clearTimeout(hardTimeout);
        resolveSelection({
          selectedStream: selectedStream || null,
          streamItems: latestStreams,
          error
        });
      };
      const trySelect = async (bingeGroupOnly) => {
        const selected = await this.selectNextEpisodeStreamByAutoPlayPolicy(latestStreams, settings, {
          ...selectionOptions,
          bingeGroupOnly
        });
        if (selected) {
          finish(selected);
        }
        return selected;
      };
      const onChunk = (streams) => {
        latestStreams = Array.isArray(streams) ? streams : latestStreams;
        if (preferredAddonName && watchedAddonOnly(latestStreams).length) {
          holdForWatchedAddon = false;
        }
        void (async () => {
          if (holdForWatchedAddon) {
            return;
          }
          if (hasPreferredBingeGroup && (await trySelect(true))) {
            return;
          }
          if (timeoutElapsed) {
            finish(
              await this.selectNextEpisodeStreamByAutoPlayPolicy(
                latestStreams,
                settings,
                selectionOptions
              )
            );
          }
        })();
      };

      if (timeoutSeconds > 0 && timeoutSeconds !== 2147483647) {
        selectionTimer = setTimeout(() => {
          timeoutElapsed = true;
          holdForWatchedAddon = false;
          if (latestStreams.length) {
            void this.selectNextEpisodeStreamByAutoPlayPolicy(
              latestStreams,
              settings,
              selectionOptions
            ).then((selected) => finish(selected));
          }
        }, timeoutSeconds * 1000);
      }
      hardTimeout = setTimeout(
        () => finish(null, new Error("Next episode stream selection timed out")),
        NEXT_EPISODE_SOURCE_RESOLVE_TIMEOUT_MS
      );

      void this.getPlayableStreamsForVideo(nextEpisode.videoId, itemType, {
        season: nextEpisode.season,
        episode: nextEpisode.episode,
        priorityBingeGroup: this.getCurrentStreamBingeGroup(),
        preferredPluginOnly: Boolean(scraperIdFromPluginBingeGroup(this.getCurrentStreamBingeGroup())),
        preferredAddonName,
        onChunk
      })
        .then(async (streams) => {
          latestStreams = Array.isArray(streams) ? streams : latestStreams;
          finish(
            await this.selectNextEpisodeStreamByAutoPlayPolicy(
              latestStreams,
              settings,
              selectionOptions
            )
          );
        })
        .catch((error) => finish(null, error));

      return selection;
    }
  };
}
