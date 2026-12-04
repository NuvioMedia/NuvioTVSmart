/* eslint-disable no-unused-vars */
import * as internals from "./playerScreenContext.js";
import { playerControlsBrightness } from "../../../core/player/hdrSubtitleStyle.js";
import { isUnconfirmedHdrCapableAvPlay, readPlaybackHdrStatus, readStreamMetadataHdrHint } from "./playerPlaybackBadges.js";

const HDR_RECHECK_MS = 250;
const HDR_RECHECK_WINDOW_MS = 20000;
const HDR_TRANSITION_BLACKOUT_MAX_MS = 25000;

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
      const isManifestVariant =
        Boolean(activeUrl) &&
        Boolean(this.hdrPlaybackSourceUrl) &&
        (activeUrl === this.manifestMasterUrl ||
          (Array.isArray(this.manifestVariants) && this.manifestVariants.some((variant) => variant?.uri === activeUrl)));
      const logicalUrl = isManifestVariant ? this.hdrPlaybackSourceUrl : activeUrl;
      const candidateKey = logicalUrl ? "" : String(this.getCurrentStreamCandidate?.()?.id || Number(this.currentStreamIndex || 0));
      const sourceKey = JSON.stringify([Number(this.playerMountToken || 0), logicalUrl, candidateKey]);
      if (this.hdrPlaybackSourceKey !== sourceKey) {
        this.hdrPlaybackSourceKey = sourceKey;
        this.hdrPlaybackSourceUrl = logicalUrl;
        this.hdrPlaybackKey = "";
        this.hdrPlaybackFirstCheckedAt = 0;
        this.hdrPlaybackCheckedAt = 0;
        this.currentPlaybackIsHdr = undefined;
        this.hdrTransitionBlackoutUsedForSourceKey = "";
      }

      const playbackKey = JSON.stringify([
        String(PlayerController.playbackEngine || ""),
        activeUrl,
        Number(PlayerController.video?.videoWidth || 0),
        Number(PlayerController.video?.videoHeight || 0),
        Number(this.currentStreamIndex || 0),
        String(PlayerController.hlsInstance?.currentLevel ?? ""),
        String(PlayerController.avplayUrl || ""),
        Boolean(PlayerController.avplayReady)
      ]);
      if (this.hdrPlaybackKey !== playbackKey) {
        this.hdrPlaybackKey = playbackKey;
        this.hdrPlaybackCheckedAt = 0;
      }

      if (this.currentPlaybackIsHdr === true && !recheck && this.hdrPlaybackCheckedAt) {
        return true;
      }

      const checkedAt = Number(this.hdrPlaybackCheckedAt || 0);
      if (
        !recheck &&
        this.currentPlaybackIsHdr !== true &&
        checkedAt &&
        (now - Number(this.hdrPlaybackFirstCheckedAt || now) > HDR_RECHECK_WINDOW_MS || now - checkedAt < HDR_RECHECK_MS)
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
      const signature = JSON.stringify([
        style.hdrStyleEnabled === true,
        style.hdrTextColor,
        style.hdrBrightness,
        style.hdrDimPlayerControls === true
      ]);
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
