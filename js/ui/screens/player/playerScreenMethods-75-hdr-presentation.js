/* eslint-disable no-unused-vars */
import * as internals from "./playerScreenContext.js";
import { playerControlsBrightness } from "../../../core/player/hdrSubtitleStyle.js";
import { isUnconfirmedHdrCapableAvPlay, readPlaybackHdrStatus, readStreamMetadataHdrHint } from "./playerPlaybackBadges.js";
import { getTvRuntimePerformanceProfile } from "../../../platform/tvRuntimePerformance.js";

const HDR_RECHECK_MS = 250;
const HDR_RECHECK_WINDOW_MS = 20000;
const HDR_CONSTRAINED_RECHECK_MS = 1000;
const HDR_CONSTRAINED_RECHECK_AFTER_MS = 1000;
const HDR_TRANSITION_BLACKOUT_MAX_MS = 25000;

function isConstrainedHdrRuntime() {
  try {
    if (getTvRuntimePerformanceProfile()?.isPerformanceConstrained === true) {
      return true;
    }
  } catch (_) {}
  try {
    return Boolean(globalThis.document?.body?.classList?.contains("performance-constrained"));
  } catch (_) {
    return false;
  }
}

export function createPlayerScreenMethods75() {
  const { PlayerController } = internals;

  return {
    clearHdrTransitionBlackout() {
      if (this.hdrTransitionBlackoutTimer != null) {
        clearTimeout(this.hdrTransitionBlackoutTimer);
        this.hdrTransitionBlackoutTimer = null;
      }
      this.hdrTransitionBlackoutActive = false;
      this.hdrTransitionBlackoutPendingConfirmation = false;
      this.uiRefs?.root?.classList?.remove?.("player-hdr-transition-blackout");
    },

    armHdrTransitionBlackout({ durationMs = HDR_TRANSITION_BLACKOUT_MAX_MS } = {}) {
      const uiRoot = this.uiRefs?.root;
      if (!uiRoot || this.hasPresentedPlaybackFrame || this.isStartupErrorVisible?.()) {
        return;
      }
      if (this.hdrTransitionBlackoutTimer != null) {
        clearTimeout(this.hdrTransitionBlackoutTimer);
        this.hdrTransitionBlackoutTimer = null;
      }
      const timeoutMs = Math.max(0, Number(durationMs || HDR_TRANSITION_BLACKOUT_MAX_MS));
      this.hdrTransitionBlackoutActive = true;
      uiRoot.classList?.add?.("player-hdr-transition-blackout");
      this.hdrTransitionBlackoutTimer = setTimeout(() => {
        this.hdrTransitionBlackoutTimer = null;
        this.clearHdrTransitionBlackout();
      }, timeoutMs);
    },

    /**
     * HDR/DV state for presentation. The decoder reports it after the first frames, so a
     * fresh stream is re-checked on a tight startup cadence and preserved across transient
     * reloads unless the source changes or SDR is explicitly confirmed.
     */
    isCurrentPlaybackHdr({ recheck = false } = {}) {
      const now = Date.now();
      const activeUrl = String(this.activePlaybackUrl || "");
      // Manifest variants are refreshed into a Set only when the variant list
      // changes, instead of scanning the array on every UI tick.
      let manifestVariantUris = null;
      if (activeUrl && this.hdrPlaybackSourceUrl && activeUrl !== this.manifestMasterUrl) {
        const manifestVariants = Array.isArray(this.manifestVariants) ? this.manifestVariants : null;
        if (manifestVariants?.length) {
          let variantCache = this.hdrManifestVariantCache;
          if (!variantCache || variantCache.source !== manifestVariants || variantCache.length !== manifestVariants.length) {
            variantCache = {
              source: manifestVariants,
              length: manifestVariants.length,
              uris: new Set(manifestVariants.map((variant) => variant?.uri))
            };
            this.hdrManifestVariantCache = variantCache;
          }
          manifestVariantUris = variantCache.uris;
        }
      }
      const isManifestVariant = Boolean(
        activeUrl && this.hdrPlaybackSourceUrl && (activeUrl === this.manifestMasterUrl || Boolean(manifestVariantUris?.has(activeUrl)))
      );
      const logicalUrl = isManifestVariant ? this.hdrPlaybackSourceUrl : activeUrl;
      const candidateKey = logicalUrl ? "" : String(this.getCurrentStreamCandidate?.()?.id || Number(this.currentStreamIndex || 0));
      const mountToken = Number(this.playerMountToken || 0);
      const sourceSnapshot = this.hdrPlaybackSourceSnapshot || (this.hdrPlaybackSourceSnapshot = {});
      const sourceChanged =
        !this.hdrPlaybackSourceKey ||
        sourceSnapshot.mountToken !== mountToken ||
        sourceSnapshot.logicalUrl !== logicalUrl ||
        sourceSnapshot.candidateKey !== candidateKey;
      if (sourceChanged) {
        sourceSnapshot.mountToken = mountToken;
        sourceSnapshot.logicalUrl = logicalUrl;
        sourceSnapshot.candidateKey = candidateKey;
        this.hdrPlaybackSourceKey = JSON.stringify([mountToken, logicalUrl, candidateKey]);
        this.hdrPlaybackSourceUrl = logicalUrl;
        this.hdrPlaybackKey = "";
        this.hdrPlaybackFirstCheckedAt = 0;
        this.hdrPlaybackCheckedAt = 0;
        this.currentPlaybackIsHdr = undefined;
        this.hdrTransitionBlackoutUsedForSourceKey = "";
      }

      const playbackEngine = String(PlayerController.playbackEngine || "");
      const videoWidth = Number(PlayerController.video?.videoWidth || 0);
      const videoHeight = Number(PlayerController.video?.videoHeight || 0);
      const streamIndex = Number(this.currentStreamIndex || 0);
      const hlsCurrentLevel = String(PlayerController.hlsInstance?.currentLevel ?? "");
      const avplayUrl = String(PlayerController.avplayUrl || "");
      const avplayReady = Boolean(PlayerController.avplayReady);
      const playbackSnapshot = this.hdrPlaybackSnapshot || (this.hdrPlaybackSnapshot = {});
      const playbackChanged =
        !this.hdrPlaybackKey ||
        playbackSnapshot.playbackEngine !== playbackEngine ||
        playbackSnapshot.activeUrl !== activeUrl ||
        playbackSnapshot.videoWidth !== videoWidth ||
        playbackSnapshot.videoHeight !== videoHeight ||
        playbackSnapshot.streamIndex !== streamIndex ||
        playbackSnapshot.hlsCurrentLevel !== hlsCurrentLevel ||
        playbackSnapshot.avplayUrl !== avplayUrl ||
        playbackSnapshot.avplayReady !== avplayReady;
      if (playbackChanged) {
        playbackSnapshot.playbackEngine = playbackEngine;
        playbackSnapshot.activeUrl = activeUrl;
        playbackSnapshot.videoWidth = videoWidth;
        playbackSnapshot.videoHeight = videoHeight;
        playbackSnapshot.streamIndex = streamIndex;
        playbackSnapshot.hlsCurrentLevel = hlsCurrentLevel;
        playbackSnapshot.avplayUrl = avplayUrl;
        playbackSnapshot.avplayReady = avplayReady;
        this.hdrPlaybackKey = JSON.stringify([
          playbackEngine,
          activeUrl,
          videoWidth,
          videoHeight,
          streamIndex,
          hlsCurrentLevel,
          avplayUrl,
          avplayReady
        ]);
        this.hdrPlaybackCheckedAt = 0;
      }

      if (this.currentPlaybackIsHdr === true && !recheck && this.hdrPlaybackCheckedAt) {
        return true;
      }

      const checkedAt = Number(this.hdrPlaybackCheckedAt || 0);
      const firstCheckedAt = Number(this.hdrPlaybackFirstCheckedAt || 0);
      const recheckMs =
        isConstrainedHdrRuntime() && firstCheckedAt > 0 && now - firstCheckedAt > HDR_CONSTRAINED_RECHECK_AFTER_MS
          ? HDR_CONSTRAINED_RECHECK_MS
          : HDR_RECHECK_MS;
      if (
        !recheck &&
        this.currentPlaybackIsHdr !== true &&
        checkedAt &&
        (now - Number(this.hdrPlaybackFirstCheckedAt || now) > HDR_RECHECK_WINDOW_MS || now - checkedAt < recheckMs)
      ) {
        return this.currentPlaybackIsHdr === true;
      }

      const status = readPlaybackHdrStatus(this, PlayerController);
      if (!status.ready) {
        return this.currentPlaybackIsHdr === true;
      }

      if (!this.hdrPlaybackFirstCheckedAt) {
        this.hdrPlaybackFirstCheckedAt = now;
      }
      this.hdrPlaybackCheckedAt = now;

      if (status.isHdr) {
        this.currentPlaybackIsHdr = true;
        return true;
      }
      if (this.currentPlaybackIsHdr === true && !status.confirmed) {
        return true;
      }
      if (!status.confirmed && PlayerController.isUsingAvPlay?.()) {
        return false;
      }
      this.currentPlaybackIsHdr = false;
      return false;
    },

    /** Applies the HDR subtitle colors and the control/menu brightness, once per change. */
    syncHdrPresentation({ force = false, recheck = false, beforeAvPlayStart = false, deferSubtitleRefresh = false } = {}) {
      const uiRoot = this.uiRefs?.root;
      if (!uiRoot || !PlayerController.video) {
        return;
      }
      const wasHdr = this.currentPlaybackIsHdr === true;
      const isHdr = this.isCurrentPlaybackHdr({ recheck });
      const style = this.subtitleStyleSettings || {};
      const wasDimmed =
        typeof uiRoot.classList?.contains === "function" ? uiRoot.classList.contains("player-hdr-dim") : Boolean(this.hdrDimApplied);
      // Keep loading overlays at normal 100% SDR brightness during initial connection/headers.
      // Samsung S90C switches to HDR10 right after onbufferingstart / before onPrepared,
      // so engage .player-hdr-dim + a one-shot blackout curtain on avplaybufferingstart
      // (zero native IPC) or avplayprepared, and preserve prepared dim in JS across
      // waiting/seekTo/buffering avplayReady=false flaps without polling native AVPlay while a seek is in flight.
      const preserveOutgoingHdrDim = Boolean(wasDimmed && PlayerController.playbackTeardownPendingToken);
      const avplayPrepared = Boolean(PlayerController.avplayPreparedHandled || PlayerController.avplayReady || beforeAvPlayStart);
      const avplayTransitionImminent = Boolean(PlayerController.avplayInitialBufferingStarted || avplayPrepared);
      const preservePreparedAvPlayDim = Boolean(
        wasDimmed &&
        PlayerController.isUsingAvPlay?.() &&
        (PlayerController.avplayInitialBufferingStarted || PlayerController.avplayPreparedHandled) &&
        !this.hdrAwaitingStreamStart &&
        !PlayerController.playbackTeardownPendingToken &&
        this.currentPlaybackIsHdr !== false
      );
      const shouldDimOnPreparedHint = Boolean(
        !isHdr &&
        this.currentPlaybackIsHdr === undefined &&
        avplayTransitionImminent &&
        !this.hdrAwaitingStreamStart &&
        !PlayerController.playbackTeardownPendingToken &&
        readStreamMetadataHdrHint(this)
      );
      const effectiveHdrDim = Boolean(isHdr || preserveOutgoingHdrDim || preservePreparedAvPlayDim || shouldDimOnPreparedHint);
      const brightness = playerControlsBrightness(style, effectiveHdrDim);
      const brightnessText = String(brightness);
      const previousBrightness = Number(uiRoot.style?.getPropertyValue?.("--player-controls-brightness") || 1);
      if (uiRoot.style?.getPropertyValue?.("--player-controls-brightness") !== brightnessText) {
        uiRoot.style?.setProperty?.("--player-controls-brightness", brightnessText);
      }
      const isDimmed = brightness < 1;
      uiRoot.classList?.toggle?.("player-hdr-dim", isDimmed);
      this.hdrDimApplied = isDimmed;
      if (this.container?.style) {
        if (isDimmed) {
          if (this.container.style.getPropertyValue?.("--player-controls-brightness") !== brightnessText) {
            this.container.style.setProperty?.("--player-controls-brightness", brightnessText);
          }
        } else if (this.container.style.getPropertyValue?.("--player-controls-brightness")) {
          this.container.style.removeProperty?.("--player-controls-brightness");
        }
      }
      const hdrDimSettingEnabled = playerControlsBrightness(style, true) < 1;
      const shouldBlackoutUnconfirmedAvPlay = Boolean(
        avplayPrepared &&
        !effectiveHdrDim &&
        hdrDimSettingEnabled &&
        !this.hasPresentedPlaybackFrame &&
        !this.isStartupErrorVisible?.() &&
        this.currentPlaybackIsHdr === undefined &&
        !this.hdrAwaitingStreamStart &&
        !PlayerController.playbackTeardownPendingToken &&
        isUnconfirmedHdrCapableAvPlay(PlayerController)
      );
      const blackoutSourceKey = this.hdrPlaybackSourceKey || String(this.activePlaybackUrl || "__active__");
      const canArmOneShotBlackout = Boolean(
        !this.hasPresentedPlaybackFrame && !preserveOutgoingHdrDim && this.hdrTransitionBlackoutUsedForSourceKey !== blackoutSourceKey
      );
      if (isDimmed) {
        this.hdrTransitionBlackoutPendingConfirmation = false;
        if (!wasDimmed || (Number.isFinite(previousBrightness) && brightness < previousBrightness)) {
          if (canArmOneShotBlackout) {
            this.hdrTransitionBlackoutUsedForSourceKey = blackoutSourceKey;
            this.armHdrTransitionBlackout({
              durationMs: HDR_TRANSITION_BLACKOUT_MAX_MS
            });
          }
          PlayerController.markHdrDimPaintPending?.();
        }
      } else if (shouldBlackoutUnconfirmedAvPlay) {
        this.hdrTransitionBlackoutPendingConfirmation = true;
        if (canArmOneShotBlackout && !this.hdrTransitionBlackoutActive) {
          this.hdrTransitionBlackoutUsedForSourceKey = blackoutSourceKey;
          this.armHdrTransitionBlackout({ durationMs: HDR_TRANSITION_BLACKOUT_MAX_MS });
          PlayerController.markHdrDimPaintPending?.();
        }
      } else if (
        this.hdrTransitionBlackoutPendingConfirmation &&
        this.hdrTransitionBlackoutActive &&
        this.currentPlaybackIsHdr === undefined &&
        !this.hasPresentedPlaybackFrame
      ) {
        // Keep the unconfirmed-codec blackout curtain alive until decoder confirms
        // HDR/SDR, first frame presents, or the safety timeout expires.
      } else {
        this.clearHdrTransitionBlackout();
        if (PlayerController.hdrDimPaintPending) {
          PlayerController.flushHdrDimPaintPending?.();
        }
      }
      const signature = `${style.hdrStyleEnabled === true ? 1 : 0}|${String(style.hdrTextColor ?? "")}|${String(style.hdrBrightness ?? "")}|${style.hdrDimPlayerControls === true ? 1 : 0}`;
      if (wasHdr !== isHdr || this.hdrPresentationSignature !== signature || force) {
        if (deferSubtitleRefresh && wasHdr === isHdr && !force) {
          // Avoid blocking Chromium's critical pre-HDR blackout frame with a
          // redundant subtitle style refresh (mount already applied initial styles;
          // the next lifecycle event or rAF updates the signature if needed).
        } else {
          this.hdrPresentationSignature = signature;
          this.applySubtitlePresentationSettings({ refreshTrackRendering: wasHdr !== isHdr });
          if (wasHdr !== isHdr && this.subtitleDialogVisible) {
            this.renderSubtitleDialog?.();
          }
        }
      }
    }
  };
}
