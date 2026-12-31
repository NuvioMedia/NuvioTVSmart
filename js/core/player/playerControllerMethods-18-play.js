import { hasVidaaRuntime, VidaaPlaybackProxy } from "../../platform/vidaa/companion.js";
import { observeProxyRedirects } from "./proxyRedirectObserver.js";
import { attachClearKeyMediaKeys, releaseClearKeyGuard } from "./clearKeyEme.js";
import { isInlineHlsUrl, normalizeInlineHlsUrl, resolveInlineHlsSource } from "./inlineHlsPlaylist.js";
import { normalizeClearKeys } from "../streams/clearKeys.js";
import { describeSourceHost, isDirectMediaProbeResponse, resolveTizenDirectRedirect } from "../../platform/tizen/tizenRedirectResolver.js";
import { findExpiringLink } from "../streams/expiringLinks.js";
import { ExpiringHlsSession } from "./expiringHls.js";
import { openTizenMkvSession } from "./tizenMkvSubtitles.js";
import * as internals from "./playerController.js";

export function createPlayerControllerMethods18() {
  const {
    Platform,
    TizenPlaybackProxy,
    WebOsPlaybackProxy,
    WebOsPlaybackBuffer,
    logEngineFsDebug,
    logTizenAvPlayDebug,
    logWebOsPlaybackDebug
  } = internals;

  return {
    setClearKeyAudioDisabled(value) {
      this.clearKeyAudioDisabled = Boolean(value);
    },
    chooseClearKeyPlaybackEngine(sourceType) {
      const mimeType = this.normalizeMimeType(sourceType || "");
      if (this.isLikelyDashMimeType(mimeType)) {
        return "dash.js";
      }
      if (this.isLikelyHlsMimeType(mimeType)) {
        return "hls.js";
      }
      return null;
    },
    async prepareClearKeyPlayback() {
      try {
        if (this.currentClearKeys && this.currentClearKeys !== this.preparedClearKeySet && (this.dashInstance || this.hlsInstance)) {
          // A different key set needs the MediaSource gone first: Chromium
          // before ~90 cannot replace MediaKeys while it is attached.
          this.teardownDashInstance();
          this.teardownHlsInstance();
        }
        this.preparedClearKeySet = this.currentClearKeys;
        this.clearKeySession = await attachClearKeyMediaKeys(this.video, this.currentClearKeys);
        return true;
      } catch (error) {
        this.lastPlaybackErrorCode = 4;
        this.clearKeySession = null;
        this.isPlaying = false;
        this.syncPlaybackKeepAwake?.();
        const reason = String(error?.message || error || "ClearKey unavailable");
        throw new Error(`ClearKey decryption is not available (${reason})`, { cause: error });
      }
    },
    async play(
      url,
      {
        itemId = null,
        itemType = "movie",
        imdbId = null,
        tmdbId = null,
        traktId = null,
        videoId = null,
        season = null,
        episode = null,
        title = null,
        poster = null,
        background = null,
        episodeTitle = null,
        requestHeaders = {},
        mediaSourceType = null,
        clearKeys = null,
        streamAudioDelay = null,
        forceEngine = null,
        streamIdentity = null,
        cloudSessionToken = null,
        preserveTrackSelections = false,
        forceLocalProxy = false,
        // Resolves the function that opens another version of the file in its place.
        prepareNativeSource = null
      } = {}
    ) {
      this.cancelProxyRedirectObservation?.();
      this.cancelProxyRedirectObservation = null;
      if (!this.video) return;
      this.stopWebOsDtsAudioTranscode({ resetFailures: true });
      this.stopTizenDtsAudioTranscode({ resetFailures: true });
      this.stopWebOsPlaybackBuffer();

      const requestedUrl = String(url || "").trim();
      const playToken = Number(this.playRequestToken || 0) + 1;
      this.playRequestToken = playToken;
      this.playbackTeardownPendingToken = playToken;
      try {
        this.stopProgressSaving();
        this.cancelProgressSyncAfterSeek();

        await this.flushCurrentProgress({ allowCloudSync: false });
        if (!this.isPlaybackRequestActive(playToken)) {
          return;
        }

        if (!preserveTrackSelections || !this.playbackSessionActive) {
          this.stopWebOsServiceKeepAlive();
          this.clearWebOsTrackSelections();
        }

        // Duration can temporarily regress while webOS tears down or restages its
        // native media pipeline. Keep the maximum duration for this playback only,
        // matching Android TV's lastKnownDuration contract.
        this.lastKnownDurationSeconds = 0;
        this.lastProgressSnapshot = null;
        this.watchProgressSession = { completedKeys: new Set() };
        this.lastSavedProgressPositionMs = 0;
        this.playbackSessionActive = true;
        this.applyStartupAudioGateToVideo();

        this.currentItemId = itemId;
        this.currentItemType = itemType;
        this.currentImdbId = imdbId || null;
        this.currentTmdbId = tmdbId || null;
        this.currentTraktId = traktId || null;
        this.currentVideoId = videoId;
        this.currentSeason = season == null ? null : Number(season);
        this.currentEpisode = episode == null ? null : Number(episode);
        this.currentCloudSessionToken = String(cloudSessionToken || "").trim() || null;
        this.currentItemTitle = title || null;
        this.currentItemPoster = poster || null;
        this.currentItemBackground = background || null;
        this.currentEpisodeTitle = episodeTitle || null;
        this.currentStreamIdentity = streamIdentity || null;
        if (this.currentPlaybackUrl && this.currentPlaybackUrl !== requestedUrl) {
          this.clearKeyAudioDisabled = false;
        }
        this.currentPlaybackUrl = requestedUrl;
        this.currentPlaybackHeaders = { ...(requestHeaders || {}) };
        this.currentClearKeys = normalizeClearKeys(clearKeys);
        this.currentStreamAudioDelay = streamAudioDelay;
        if (this.currentClearKeys) {
          this.clearKeyPlaybackUrl = requestedUrl;
        } else if (!this.clearKeySession || requestedUrl !== this.clearKeyPlaybackUrl) {
          // Another, non-ClearKey source on the same element (or a ClearKey
          // attempt that failed before attaching): let its own DRM install key
          // systems again. The ClearKey MediaKeys stay attached; they do not
          // affect clear or differently protected media.
          releaseClearKeyGuard(this.video);
          this.clearKeySession = null;
        }
        this.currentPlaybackMediaSourceType = this.resolveRuntimeSourceType(mediaSourceType);
        this.lastPlaybackErrorCode = 0;
        this.lastHlsErrorDiagnostic = null;

        let sourceType = this.currentPlaybackMediaSourceType || this.resolveRuntimeSourceType(this.guessMediaMimeType(url)) || null;
        if (!forceEngine) {
          sourceType = await this.resolveRemoteMediaSourceType(url, sourceType, requestHeaders, itemType);
          this.currentPlaybackMediaSourceType = sourceType;
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
        }
        if (!forceEngine && this.isTizenHlsSource(url, sourceType)) {
          // Load hls.js before choosing the engine so getPlaybackEngineCandidates()
          // can distinguish a supported MSE path from a platform that needs the
          // existing AVPlay/native-HLS fallback ladder.
          await this.ensureAdaptiveLibrariesForSource(sourceType, "hls.js");
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
        }
        if (!forceEngine && !Platform.isTizen() && !this.video.loadNativeSource && this.isLikelyDashMimeType(sourceType)) {
          // Same for dash.js, which is only offered once loaded.
          await this.ensureAdaptiveLibrariesForSource(sourceType, "dash.js");
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
        }
        let preferredEngine = forceEngine || this.choosePlaybackEngine(url, sourceType, itemType);
        if (this.currentClearKeys && !this.video.loadNativeSource) {
          // ClearKey only exists in the MSE path: the native pipelines cannot be
          // handed any key. DASH and HLS run on their MSE engine whatever the
          // setting or the caller asked for.
          preferredEngine = this.chooseClearKeyPlaybackEngine(sourceType) || preferredEngine;
        }
        await this.ensureAdaptiveLibrariesForSource(sourceType, preferredEngine);
        if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
          return;
        }
        if ((this.currentClearKeys && !this.video.loadNativeSource) || this.clearKeySession) {
          await this.prepareClearKeyPlayback();
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
        }

        let playbackUrl = requestedUrl;
        const isInlineHls = isInlineHlsUrl(requestedUrl);
        let tizenProxyUnavailable = false;
        let tizenAvPlayFallbackForProxyUnavailable = false;
        const canUseTizenPlaybackProxy =
          Platform.isTizen() && (this.canUseAvPlay() || preferredEngine === "hls.js" || preferredEngine === "native-hls");
        const playbackProxy = canUseTizenPlaybackProxy
          ? TizenPlaybackProxy
          : Platform.isWebOS()
            ? WebOsPlaybackProxy
            : hasVidaaRuntime() && !isInlineHls
              ? VidaaPlaybackProxy
              : null;
        const isTizenAvPlayVod =
          Platform.isTizen() &&
          preferredEngine === this.getPlatformAvplayEngineName() &&
          !this.isLivePlaybackItemType(itemType || this.currentItemType);
        // The local proxy is only a fallback: never require it for a source that
        // plays without it.
        // - Redirect-only (Tizen AVPlay VOD, no headers to forward): resolve the
        //   addon redirect here and hand AVPlay the final media URL, as Stremio
        //   does; some Tizen 6.0 firmware rejects seeks on redirect endpoints.
        // - Headers the player cannot send (Referer on AVPlay, any header on the
        //   webOS <video>): play directly when the CDN serves the media without
        //   them. Adaptive manifests keep the proxy because their segments may
        //   still need the headers.
        const proxyRequired =
          playbackProxy === TizenPlaybackProxy
            ? TizenPlaybackProxy.requiresProxy(requestedUrl, requestHeaders, { playbackEngine: preferredEngine })
            : Boolean(playbackProxy?.requiresProxy(requestedUrl, requestHeaders));
        const headersNeedProxy =
          playbackProxy === TizenPlaybackProxy
            ? TizenPlaybackProxy.requiresProxy(requestedUrl, requestHeaders, {
                playbackEngine: preferredEngine,
                resolveRedirects: false
              })
            : proxyRequired;
        const isAdaptiveSource = this.isLikelyHlsMimeType(sourceType) || this.isLikelyDashMimeType(sourceType);
        const canPlayDirectWithoutHeaders =
          playbackProxy === WebOsPlaybackProxy || (Platform.isTizen() && preferredEngine === this.getPlatformAvplayEngineName());
        // ExoPlayer ignores a live playlist that does not follow the previous one;
        // the Samsung players mix them and replay scenes. The local proxy filters
        // them (playback-stable-live-segments-patch.cjs).
        const forceTizenLocalProxy =
          playbackProxy === TizenPlaybackProxy &&
          (Boolean(forceLocalProxy) ||
            (preferredEngine !== "hls.js" &&
              this.isLikelyHlsMimeType(sourceType) &&
              this.isLivePlaybackItemType(itemType || this.currentItemType)));
        let routedThroughLocalProxy = false;
        let directResolution = null;
        if (
          !forceTizenLocalProxy &&
          proxyRequired &&
          !isAdaptiveSource &&
          (headersNeedProxy ? canPlayDirectWithoutHeaders : isTizenAvPlayVod)
        ) {
          const resolution = await resolveTizenDirectRedirect(requestedUrl, headersNeedProxy ? {} : requestHeaders);
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
          const status = Number(resolution.details?.status || 0);
          const usable =
            (resolution.reason === "resolved" || resolution.reason === "no-redirect") &&
            (headersNeedProxy ? isDirectMediaProbeResponse(resolution.details) : status === 200 || status === 206);
          const log = Platform.isTizen() ? logTizenAvPlayDebug : logWebOsPlaybackDebug;
          log("Playback source direct check (local proxy bypass)", {
            usable,
            headersNeedProxy,
            reason: resolution.reason,
            fromHost: describeSourceHost(requestedUrl),
            toHost: describeSourceHost(resolution.url),
            ...(resolution.details || {})
          });
          if (usable) {
            directResolution = resolution;
          }
        }
        if (directResolution) {
          playbackUrl = directResolution.url;
          this.currentPlaybackUrl = playbackUrl;
        } else if (playbackProxy) {
          const proxyOptions = Platform.isTizen() ? { playbackEngine: preferredEngine, forceProxy: forceTizenLocalProxy } : undefined;
          const proxyResult = isInlineHls
            ? await resolveInlineHlsSource(playbackProxy, requestedUrl, requestHeaders, proxyOptions)
            : await playbackProxy.resolve(requestedUrl, requestHeaders, proxyOptions);
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
          if (Platform.isTizen() && proxyResult?.status === "unavailable") {
            const avplayEngine = this.getPlatformAvplayEngineName();
            const canPreserveHeadersWithAvPlay = !TizenPlaybackProxy.requiresProxy(requestedUrl, requestHeaders, {
              playbackEngine: avplayEngine,
              resolveRedirects: false
            });
            const canFallbackToAvPlay =
              !isInlineHls &&
              !forceEngine &&
              this.isLikelyHlsMimeType(sourceType) &&
              (preferredEngine === "hls.js" || preferredEngine === "native-hls") &&
              this.canUseAvPlay() &&
              canPreserveHeadersWithAvPlay;
            if (canFallbackToAvPlay) {
              // AVPlay can carry Cookie/User-Agent natively. Use the existing
              // Tizen HLS fallback only when it preserves every declared header.
              preferredEngine = avplayEngine;
              tizenAvPlayFallbackForProxyUnavailable = true;
            } else {
              // Never start a raw browser request after EngineFS failed to
              // preserve headers that Android's HTTP data source would send.
              tizenProxyUnavailable =
                isInlineHls ||
                TizenPlaybackProxy.requiresProxy(requestedUrl, requestHeaders, {
                  playbackEngine: preferredEngine,
                  resolveRedirects: false
                });
            }
          }
          playbackUrl = String(proxyResult?.url || requestedUrl).trim() || requestedUrl;
          if (proxyResult?.proxied) {
            routedThroughLocalProxy = true;
            this.currentPlaybackUrl = playbackUrl;
            this.cancelProxyRedirectObservation = observeProxyRedirects(this, {
              requestedUrl,
              playbackUrl,
              playToken,
              reportUrl: proxyResult.redirectReportUrl
            });
            this.startWebOsPlaybackKeepAlive();
            if (Platform.isTizen()) {
              let sourceHost = null;
              try {
                sourceHost = new URL(requestedUrl).host;
              } catch (_) {
                // Keep diagnostics useful without exposing header-bearing proxy URLs.
              }
              logTizenAvPlayDebug("Tizen AVPlay source routed through local proxy", {
                baseUrl: proxyResult.baseUrl,
                headerNames: proxyResult.headerNames,
                sourceHost
              });
            } else {
              logWebOsPlaybackDebug("PlayerController: webOS playback proxy selected", {
                baseUrl: proxyResult.baseUrl,
                headerNames: proxyResult.headerNames,
                playbackUrl
              });
            }
          } else if (Platform.isWebOS()) {
            this.stopWebOsPlaybackKeepAlive();
          }
        }

        const expiringLink = findExpiringLink(requestedUrl);
        this.expiringHlsSession = expiringLink
          ? new ExpiringHlsSession({
              link: expiringLink,
              url: playbackUrl,
              resolveUrl: async (nextUrl) => {
                if (!routedThroughLocalProxy) return nextUrl;
                const options = Platform.isTizen() ? { playbackEngine: "hls.js", forceProxy: true } : undefined;
                return (await playbackProxy.resolve(nextUrl, requestHeaders, options)).url;
              },
              fetchPlaylist: async (playlistUrl) => {
                const response = await fetch(playlistUrl, { headers: this.headersForHls(requestHeaders) });
                return response.ok ? { url: response.url, text: await response.text() } : null;
              }
            })
          : null;

        if (isInlineHls && !routedThroughLocalProxy) {
          playbackUrl = normalizeInlineHlsUrl(requestedUrl);
          this.currentPlaybackUrl = playbackUrl;
        }

        // Direct AVPlay sources are often redirect endpoints. AVPlay plays them
        // but rejects every seek with PLAYER_ERROR_INVALID_STATE, so hand it the
        // final media URL when the local proxy is not handling the source.
        if (isTizenAvPlayVod && !directResolution && playbackUrl === requestedUrl) {
          // Nothing else can resolve it from here, so wait as long as Android's
          // player does for a slow add-on (PlayerPlaybackNetworking.kt).
          const resolution = await resolveTizenDirectRedirect(playbackUrl, requestHeaders, { timeoutMs: 15000 });
          if (!this.isPlaybackRequestActive(playToken, requestedUrl)) {
            return;
          }
          logTizenAvPlayDebug("Tizen AVPlay source checked for redirects", {
            reason: resolution.reason,
            redirected: Boolean(resolution.redirected),
            fromHost: describeSourceHost(requestedUrl),
            toHost: resolution.redirected ? describeSourceHost(resolution.url) : null,
            ...(resolution.details || {})
          });
          // Same rule as the proxy bypass above: only trust a redirect target
          // that actually serves the media.
          const status = Number(resolution.details?.status || 0);
          if (resolution.redirected && (status === 200 || status === 206)) {
            playbackUrl = resolution.url;
            this.currentPlaybackUrl = playbackUrl;
          }
        }

        // #2291 test build: same checks as below, resolve() overwrites it when they all pass.
        WebOsPlaybackBuffer.lastAttempt = `skipped   ${[
          !WebOsPlaybackBuffer.isSupported() && "no service",
          !(WebOsPlaybackBuffer.getRequestedMb() > 0) && "settings off",
          !WebOsPlaybackBuffer.canBufferSource(requestedUrl) && "source url",
          preferredEngine !== "native-file" && `engine ${preferredEngine}`,
          isAdaptiveSource && "adaptive",
          this.isLivePlaybackItemType(itemType || this.currentItemType) && "live",
          (this.isEngineFsPlaybackUrl(requestedUrl) || this.isEngineFsPlaybackUrl(playbackUrl)) && "torrent",
          !this.isRemoteDirectHttpSource(requestedUrl) && "local source"
        ]
          .filter(Boolean)
          .join(", ")}`;

        if (
          Platform.isWebOS() &&
          WebOsPlaybackBuffer.isSupported() &&
          WebOsPlaybackBuffer.getRequestedMb() > 0 &&
          WebOsPlaybackBuffer.canBufferSource(requestedUrl) &&
          preferredEngine === "native-file" &&
          !isAdaptiveSource &&
          !this.isLivePlaybackItemType(itemType || this.currentItemType) &&
          !this.isEngineFsPlaybackUrl(requestedUrl) &&
          !this.isEngineFsPlaybackUrl(playbackUrl) &&
          this.isRemoteDirectHttpSource(requestedUrl)
        ) {
          const bufferResult = await WebOsPlaybackBuffer.resolve(requestedUrl, requestHeaders, {
            fallbackUrl: playbackUrl,
            sourceType
          });
          if (!this.isPlaybackRequestActive(playToken)) {
            if (bufferResult?.sessionId) WebOsPlaybackBuffer.stop(bufferResult.sessionId);
            return;
          }
          if (bufferResult?.status === "success" && bufferResult.url) {
            playbackUrl = bufferResult.url;
            this.webOsPlaybackBufferSessionId = bufferResult.sessionId;
            this.currentPlaybackUrl = playbackUrl;
            this.cancelProxyRedirectObservation?.();
            this.cancelProxyRedirectObservation = null;
            logWebOsPlaybackDebug("PlayerController: webOS playback buffer selected", {
              bufferMb: bufferResult.bufferMb,
              requestedMb: bufferResult.requestedMb,
              sourceHost: describeSourceHost(requestedUrl)
            });
          }
        }

        if (Platform.isWebOS() && !this.webOsPlaybackKeepAliveHandle) {
          this.startWebOsServiceKeepAlive();
        }

        try {
          const parsedUrl = new URL(String(playbackUrl || ""));
          const isEngineFsUrl = /\/([0-9a-f]{40})\/\d+(?:\/|$)/i.test(parsedUrl.pathname);
          if (isEngineFsUrl) {
            const host = parsedUrl.hostname;
            const baseUrlKind = host === "127.0.0.1" || host === "localhost" || host === "::1" ? "local-service" : "public-service";
            logEngineFsDebug("PlayerController: EngineFS playback selected", {
              baseUrlKind,
              playbackUrl,
              declaredMediaSourceType: this.currentPlaybackMediaSourceType || null,
              chosenSourceType: sourceType || null,
              playbackEngine: preferredEngine,
              webOsLoadMode: Platform.isWebOS() ? "src-mediaid-load-play" : null
            });
          }
        } catch (_) {
          // ignore logging errors
        }
        // Tizen/webOS may replace the requested source with a local proxy URL.
        // Keep failover attempts keyed by the stable source URL because PlayerScreen
        // asks for alternatives using the original stream URL.
        this.rememberPlaybackEngineAttempt(requestedUrl, preferredEngine, {
          reset: !forceEngine
        });

        this.teardownAdaptiveInstances();
        this.teardownAvPlay();
        Array.from(this.video.querySelectorAll("source")).forEach((node) => node.remove());
        this.video.pause();
        this.video.removeAttribute("src");
        this.video.load();
        this.resetNativeMediaState();
        // Keep resume pending while the MKV service opens. Otherwise a video
        // event can seek the empty HTML element before AVPlay takes over.
        let mkvSession = null;
        if (
          isTizenAvPlayVod &&
          !tizenProxyUnavailable &&
          !forceEngine &&
          !isAdaptiveSource &&
          sourceType !== "video/mp4" &&
          !this.currentClearKeys &&
          !routedThroughLocalProxy &&
          !forceTizenLocalProxy &&
          !Object.keys(requestHeaders || {}).length &&
          !this.isEngineFsPlaybackUrl(playbackUrl)
        ) {
          mkvSession = await openTizenMkvSession(this, requestedUrl, playbackUrl, playToken);
          if (!this.isPlaybackRequestActive(playToken, playbackUrl)) {
            mkvSession?.close();
            return;
          }
        }
        if (this.playbackTeardownPendingToken === playToken) {
          this.playbackTeardownPendingToken = 0;
        }
        if (tizenProxyUnavailable) {
          this.isPlaying = false;
          this.stopProgressSaving();
          this.syncPlaybackKeepAwake?.();
          throw new Error("Tizen playback proxy unavailable; declared request headers cannot be forwarded");
        }
        const nativeFallbackEngine = this.isLikelyHlsMimeType(sourceType)
          ? "native-hls"
          : this.isLikelyDashMimeType(sourceType)
            ? "native-dash"
            : "native-file";

        // Lets PlayerScreen retry a stuck direct AVPlay start through the local proxy.
        this.lastTizenAvPlayRoute =
          Platform.isTizen() && preferredEngine === this.getPlatformAvplayEngineName()
            ? { url: requestedUrl, viaLocalProxy: routedThroughLocalProxy }
            : null;
        if (preferredEngine === this.getPlatformAvplayEngineName()) {
          let avplayStarted = false;
          if (mkvSession) {
            avplayStarted = this.playWithAvPlay(mkvSession.url, {}, sourceType, playToken, playbackUrl, mkvSession);
            if (!avplayStarted) mkvSession.close();
          }
          if (!avplayStarted) avplayStarted = this.playWithAvPlay(playbackUrl, requestHeaders, sourceType, playToken);
          if (!avplayStarted) {
            if (tizenAvPlayFallbackForProxyUnavailable) {
              this.isPlaying = false;
              this.stopProgressSaving();
              this.syncPlaybackKeepAwake?.();
              throw new Error("AVPlay could not start HLS while the Tizen playback proxy was unavailable");
            }
            const isRemoteProgressiveTizenSource =
              Platform.isTizen() && nativeFallbackEngine === "native-file" && this.isRemoteDirectHttpSource(playbackUrl);
            if (isRemoteProgressiveTizenSource) {
              if (!this.isPlaybackRequestActive(playToken, playbackUrl)) {
                return;
              }
              this.isPlaying = false;
              this.stopProgressSaving();
              this.emitVideoEvent("error", {
                playbackEngine: this.getPlatformAvplayEngineName(),
                mediaErrorCode: this.getLastPlaybackErrorCode() || 4,
                avplayError: "AVPlay startup failed before prepareAsync"
              });
              return;
            }
            this.applyNativeSource(playbackUrl, sourceType || null, nativeFallbackEngine);
            this.attemptVideoPlay({
              warningLabel: "Playback start rejected",
              playToken,
              beforePlay: () => this.waitForNativeMediaId(),
              onRejected: (error) => {
                if (!this.isUnsupportedSourceError(error) || !this.canUseAvPlay()) {
                  return false;
                }
                const fallbackStarted = this.playWithAvPlay(playbackUrl, requestHeaders, sourceType, playToken);
                if (fallbackStarted) {
                  this.isPlaying = true;
                }
                return fallbackStarted;
              }
            });
          }
        } else if (preferredEngine === "hls.js") {
          const hlsStarted = this.playWithHlsJs(playbackUrl, requestHeaders, playToken);
          if (!hlsStarted) {
            if (this.currentClearKeys) {
              // The native HLS pipeline has no CDM to decrypt the samples with.
              this.isPlaying = false;
              this.syncPlaybackKeepAwake?.();
              throw new Error("ClearKey needs the MSE HLS pipeline, which is not available");
            }
            this.applyNativeSource(playbackUrl, sourceType || "application/vnd.apple.mpegurl", "native-hls");
            this.attemptVideoPlay({
              warningLabel: "Playback start rejected",
              playToken,
              beforePlay: () => this.waitForNativeMediaId()
            });
          }
        } else if (preferredEngine === "dash.js") {
          const dashStarted = this.playWithDashJs(playbackUrl, playToken);
          if (!dashStarted) {
            if (this.currentClearKeys) {
              // The native DASH pipeline has no CDM to decrypt the samples with.
              this.isPlaying = false;
              this.syncPlaybackKeepAwake?.();
              throw new Error("ClearKey needs the MSE DASH pipeline, which is not available");
            }
            this.applyNativeSource(playbackUrl, sourceType || "application/dash+xml", "native-dash");
          }
          this.attemptVideoPlay({
            warningLabel: "DASH playback start rejected",
            playToken,
            beforePlay: dashStarted ? null : () => this.waitForNativeMediaId()
          });
        } else if (preferredEngine === "native-hls") {
          this.applyNativeSource(playbackUrl, sourceType || "application/vnd.apple.mpegurl", "native-hls");
          this.attemptVideoPlay({
            warningLabel: "Native HLS playback start rejected",
            playToken,
            beforePlay: () => this.waitForNativeMediaId(),
            onRejected: (error) => {
              if (!this.isUnsupportedSourceError(error)) {
                return false;
              }
              const fallbackStarted = this.playWithHlsJs(playbackUrl, requestHeaders, playToken);
              if (fallbackStarted) {
                this.isPlaying = true;
              }
              return fallbackStarted;
            }
          });
        } else if (preferredEngine === "native-dash") {
          this.applyNativeSource(playbackUrl, sourceType || "application/dash+xml", "native-dash");
          this.attemptVideoPlay({
            warningLabel: "Native DASH playback start rejected",
            playToken,
            beforePlay: () => this.waitForNativeMediaId(),
            onRejected: (error) => {
              if (!this.isUnsupportedSourceError(error) || !this.canUseDashJs()) {
                return false;
              }
              const fallbackStarted = this.playWithDashJs(playbackUrl, playToken);
              if (fallbackStarted) {
                this.isPlaying = true;
              }
              return fallbackStarted;
            }
          });
        } else if (preferredEngine === "native-file" && prepareNativeSource && (await this.startReplacementSource(prepareNativeSource))) {
          // The conversion loads the file by itself.
        } else {
          if (!this.isPlaybackRequestActive(playToken, playbackUrl)) {
            return;
          }
          const isWebOsEngineFsPlayback = Platform.isWebOS() && this.isEngineFsPlaybackUrl(playbackUrl);
          const isWebOsMatroskaPlayback = Platform.isWebOS() && this.normalizeMimeType(sourceType) === "video/x-matroska";
          const shouldStageWebOsNativePlayback = isWebOsEngineFsPlayback || isWebOsMatroskaPlayback;
          if (shouldStageWebOsNativePlayback) {
            // Match Stremio's webOS startup order: src -> mediaId -> load -> play.
            this.applyWebOsStagedNativeSource(playbackUrl, "native-file");
            await this.prepareWebOsStagedNativePlayback(playToken, playbackUrl);
            if (!this.isPlaybackRequestActive(playToken, playbackUrl)) {
              return;
            }
          } else {
            this.applyNativeSource(playbackUrl, sourceType || null, "native-file");
          }
          this.attemptVideoPlay({
            warningLabel: "Playback start rejected",
            playToken,
            beforePlay: async () => {
              if (!shouldStageWebOsNativePlayback) await this.waitForNativeMediaId();
              return this.waitForWebOsInitialBuffer(playToken, playbackUrl);
            },
            onRejected: (error) => {
              if (!this.isUnsupportedSourceError(error) || !this.canUseAvPlay() || !this.isLikelyDirectFileUrl(playbackUrl)) {
                return false;
              }
              const fallbackStarted = this.playWithAvPlay(playbackUrl, requestHeaders, sourceType, playToken);
              if (fallbackStarted) {
                this.isPlaying = true;
              }
              return fallbackStarted;
            }
          });
        }

        if (!this.isPlaybackRequestActive(playToken)) {
          return;
        }
        this.isPlaying = true;
        this.syncPlaybackKeepAwake();
        this.startProgressSaving();
      } finally {
        if (this.playbackTeardownPendingToken === playToken) {
          this.playbackTeardownPendingToken = 0;
        }
      }
    }
  };
}
