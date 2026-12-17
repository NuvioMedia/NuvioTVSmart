import { canResolveMediaServerStream } from "../../../data/mediaserver/mediaServerRepository.js";
import { loadPlayerShuffleWatched } from "./playerEpisodeShuffle.js";
import { activeStreamLinkProfile } from "../../../data/local/streamLinkCacheStore.js";
import { sourceFallbackKey } from "../../../core/player/sourceFallback.js";
import { PluginRuntime } from "../../../core/player/pluginRuntime.js";
import { currentContentEndPercent } from "../../../core/player/playerContentEndPolicy.js";
import { suspendIdleArtworkWorkers, suspendIdleHomeArtworkWorkers } from "../../images/tvPosterRescaler.js";
/* global __NUVIO_APP_VERSION__ */
import * as internals from "./playerScreenContext.js";
import { initializePlayerMountState } from "./playerMountStateInitialization.js";

export function createPlayerScreenMethods01() {
  const {
    PlayerController,
    shouldAllowNativePlaybackDuringStartupAudioGate,
    ASPECT_MODE_DEFINITIONS,
    ensureWebOsImageProxyReady,
    onWebOsImageProxyReady,
    streamRepository,
    PlayerSettingsStore,
    Environment,
    DirectDebridResolver,
    WebOsEngineFsResolver,
    TizenStreamingServerResolver,
    WebOsLunaService,
    TrackPreferencesStore,
    SubtitleDelayPreferencesStore,
    WEBOS_REMOTE_MKV_AUDIO_GATE_MAX_WAIT_MS,
    claimEngineFsPlayback,
    AUDIO_AMPLIFICATION_MIN_DB,
    AUDIO_AMPLIFICATION_MAX_DB,
    t,
    normalizeSubtitleRenderMode,
    resolveRouteContentLanguage,
    clamp,
    extractSubtitleLanguageSetting,
    supportsTvWebAudioAmplification,
    directPlaybackUrl,
    streamDirectPlaybackUrl
  } = internals;

  return {
    async mount(params = {}, navigationContext = {}) {
      // Android starts playback with only the decoder alive. On the web the
      // retained Home artwork and the plugin runtime keep JS workers parked,
      // and each plugin worker holds its QuickJS WASM until its idle TTL
      // expires, so hand that memory back before the TV allocates the video
      // buffer. Artwork the retained Home DOM is still painting stays valid.
      PluginRuntime.dropIdleWorkers();
      suspendIdleHomeArtworkWorkers();
      suspendIdleArtworkWorkers();
      PlayerController.currentPlaybackIsLive = false;
      // Android currentContentEndPercent(): the progress save reads this playback's credits marker.
      PlayerController.contentEndPercentResolver = (durationMs) => currentContentEndPercent(this.skipIntervals, durationMs);
      streamRepository.setLocalPluginSearchPaused(false);
      this.container = document.getElementById("player");
      this.container.style.display = "block";
      this.container.classList.toggle("player-platform-webos", Environment.isWebOS());
      const mountToken = Number(this.playerMountToken || 0) + 1;
      this.playerMountToken = mountToken;
      this.playerMountStartedAt = Date.now();
      this.shuffleNextCache = null;
      this.shuffleRemoteWatched = new Set();
      this.playerRouteActive = true;
      this.webOsClockLocaleInfo = null;
      this.webOsClockSettingsSubscription?.cancel?.();
      this.webOsClockSettingsSubscription = null;
      if (Environment.isWebOS() && WebOsLunaService.isAvailable()) {
        try {
          this.webOsClockSettingsSubscription = WebOsLunaService.subscribe("luna://com.webos.settingsservice", {
            method: "getSystemSettings",
            parameters: { keys: ["localeInfo"] },
            onSuccess: (result) => {
              if (!this.playerRouteActive || this.playerMountToken !== mountToken) {
                return;
              }
              const localeInfo = result?.settings?.localeInfo;
              if (!localeInfo || typeof localeInfo !== "object") {
                return;
              }
              this.webOsClockLocaleInfo = localeInfo;
              if (this.lastUiTickState) {
                this.lastUiTickState.clockMinuteKey = null;
                this.lastUiTickState.endsAtMinuteBucket = null;
              }
              this.updateUiTick();
            }
          });
        } catch (_) {
          this.webOsClockSettingsSubscription = null;
        }
      }
      this.params = params;
      this.streamLinkCacheProfileId = activeStreamLinkProfile();
      // Android: a link reopened from the reuse-last-link cache is fetched again after an error.
      this.linkCacheSourceUrl = params?.fromLinkCache ? String(params.streamUrl || "").trim() || null : null;
      this.linkRefreshAttemptedUrl = null;
      this.trackPreferenceContentId = this.getTrackPreferenceContentId();
      this.subtitleDelayPreferenceVideoId = this.getSubtitleDelayPreferenceVideoId();
      this.rememberedAudioTrackPreference = TrackPreferencesStore.getAudio(this.trackPreferenceContentId);
      this.rememberedSubtitleTrackPreference = TrackPreferencesStore.getSubtitle(this.trackPreferenceContentId);
      if (Environment.isWebOS()) {
        void PlayerController.refreshWebOsDeviceInfo?.();
      }
      this.contentLanguage = resolveRouteContentLanguage(params);
      this.externalFrameUrl = String(params.externalFrameUrl || "").trim();
      if (this.releaseImageProxyReadyListener) {
        this.releaseImageProxyReadyListener();
        this.releaseImageProxyReadyListener = null;
      }
      if (Environment.isWebOS()) {
        this.releaseImageProxyReadyListener = onWebOsImageProxyReady(() => {
          this.renderControlButtons();
          void this.preloadPlayerSourceLogos();
          this.scheduleSourceLogoRender();
        });
        void ensureWebOsImageProxyReady();
      }

      // TV players only scale the picture safely without zooming the element:
      // a zoom also enlarges or pushes off screen the cues the engine draws.
      // Samsung documents letter-box and full-screen only; LG offers web apps no
      // picture format at all (object-fit is ignored there).
      const platformAspectModes = Environment.isWebOS() ? ["ORIGINAL"] : Environment.isTizen() ? ["ORIGINAL", "STRETCH"] : null;
      this.aspectModes = ASPECT_MODE_DEFINITIONS.filter(
        (definition) => !platformAspectModes || platformAspectModes.includes(definition.id)
      ).map((definition) => ({
        ...definition,
        label: t(definition.labelKey, {}, definition.fallbackLabel)
      }));

      this.streamCandidates = this.normalizeStreamCandidates(Array.isArray(params.streamCandidates) ? params.streamCandidates : []);
      const preferredStreamId = String(params?.preferredStreamId || "").trim();
      const preferredStreamCandidate = preferredStreamId
        ? this.streamCandidates.find((stream) => String(stream?.id || "") === preferredStreamId) || null
        : null;
      const initialStreamCandidate = preferredStreamCandidate || this.selectBestStreamCandidate(this.streamCandidates);
      const initialStreamLocator = params.streamUrl || initialStreamCandidate?.url || initialStreamCandidate?.externalUrl || null;
      const initialStreamUrl = directPlaybackUrl(params.streamUrl) || streamDirectPlaybackUrl(initialStreamCandidate);
      // Android source fallback: only a source auto selection picked falls back.
      this.autoSelectedSourceKey = params?.autoPlayNav && initialStreamCandidate ? sourceFallbackKey(initialStreamCandidate) : null;
      this.sourceFallbackAttempts = 0;
      this.sourceFallbackTriedKeys = new Set();
      this.sourceFallbackInFlight = false;
      this.sourceFallbackExhausted = false;
      if (!this.streamCandidates.length && initialStreamLocator) {
        this.streamCandidates = this.normalizeStreamCandidates([
          {
            url: initialStreamLocator,
            title: "Current source",
            addonName: "Current",
            isSynthetic: true
          }
        ]);
      }

      this.currentStreamIndex = this.streamCandidates.findIndex(
        (stream) =>
          (preferredStreamCandidate && String(stream?.id || "") === String(preferredStreamCandidate.id || "")) ||
          stream.url === initialStreamLocator ||
          stream.externalUrl === initialStreamLocator ||
          (initialStreamUrl && streamDirectPlaybackUrl(stream) === initialStreamUrl)
      );
      if (this.currentStreamIndex < 0) {
        this.currentStreamIndex = 0;
      }
      this.initialFilenameStreamCandidate = this.streamCandidates[this.currentStreamIndex] || null;
      // Remember the stream that actually plays so the stream list can focus it on
      // the next visit. Only persist when the caller provided a real candidate list
      // (this skips trailers and synthetic single-url playback).
      if (Array.isArray(params.streamCandidates) && params.streamCandidates.length) {
        const playingStreamCandidate = this.streamCandidates[this.currentStreamIndex] || null;
        this.rememberSelectedStreamPreference(playingStreamCandidate);
      }
      this.activePlaybackSourceContext =
        this.getPlaybackSourceContext(
          preferredStreamCandidate || initialStreamCandidate || this.streamCandidates[this.currentStreamIndex] || null
        ) || this.normalizePlaybackSourceContext(params.playbackSourceContext || params.sourceContext || null);
      this.currentEngineFsStream = null;
      this.engineFsCleanupInFlight = new Set();

      initializePlayerMountState.call(this, params, initialStreamUrl);
      // Android PlayerDebugStatsOverlay: the HUD waits for the first frame on its own.
      this.syncPlayerStatsHud?.();
      const playerSettings = PlayerSettingsStore.get();
      // Text subtitles are drawn by the app with the chosen appearance, as on Android.
      this.subtitleRenderMode = "html";
      this.subtitleDelayMs = SubtitleDelayPreferencesStore.get(this.subtitleDelayPreferenceVideoId);
      this.subtitleStyleSettings = {
        ...playerSettings.subtitleStyle,
        preferredLanguage: extractSubtitleLanguageSetting(
          playerSettings.subtitleStyle?.preferredLanguage || playerSettings.subtitleLanguage || "off"
        ),
        secondaryPreferredLanguage: extractSubtitleLanguageSetting(
          playerSettings.subtitleStyle?.secondaryPreferredLanguage || playerSettings.secondarySubtitleLanguage || "off"
        )
      };
      this.audioAmplificationDb = clamp(
        Number(playerSettings.audioAmplificationDb || 0),
        AUDIO_AMPLIFICATION_MIN_DB,
        AUDIO_AMPLIFICATION_MAX_DB
      );
      this.persistAudioAmplification = Boolean(playerSettings.persistAudioAmplification);
      this.audioAmplificationAvailable =
        supportsTvWebAudioAmplification() && typeof (globalThis.AudioContext || globalThis.webkitAudioContext) === "function";
      this.audioContext = null;
      this.audioGainNode = null;
      this.audioMediaSource = null;

      this.renderPlayerUi();
      this.bindPlayerExitCleanup();
      if (!this.isExternalFrameMode()) {
        this.bindParty(navigationContext);
        this.loadPartyProfile();
      }
      this.pauseOverlayMeta = this.buildPauseOverlayMeta();
      if (!this.isExternalFrameMode()) {
        this.bindVideoEvents();
        this.bindMediaSessionHandlers();
        this.applyAudioAmplification();
        this.applySubtitlePresentationSettings();
        void this.fetchParentalGuide();
        void this.fetchSkipIntervals();
        void this.hydratePauseOverlayMeta();
        void loadPlayerShuffleWatched(this, mountToken);
        void this.loadPostPlayEpisodeMetadata(mountToken);
      }
      this.renderEpisodePanel();
      this.applyAspectMode({ showToast: false });
      if (!this.isExternalFrameMode()) {
        this.updateUiTick();
      }

      if (initialStreamUrl && !this.isExternalFrameMode()) {
        const sourceCandidate = this.getStreamCandidateByUrl(initialStreamUrl) || this.getCurrentStreamCandidate();
        this.activePlaybackUrl = initialStreamUrl;
        const awaitingStreamStartToken = Number(this.hdrAwaitingStreamStartToken || 0) + 1;
        this.hdrAwaitingStreamStartToken = awaitingStreamStartToken;
        this.hdrAwaitingStreamStart = "pending-bootstrap";
        let streamStartHandedOff = false;
        const clearAwaitingStreamStart = () => {
          if (this.hdrAwaitingStreamStartToken === awaitingStreamStartToken) {
            this.hdrAwaitingStreamStart = false;
          }
        };
        try {
          this.currentEngineFsStream = this.getEngineFsStateForStream(sourceCandidate);
          const prioritizeWebOsRemoteMkvPlayback =
            Environment.isWebOS() && !this.currentEngineFsStream && this.isCurrentSourceLikelyMkv(initialStreamUrl, sourceCandidate);
          const allowNativePlaybackDuringStartupAudioGate = shouldAllowNativePlaybackDuringStartupAudioGate({
            isHlsPlayback: this.isCurrentSourceLikelyHls(initialStreamUrl, sourceCandidate),
            isPrioritizedWebOsRemoteMkvPlayback: prioritizeWebOsRemoteMkvPlayback
          });
          if (prioritizeWebOsRemoteMkvPlayback) {
            // The probe must start only after webOS has accepted the media request,
            // but startup preference checks must already know discovery is pending.
            this.trackDiscoveryInProgress = true;
          }
          if (this.currentEngineFsStream) {
            this.engineFsPlaybackToken = claimEngineFsPlayback(this.currentEngineFsStream);
            this.releaseStartupAudioGate({ resume: false });
            this.startEngineFsKeepAlive(this.currentEngineFsStream);
          } else {
            this.engineFsPlaybackToken = "";
            this.enableStartupAudioGate({
              allowNativePlayback: allowNativePlaybackDuringStartupAudioGate,
              maxWaitMs: prioritizeWebOsRemoteMkvPlayback ? WEBOS_REMOTE_MKV_AUDIO_GATE_MAX_WAIT_MS : 0
            });
          }
          if (!this.currentEngineFsStream) {
            this.prefetchTizenEmbeddedAudioTracks(initialStreamUrl, sourceCandidate);
          }
          this.scheduleSourceStartupTimeout?.();
          const playbackContext = this.buildPlaybackContext(sourceCandidate);
          if (this.hdrAwaitingStreamStartToken === awaitingStreamStartToken) {
            this.hdrAwaitingStreamStart = "starting";
          }
          streamStartHandedOff = true;
          let playbackStartPromise;
          try {
            playbackStartPromise = this.startPlayerControllerPlayback(this.activePlaybackUrl, playbackContext, {
              mountToken,
              sourceCandidate
            });
          } catch (error) {
            clearAwaitingStreamStart();
            throw error;
          }
          Promise.resolve(playbackStartPromise).then(clearAwaitingStreamStart, clearAwaitingStreamStart);
          if (prioritizeWebOsRemoteMkvPlayback) {
            await playbackStartPromise;
            if (!this.isActiveMountToken(mountToken)) {
              return;
            }
          }
          if (prioritizeWebOsRemoteMkvPlayback) {
            this.loadManifestTrackDataForCurrentStream(this.activePlaybackUrl);
          } else {
            // The player must issue the first manifest request: some live
            // providers limit concurrent connections and reject a probe.
            const loadTrackDataAfterPlayback = () => {
              if (this.isActiveMountToken(mountToken) && this.activePlaybackUrl === initialStreamUrl) {
                this.loadManifestTrackDataForCurrentStream(this.activePlaybackUrl);
              }
            };
            void playbackStartPromise.then(loadTrackDataAfterPlayback, loadTrackDataAfterPlayback);
          }
          this.startTrackDiscoveryWindow({
            durationMs: prioritizeWebOsRemoteMkvPlayback ? WEBOS_REMOTE_MKV_AUDIO_GATE_MAX_WAIT_MS : 7000
          });
          this.schedulePlaybackStallGuard();
        } finally {
          if (!streamStartHandedOff) {
            clearAwaitingStreamStart();
          }
        }
      } else if (!this.isExternalFrameMode()) {
        const sourceCandidate = initialStreamCandidate || this.getCurrentStreamCandidate();
        if (
          sourceCandidate &&
          (canResolveMediaServerStream(sourceCandidate) ||
            DirectDebridResolver.canResolveStream(sourceCandidate) ||
            WebOsEngineFsResolver.canResolveStream(sourceCandidate) ||
            TizenStreamingServerResolver.canResolveStream(sourceCandidate))
        ) {
          void this.playStreamCandidate(sourceCandidate, {
            preservePendingRestore: true,
            mountToken
          });
        }
      }

      if (!this.isExternalFrameMode()) {
        this.loadSubtitles();
        this.syncTrackState();
        this.tickTimer = setInterval(() => this.requestUiTick(), 1000);
        this.startSkipIntervalCheckTimer();
        this.endedHandler = () => {
          if (PlayerController.isLivePlaybackItemType?.()) {
            return;
          }
          this.handlePlaybackEnded();
        };
        PlayerController.video?.addEventListener("ended", this.endedHandler);
        this.setControlsVisible(true, { focus: true });
      } else {
        this.loadingVisible = false;
        this.updateLoadingVisibility();
        this.setControlsVisible(false);
      }
    }
  };
}
