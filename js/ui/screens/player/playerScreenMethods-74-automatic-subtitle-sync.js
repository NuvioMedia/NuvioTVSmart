/* eslint-disable no-unused-vars */
import * as internals from "./playerScreenContext.js";
import {
  AUTO_SYNC_DEFAULT_TOLERANCE_MS,
  AUTO_SYNC_TOLERANCE_OPTIONS_MS
} from "../../../core/player/subtitleAutoSyncEngine.js";
import { alignSubtitleAutoSyncAsync } from "../../../core/player/subtitleAutoSyncWorkerClient.js";
import { retimeAutoSyncSubtitleText } from "../../../core/player/subtitleAutoSyncRetimer.js";
import { confirmsAutoSyncNoFit, isConfirmedAutoSyncNoFit } from "../../../core/player/autosyncOutcome.js";
import {
  AUTO_SYNC_ANALYSIS_OUTCOME,
  AUTO_SYNC_FINAL_STATUS,
  AUTO_SYNC_UPGRADE_DECISION,
  AutoSyncProgressiveSession,
  coversAutoSyncPosition,
  makeAutoSyncProposal,
  proposalSignature,
  validateAutoSyncLocalAlignment
} from "../../../core/player/subtitleAutoSyncProgressive.js";
import {
  alignSubtitleToAudioSpeech,
  createVideoAudioSpeechSampler,
  isUsableSpeechTimeline
} from "../../../core/player/subtitleAudioSync.js";
import { AudioSyncSettingsStore } from "../../../data/local/audioSyncSettingsStore.js";
import { fixSubtitleRtlSyncCues } from "../../../core/player/subtitleRtlFix.js";

// Android AutoSyncState: where AutoSync stands with the add-on subtitle it last handled.
export const AUTO_SYNC_STATUS = Object.freeze({
  IN_PROGRESS: "in_progress",
  SYNCED: "synced",
  PARTIAL: "partial",
  NOT_NEEDED: "not_needed",
  NO_FIT: "no_fit",
  NO_REFERENCE: "no_reference",
  FAILED: "failed",
  DISABLED: "disabled"
});
const EXCEPTIONAL_TARGET_COVERAGE = 0.99;
const EXCEPTIONAL_REFERENCE_COVERAGE = 0.97;
const SUBTITLE_LONG_PRESS_DELAY_MS = 500;
const AUDIO_SYNC_FALLBACK_POLL_MS = 2000;
const AUDIO_SYNC_FALLBACK_MIN_GROWTH_MS = 4000;
const AUDIO_SYNC_FALLBACK_MAX_WAIT_MS = 15 * 60 * 1000;
const AUTO_SYNC_OVERRIDE = Object.freeze({ DISABLED: "disabled", AUDIO: "audio" });
const AUTO_SYNC_PANEL_ACTIONS = Object.freeze({
  FORCE_AUDIO: "force_audio",
  USE_EMBEDDED: "use_embedded",
  DISABLE: "disable",
  ENABLE: "enable"
});

function autoSyncMatchQuality(match) {
  return Number(match?.activityScore || 0) - Number(match?.averageMatchCost || 0) * 0.05;
}

function isExceptionalAutoSyncMatch(match) {
  return Boolean(
    match?.confident &&
      Number(match.targetCoverage || 0) >= EXCEPTIONAL_TARGET_COVERAGE &&
      Number(match.referenceCoverage || 0) >= EXCEPTIONAL_REFERENCE_COVERAGE
  );
}

function normalizeToleranceMs(value) {
  const tolerance = Math.trunc(Number(value));
  return AUTO_SYNC_TOLERANCE_OPTIONS_MS.includes(tolerance)
    ? tolerance
    : AUTO_SYNC_DEFAULT_TOLERANCE_MS;
}

function toAutoSyncTargetCue(cue) {
  return {
    start: cue?.start,
    end: cue?.end,
    startTimeMs: cue?.startTimeMs,
    endTimeMs: cue?.endTimeMs,
    text: cue?.text
  };
}

const SYNC_ICON =
  "M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z";
const AUTO_SYNC_STATUS_VISUALS = {
  [AUTO_SYNC_STATUS.SYNCED]: {
    icon: "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
    label: "autosync_status_synced",
    fallback: "Synced"
  },
  [AUTO_SYNC_STATUS.PARTIAL]: {
    icon: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm2.07-7.75l-.9.92C13.45 10.9 13 11.5 13 13h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H8c0-2.21 1.79-4 4-4s4 1.79 4 4c0 .88-.36 1.68-.93 2.25z",
    label: "autosync_status_partial",
    fallback: "Partially synced"
  },
  [AUTO_SYNC_STATUS.NOT_NEEDED]: {
    icon: "M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z",
    label: "autosync_status_not_needed",
    fallback: "Not needed"
  },
  [AUTO_SYNC_STATUS.IN_PROGRESS]: { icon: SYNC_ICON, label: "autosync_status_in_progress", fallback: "In progress" },
  [AUTO_SYNC_STATUS.NO_FIT]: {
    icon: "M10 3h4v12h-4zM12 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
    label: "autosync_status_no_fit",
    fallback: "May not match"
  },
  [AUTO_SYNC_STATUS.NO_REFERENCE]: {
    icon: "M19 13H5v-2h14v2z",
    label: "autosync_status_no_reference",
    fallback: "No embedded subtitles"
  },
  [AUTO_SYNC_STATUS.FAILED]: {
    icon: "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
    label: "autosync_status_failed",
    fallback: "Failed"
  },
  [AUTO_SYNC_STATUS.DISABLED]: {
    icon: "M19 13H5v-2h14v2z",
    label: "autosync_status_disabled",
    fallback: "Turned off"
  }
};

function formatSyncOffset(offsetMs) {
  const value = Math.round(Number(offsetMs) || 0);
  if (Math.abs(value) < 1000) return `${value >= 0 ? "+" : ""}${value} ms`;
  return `${value >= 0 ? "+" : ""}${(value / 1000).toFixed(2)} s`;
}

function formatSyncSpeed(scaleAt) {
  const percent = (Number(scaleAt || 1) - 1) * 100;
  if (Math.abs(percent) < 0.05) return null;
  return `${percent >= 0 ? "+" : ""}${percent.toFixed(2)}%`;
}

export function createPlayerScreenMethods74() {
  const {
    PlayerSettingsStore,
    PlayerController,
    Environment,
    localMediaEmbeddedSubtitleRepository,
    convertAssBodyToVtt,
    isAssSubtitle,
    isTx3gSubtitleTrack,
    normalizeSubtitleLanguageKey,
    escapeHtml,
    t
  } = internals;

  return {
    cancelAudioSubtitleSyncFallback() {
      const pending = this.audioSyncFallbackPending;
      if (pending?.timer) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      this.audioSyncFallbackPending = null;
    },
    cancelAutomaticSubtitleSyncRun() {
      this.automaticSubtitleSyncRunToken = Number(this.automaticSubtitleSyncRunToken || 0) + 1;
      if (this.automaticSubtitleSyncTimer) {
        clearTimeout(this.automaticSubtitleSyncTimer);
        this.automaticSubtitleSyncTimer = null;
      }
      this.cancelAudioSubtitleSyncFallback?.();
      this.autoSyncProgressiveSession?.cancel?.();
      this.autoSyncProgressiveSession = null;
    },
    clearSubtitleHoldTimers() {
      if (this.subtitleOptionHoldPending?.timer) {
        clearTimeout(this.subtitleOptionHoldPending.timer);
      }
      this.subtitleOptionHoldPending = null;
      if (this.subtitleControlHoldPending?.timer) {
        clearTimeout(this.subtitleControlHoldPending.timer);
      }
      this.subtitleControlHoldPending = null;
      this.subtitleSyncPanelIgnoreSelect = false;
    },
    resetAutomaticSubtitleSyncState({ resetStartupKey = false } = {}) {
      this.automaticSubtitleSyncRunToken = Number(this.automaticSubtitleSyncRunToken || 0) + 1;
      if (this.automaticSubtitleSyncTimer) {
        clearTimeout(this.automaticSubtitleSyncTimer);
        this.automaticSubtitleSyncTimer = null;
      }
      this.clearSubtitleHoldTimers?.();
      this.cancelAudioSubtitleSyncFallback?.();
      this.autoSyncProgressiveSession?.cancel?.();
      this.autoSyncProgressiveSession = null;
      this.autoSyncStatus = null;
      this.autoSyncDetails = null;
      this.currentAddonSubtitleSource = null;
      this.closeSubtitleSyncPanel?.();
      if (resetStartupKey) {
        this.automaticSubtitleSyncResolved = null;
        this.automaticSubtitleSyncStartupKey = "";
      }
    },
    setAddonSubtitleAutoSyncSource({ subtitle, subtitleId, cues = null, rawBody = "", isAss = false } = {}) {
      const subtitleUrl = String(subtitle?.url || "").trim();
      if (!subtitleUrl) {
        this.currentAddonSubtitleSource = null;
        return;
      }
      this.currentAddonSubtitleSource = {
        subtitleId: String(subtitleId || subtitle?.id || subtitleUrl),
        subtitleUrl,
        subtitle: subtitle ? { ...subtitle } : null,
        cues: Array.isArray(cues)
          ? (typeof fixSubtitleRtlSyncCues === "function" ? fixSubtitleRtlSyncCues(cues) : cues).slice()
          : [],
        rawBody: String(rawBody || ""),
        isAss: Boolean(isAss)
      };
    },
    /** Android AutoSyncedChip: only on the selected subtitle, and only when its timing was corrected. */
    isSubtitleOptionAutoSynced(option) {
      const status = this.autoSyncStatus;
      if (
        !option?.selected ||
        status?.state !== AUTO_SYNC_STATUS.SYNCED
      ) {
        return false;
      }
      const track = option?.entry?.track || {};
      const candidateUrl = String(track.url || option?.entry?.id || "").trim();
      return Boolean(candidateUrl) && candidateUrl === status.url;
    },
    /** Android AutoSyncStatusIndicator: the status of the add-on subtitle shown now, if any. */
    getSelectedSubtitleAutoSyncState() {
      const status = this.autoSyncStatus;
      const selectedUrl = String(this.currentAddonSubtitleSource?.subtitleUrl || "").trim();
      return status && selectedUrl && status.url === selectedUrl ? status.state : null;
    },
    setAutoSyncStatus(subtitleUrl, state, { via = null, details = undefined, partial = false } = {}) {
      const url = String(subtitleUrl || "").trim();
      const previous = this.autoSyncStatus?.url === url ? this.autoSyncStatus : null;
      const status = {
        url,
        state,
        via: via ?? previous?.via ?? null,
        details: details !== undefined ? details : previous?.details ?? null,
        partial: partial || state === AUTO_SYNC_STATUS.PARTIAL
      };
      if (
        status.via === "embedded" &&
        [
          AUTO_SYNC_STATUS.SYNCED,
          AUTO_SYNC_STATUS.PARTIAL,
          AUTO_SYNC_STATUS.NOT_NEEDED
        ].includes(status.state)
      ) {
        if (!this.autoSyncEmbeddedSyncedUrls) this.autoSyncEmbeddedSyncedUrls = new Set();
        this.autoSyncEmbeddedSyncedUrls.add(status.url);
      }
      this.autoSyncStatus = status;
      this.invalidateTrackDialogCaches?.();
      this.renderSubtitleDialog?.();
      this.renderSubtitleSyncPanel?.();
      return status;
    },
    /** Android AutoSyncStatusIndicator, at the bottom start of the subtitle panel. */
    renderSubtitleAutoSyncStatus() {
      const node = this.uiRefs?.subtitleAutoSyncStatus;
      if (!node) {
        return;
      }
      const state = this.subtitleDialogVisible ? this.getSelectedSubtitleAutoSyncState() : null;
      const visual = state ? AUTO_SYNC_STATUS_VISUALS[state] : null;
      const markup = visual
        ? `<span class="player-subtitle-autosync-status-badge"><svg${state === AUTO_SYNC_STATUS.IN_PROGRESS ? ' class="is-spinning"' : ""} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="${visual.icon}"/></svg></span><span class="player-subtitle-autosync-status-copy"><span class="player-subtitle-autosync-status-title">${escapeHtml(t("autosync_status_title", {}, "Auto Sync Status"))}</span><span class="player-subtitle-autosync-status-label">${escapeHtml(t(visual.label, {}, visual.fallback))}</span></span>`
        : "";
      if (this.renderedSubtitleAutoSyncStatusMarkup !== markup) {
        node.innerHTML = markup;
        this.renderedSubtitleAutoSyncStatusMarkup = markup;
      }
      node.className = `player-subtitle-autosync-status${visual ? ` is-${state.replace(/_/g, "-")}` : " hidden"}`;
    },
    endAutoSyncStatusRun(run) {
      if (run && this.autoSyncStatus === run && run.state === AUTO_SYNC_STATUS.IN_PROGRESS) {
        this.autoSyncStatus = null;
        this.invalidateTrackDialogCaches?.();
        this.renderSubtitleDialog?.();
      }
    },
    getAutomaticSubtitleSyncSettings() {
      const style = PlayerSettingsStore.get().subtitleStyle || {};
      return {
        enabled: style.autoSyncEnabled === true,
        toleranceMs: normalizeToleranceMs(style.autoSyncToleranceMs),
        audioFallbackEnabled: AudioSyncSettingsStore.get().fallbackEnabled === true,
        audioSamplingMode: AudioSyncSettingsStore.get().samplingMode
      };
    },
    getSubtitleAutoSyncReferenceRequests(subtitle) {
      const allTracks = Array.isArray(this.embeddedSubtitleTracks) ? this.embeddedSubtitleTracks : [];
      const textTracks = allTracks.filter((track) => track && !track.bitmapSubtitle);
      const bitmapTracks = allTracks.filter((track) => track && track.bitmapSubtitle);
      if (!allTracks.length) {
        return [{ trackNumber: 0, trackOrdinal: -1 }];
      }
      const targetLanguage = normalizeSubtitleLanguageKey(
        subtitle?.lang || subtitle?.language || subtitle?.languageCode || ""
      );
      const matchesLanguage = (track) => {
        const trackLanguage = normalizeSubtitleLanguageKey(track?.language || "");
        if (!targetLanguage || !trackLanguage) {
          return false;
        }
        return (
          trackLanguage === targetLanguage ||
          trackLanguage.split("-")[0] === targetLanguage.split("-")[0]
        );
      };
      const ordered = [
        ...textTracks.filter((track) => matchesLanguage(track) && !track.forced),
        ...bitmapTracks.filter((track) => matchesLanguage(track) && !track.forced),
        ...textTracks.filter((track) => matchesLanguage(track) && track.forced),
        ...bitmapTracks.filter((track) => matchesLanguage(track) && track.forced),
        ...textTracks.filter((track) => !matchesLanguage(track) && !track.forced),
        ...bitmapTracks.filter((track) => !matchesLanguage(track) && !track.forced),
        ...textTracks.filter((track) => !matchesLanguage(track) && track.forced),
        ...bitmapTracks.filter((track) => !matchesLanguage(track) && track.forced)
      ];
      const uniqueTracks = ordered.filter((track, index) => ordered.indexOf(track) === index);
      return uniqueTracks.slice(0, 8).map((track) => {
        const sourceTrackNumber = Number(track.sourceTrackId);
        const trackNumber =
          Number.isFinite(sourceTrackNumber) && sourceTrackNumber > 0 ? sourceTrackNumber : 0;
        if (Environment.isTizen() && !isTx3gSubtitleTrack(track)) {
          const trackOrdinal = Number(track.sourceTrackOrdinal);
          const validOrdinal = Number.isFinite(trackOrdinal) && trackOrdinal >= 0;
          if (track.bitmapSubtitle) {
            // Tizen's embedded-text timeline accepts a Matroska track number;
            // ordinal 0 keeps it on that route instead of the TX3G extractor.
            return { trackNumber, trackOrdinal: validOrdinal ? trackOrdinal : 0 };
          }
          return {
            trackNumber: 0,
            trackOrdinal: validOrdinal ? trackOrdinal : -1
          };
        }
        return {
          trackNumber,
          trackOrdinal: -1
        };
      });
    },
    getSelectedAddonSubtitleForAutoSync() {
      const source = this.currentAddonSubtitleSource;
      if (!source?.subtitleUrl) return null;
      if (source.subtitle?.url) return source.subtitle;
      const list = Array.isArray(this.subtitles) ? this.subtitles : [];
      const found = list.find((entry) => String(entry?.url || "") === source.subtitleUrl);
      return found || { url: source.subtitleUrl, id: source.subtitleId, lang: source.subtitle?.lang || source.lang || "" };
    },
    syncDetailsFromTimeline(url, timeline, { via = "embedded", applied = true } = {}) {
      const cues = Array.isArray(timeline?.cues) ? timeline.cues : [];
      const baseScale = Number(timeline?.scale ?? 1) || 1;
      const baseShiftMs = Number(timeline?.interceptMs || 0) || 0;
      const rawSegments = Array.isArray(timeline?.segments)
        ? timeline.segments
        : Array.isArray(timeline?.edits)
          ? timeline.edits
          : [];
      const segments = [];
      if (rawSegments.length) {
        rawSegments.forEach((segment) => {
          if (Number.isFinite(Number(segment?.fromMediaMs)) && Number.isFinite(Number(segment?.scale))) {
            segments.push({
              fromMediaMs: Math.max(0, Math.round(Number(segment.fromMediaMs))),
              scale: Number(segment.scale) || baseScale,
              shiftMs: Number(segment.shiftMs ?? baseShiftMs) || 0
            });
            return;
          }
          if (Number.isFinite(Number(segment?.startMs))) {
            const editShift = Number(segment.shiftMs ?? 0) || 0;
            const totalShift = baseShiftMs + editShift;
            segments.push({
              fromMediaMs: Math.max(
                0,
                Math.round(Number(segment.startMs) * baseScale + totalShift)
              ),
              scale: baseScale,
              shiftMs: totalShift
            });
            return;
          }
          const startIndex = Math.max(
            0,
            Number(
              segment?.startIndex ??
                segment?.startTimeMs ??
                0
            ) || 0
          );
          const localShift = Number(segment?.shiftMs ?? segment?.offsetMs ?? 0) || 0;
          const totalShift = baseShiftMs + localShift;
          const cue = cues[startIndex] || {};
          const subtitleMs = Number(
            cue.originalStartTimeMs ?? cue.startTimeMs ?? 0
          );
          segments.push({
            fromMediaMs: Math.max(0, Math.round(subtitleMs * baseScale + totalShift)),
            scale: baseScale,
            shiftMs: totalShift
          });
        });
      }
      if (!segments.length || Number(segments[0].fromMediaMs || 0) > 0) {
        segments.unshift({ fromMediaMs: 0, scale: baseScale, shiftMs: baseShiftMs });
      }
      segments.sort((left, right) => left.fromMediaMs - right.fromMediaMs);
      const coverage = Number.isFinite(Number(timeline?.targetCoverage))
        ? Math.round(Number(timeline.targetCoverage) * 100)
        : Number.isFinite(Number(timeline?.coverage))
          ? Number(timeline.coverage)
          : null;
      return {
        url,
        via,
        applied: Boolean(applied),
        segments,
        coveragePercent:
          coverage == null ? null : Math.min(100, Math.max(0, Math.round(coverage))),
        cueCount: cues.length,
        offsetMsAt(positionMs = 0) {
          const list = segments;
          let segment = list[0];
          for (const candidate of list) {
            if (Number(candidate.fromMediaMs || 0) <= positionMs) segment = candidate;
          }
          const scale = Number(segment.scale || 1) || 1;
          const subtitleMs = (positionMs - Number(segment.shiftMs || 0)) / scale;
          return Math.round(positionMs - subtitleMs);
        },
        scaleAt(positionMs = 0) {
          let segment = segments[0];
          for (const candidate of segments) {
            if (Number(candidate.fromMediaMs || 0) <= positionMs) segment = candidate;
          }
          return Number(segment.scale || 1) || 1;
        }
      };
    },
    async applyAutomaticSubtitleSyncTimeline({
      subtitle,
      source,
      timeline,
      via = "embedded",
      partial = false
    } = {}) {
      if (!timeline?.confident || !source) {
        return false;
      }
      const isCurrentTarget = () =>
        String(this.selectedAddonSubtitleId || "") === source.subtitleId &&
        String(this.currentAddonSubtitleSource?.subtitleUrl || "") === source.subtitleUrl;

      if (source.isAss) {
        const retimedBody = retimeAutoSyncSubtitleText(source.rawBody, timeline);
        if (!retimedBody) {
          return false;
        }
        this.subtitleDelayMs = 0;
        this.persistSubtitleDelayPreference?.();
        const result = await this.applyAssSubtitleBody({
          body: retimedBody,
          selectionToken: this.subtitleSelectionToken
        });
        if (!result?.applied || !isCurrentTarget()) {
          return false;
        }
        this.applySubtitlePresentationSettings({ refreshTrackRendering: true });
        this.autoSyncDetails = this.syncDetailsFromTimeline(subtitle.url, timeline, { via, applied: true });
        if (via === "embedded") this.autoSyncEmbeddedSyncedUrls?.add?.(String(subtitle.url || ""));
        return true;
      }

      const cues = Array.isArray(this.htmlSubtitleCues) ? this.htmlSubtitleCues : [];
      if (String(this.htmlSubtitleSelectedId || "") !== source.subtitleId || !cues.length) {
        return false;
      }
      if (cues.length !== timeline.cues.length) {
        // Re-select the cue list when the player has not rendered exactly the downloaded cues yet.
        if (!Array.isArray(source.cues) || source.cues.length !== timeline.cues.length) return false;
      }
      const baseCues = cues.length === timeline.cues.length ? cues : source.cues;
      const retimedCues = baseCues.map((cue, index) => {
        const retimed = timeline.cues[index];
        if (!retimed) return { ...cue };
        return {
          ...cue,
          start: retimed.startTimeMs / 1000,
          end: retimed.endTimeMs / 1000
        };
      });
      for (let index = 0; index < retimedCues.length - 1; index += 1) {
        const current = retimedCues[index];
        const next = retimedCues[index + 1];
        const original = baseCues[index];
        const originalNext = baseCues[index + 1];
        if (
          Number(original?.end) <= Number(originalNext?.start) &&
          current.end > next.start &&
          next.start > current.start
        ) {
          current.end = next.start;
        }
      }
      this.subtitleDelayMs = 0;
      this.persistSubtitleDelayPreference?.();
      this.htmlSubtitleCues = retimedCues;
      this.htmlSubtitleActiveCueKey = "";
      this.renderHtmlSubtitleOverlayAtCurrentTime();
      this.scheduleHtmlSubtitleOverlayRender();
      this.applySubtitlePresentationSettings({ refreshTrackRendering: true });
      this.autoSyncDetails = this.syncDetailsFromTimeline(subtitle.url, timeline, { via, applied: true });
      if (via === "embedded") this.autoSyncEmbeddedSyncedUrls?.add?.(String(subtitle.url || ""));
      if (partial) {
        this.autoSyncDetails.partial = true;
      }
      return true;
    },
    async restoreAutoSyncOriginalTiming(source = this.currentAddonSubtitleSource) {
      if (!source) return false;
      if (source.isAss) {
        if (!source.rawBody) return false;
        const result = await this.applyAssSubtitleBody({
          body: source.rawBody,
          selectionToken: this.subtitleSelectionToken
        });
        if (result?.applied) {
          this.applySubtitlePresentationSettings({ refreshTrackRendering: true });
          return true;
        }
        return false;
      }
      if (!Array.isArray(source.cues) || !source.cues.length) return false;
      if (String(this.htmlSubtitleSelectedId || "") !== source.subtitleId) return false;
      this.htmlSubtitleCues = source.cues.map((cue) => ({ ...cue }));
      this.htmlSubtitleActiveCueKey = "";
      this.renderHtmlSubtitleOverlayAtCurrentTime();
      this.scheduleHtmlSubtitleOverlayRender();
      this.applySubtitlePresentationSettings({ refreshTrackRendering: true });
      return true;
    },
    getAutoSyncAlternativeSubtitles(subtitle) {
      const languageKey = normalizeSubtitleLanguageKey(
        subtitle.lang || subtitle.language || subtitle.languageCode || ""
      );
      const seen = new Set([String(subtitle.url || "")]);
      return (Array.isArray(this.subtitles) ? this.subtitles : []).filter((entry) => {
        const url = String(entry?.url || "");
        if (!url || seen.has(url)) return false;
        seen.add(url);
        return (
          normalizeSubtitleLanguageKey(entry.lang || entry.language || entry.languageCode || "") ===
          languageKey
        );
      });
    },
    async loadAutoSyncCandidateCues(candidate) {
      try {
        const raw = await this.fetchSubtitleRawBody(candidate.url, {
          languageHint: candidate.lang || candidate.language || candidate.languageCode || "",
          season: this.params?.season == null ? null : Number(this.params.season),
          episode: this.params?.episode == null ? null : Number(this.params.episode)
        });
        const body = String(raw?.body || "");
        const isAss = isAssSubtitle(body, { sourceUrl: candidate.url, contentType: raw?.contentType });
        return {
          cues: this.parseSubtitleCues(isAss ? convertAssBodyToVtt(body) : body),
          rawBody: body,
          isAss
        };
      } catch (_) {
        return { cues: [], rawBody: "", isAss: false };
      }
    },
    switchToAutoSyncAlternative(candidate) {
      const option = this.collectSubtitleOptionItems?.().find(
        (entry) => entry?.entry?.track?.url === candidate.url
      );
      if (!option) {
        return false;
      }
      this.selectSubtitleOption(option, { focusOptions: false });
      return true;
    },
    ensureAudioSpeechSampler() {
      const settings = this.getAutomaticSubtitleSyncSettings();
      if (!settings.audioFallbackEnabled) return null;
      if (!this.audioSyncSpeechSampler) {
        this.audioSyncSpeechSampler = createVideoAudioSpeechSampler(
          () => PlayerController?.video || null,
          {
            fftSize: settings.audioSamplingMode === "OFF" ? 512 : 1024,
            sampleIntervalMs: settings.audioSamplingMode === "HIGH" ? 80 : 140
          }
        );
      }
      if (!this.audioSyncSpeechSampler.isAvailable?.()) return this.audioSyncSpeechSampler;
      if (!this.audioSyncAudioSamplerStarted) {
        this.audioSyncAudioSamplerStarted = true;
        this.audioSyncSpeechSampler.start?.();
      }
      return this.audioSyncSpeechSampler;
    },
    isAudioSyncAvailable() {
      const settings = this.getAutomaticSubtitleSyncSettings();
      if (!settings.audioFallbackEnabled) return false;
      const sampler = this.ensureAudioSpeechSampler();
      return Boolean(sampler?.isAvailable?.());
    },
    async tryAudioSubtitleSync(subtitle, source, cues, { isStillRelevant = () => true, terminalReason = "auto" } = {}) {
      const settings = this.getAutomaticSubtitleSyncSettings();
      if (!settings.audioFallbackEnabled) return false;
      const sampler = this.ensureAudioSpeechSampler();
      if (!sampler?.isAvailable?.()) return false;
      const speechTimeline = sampler.timeline?.();
      if (!isUsableSpeechTimeline(speechTimeline)) {
        // Without live speech samples there is no audible reference to align against.
        return false;
      }
      const timeline = alignSubtitleToAudioSpeech(cues, speechTimeline);
      if (!timeline?.confident || !isStillRelevant()) return false;
      if (settings.toleranceMs > 0 && Number(timeline.maxShiftMs || 0) <= settings.toleranceMs) {
        this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.NOT_NEEDED, {
          via: "audio",
          details: this.syncDetailsFromTimeline(subtitle.url, timeline, { via: "audio", applied: false })
        });
        return true;
      }
      const applied = await this.applyAutomaticSubtitleSyncTimeline({
        subtitle,
        source,
        timeline,
        via: "audio",
        partial: false
      });
      if (!applied) return false;
      if (isStillRelevant()) {
        this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.SYNCED, {
          via: "audio",
          details: this.autoSyncDetails
        });
      }
      return true;
    },
    async scheduleAudioSubtitleSyncFallback(subtitle, source, cues, { isStillRelevant = () => true } = {}) {
      const settings = this.getAutomaticSubtitleSyncSettings();
      if (!settings.enabled || !settings.audioFallbackEnabled) return false;
      const sampler = this.ensureAudioSpeechSampler?.();
      if (!sampler?.isAvailable?.()) return false;
      this.cancelAudioSubtitleSyncFallback?.();
      const pending = {
        subtitle,
        source,
        cues: Array.isArray(cues) ? cues.map((cue) => ({ ...cue })) : [],
        isStillRelevant,
        startedAt: Date.now(),
        lastCheckedDurationMs: null,
        timer: null
      };
      this.audioSyncFallbackPending = pending;
      const current = () => this.audioSyncFallbackPending === pending;
      const appliedNow = await this.tryAudioSubtitleSync(pending.subtitle, pending.source, pending.cues, {
        isStillRelevant: () => current() && isStillRelevant()
      });
      if (!current()) return appliedNow;
      if (appliedNow) {
        this.audioSyncFallbackPending = null;
        return true;
      }
      if (!isStillRelevant()) {
        this.cancelAudioSubtitleSyncFallback?.();
        return false;
      }
      this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.IN_PROGRESS, { via: "audio" });
      const tick = async () => {
        if (!current()) return;
        if (!isStillRelevant() || !this.getAutomaticSubtitleSyncSettings().audioFallbackEnabled) {
          if (current()) this.cancelAudioSubtitleSyncFallback?.();
          return;
        }
        const video = PlayerController?.video || null;
        if (video?.ended && !video?.loop) {
          if (current()) this.cancelAudioSubtitleSyncFallback?.();
          if (isStillRelevant()) {
            this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.FAILED, {
              via: "audio",
              details: null
            });
          }
          return;
        }
        const speechTimeline = sampler.timeline?.() || {};
        const durationMs = Number(speechTimeline.durationMs || 0);
        if (
          pending.lastCheckedDurationMs != null &&
          durationMs <
            pending.lastCheckedDurationMs + AUDIO_SYNC_FALLBACK_MIN_GROWTH_MS
        ) {
          pending.timer = setTimeout(() => {
            pending.timer = null;
            void tick().catch(() => {});
          }, AUDIO_SYNC_FALLBACK_POLL_MS);
          return;
        }
        pending.lastCheckedDurationMs = durationMs;
        const applied = await this.tryAudioSubtitleSync(pending.subtitle, pending.source, pending.cues, {
          isStillRelevant: () => current() && isStillRelevant()
        });
        if (!current()) return;
        if (applied) {
          this.audioSyncFallbackPending = null;
          return;
        }
        if (Date.now() - pending.startedAt >= AUDIO_SYNC_FALLBACK_MAX_WAIT_MS) {
          this.cancelAudioSubtitleSyncFallback?.();
          if (isStillRelevant()) {
            this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.FAILED, {
              via: "audio",
              details: null
            });
          }
          return;
        }
        pending.timer = setTimeout(() => {
          pending.timer = null;
          void tick().catch(() => {});
        }, AUDIO_SYNC_FALLBACK_POLL_MS);
      };
      pending.timer = setTimeout(() => {
        pending.timer = null;
        void tick().catch(() => {});
      }, AUDIO_SYNC_FALLBACK_POLL_MS);
      return true;
    },
    openSubtitleSyncPanel() {
      const settings = this.getAutomaticSubtitleSyncSettings();
      if (!settings.enabled) return false;
      const subtitle = this.getSelectedAddonSubtitleForAutoSync?.();
      if (!subtitle?.url) return false;
      this.subtitleSyncPanelVisible = true;
      this.subtitleSyncPanelFocusIndex = 0;
      this.autoSyncPanelSubtitleUrl = String(subtitle.url);
      this.renderSubtitleSyncPanel();
      return true;
    },
    closeSubtitleSyncPanel() {
      if (!this.subtitleSyncPanelVisible) return false;
      this.subtitleSyncPanelVisible = false;
      this.subtitleSyncPanelFocusIndex = 0;
      this.subtitleSyncPanelIgnoreSelect = false;
      this.renderSubtitleSyncPanel();
      this.renderSubtitleDialog?.();
      return true;
    },
    getSubtitleSyncPanelActions() {
      const url = String(this.autoSyncPanelSubtitleUrl || this.currentAddonSubtitleSource?.subtitleUrl || "");
      const override = this.autoSyncOverrides?.get?.(url) || null;
      const status = this.autoSyncStatus?.url === url ? this.autoSyncStatus : null;
      if (override === AUTO_SYNC_OVERRIDE.DISABLED) {
        return [AUTO_SYNC_PANEL_ACTIONS.ENABLE];
      }
      const actions = [];
      const embeddedResult =
        status?.via === "embedded" &&
        [
          AUTO_SYNC_STATUS.SYNCED,
          AUTO_SYNC_STATUS.PARTIAL,
          AUTO_SYNC_STATUS.NOT_NEEDED
        ].includes(status.state);
      if (
        override !== AUTO_SYNC_OVERRIDE.AUDIO &&
        this.isAudioSyncAvailable() &&
        embeddedResult
      ) {
        actions.push(AUTO_SYNC_PANEL_ACTIONS.FORCE_AUDIO);
      }
      if (
        override === AUTO_SYNC_OVERRIDE.AUDIO &&
        this.autoSyncEmbeddedSyncedUrls?.has?.(url)
      ) {
        actions.push(AUTO_SYNC_PANEL_ACTIONS.USE_EMBEDDED);
      }
      actions.push(AUTO_SYNC_PANEL_ACTIONS.DISABLE);
      return actions;
    },
    subtitleSyncActionCopy(action) {
      switch (action) {
        case AUTO_SYNC_PANEL_ACTIONS.FORCE_AUDIO:
          return [
            t("subtitle_sync_force_audio", {}, "Sync to audio"),
            t("subtitle_sync_force_audio_desc", {}, "Ignore the embedded subtitles and match this subtitle to the dialogue")
          ];
        case AUTO_SYNC_PANEL_ACTIONS.USE_EMBEDDED:
          return [
            t("subtitle_sync_use_embedded", {}, "Sync to embedded subtitles"),
            t("subtitle_sync_use_embedded_desc", {}, "Go back to the timing matched with the subtitles in the video")
          ];
        case AUTO_SYNC_PANEL_ACTIONS.ENABLE:
          return [
            t("subtitle_sync_enable", {}, "Turn on auto sync"),
            t("subtitle_sync_enable_desc", {}, "Sync this subtitle again")
          ];
        case AUTO_SYNC_PANEL_ACTIONS.DISABLE:
        default:
          return [
            t("subtitle_sync_disable", {}, "Turn off auto sync"),
            t("subtitle_sync_disable_desc", {}, "Show this subtitle with its original timing")
          ];
      }
    },
    renderSubtitleSyncPanel() {
      const node = this.uiRefs?.subtitleSyncPanel;
      if (!node) return;
      const visible = Boolean(this.subtitleSyncPanelVisible);
      node.classList.toggle("hidden", !visible);
      if (!visible) {
        node.innerHTML = "";
        this.renderedSubtitleSyncPanelMarkup = "";
        return;
      }
      const url = String(this.autoSyncPanelSubtitleUrl || this.currentAddonSubtitleSource?.subtitleUrl || "");
      const status = this.autoSyncStatus?.url === url ? this.autoSyncStatus : null;
      const override = this.autoSyncOverrides?.get?.(url) || null;
      const disabledOverride = override === AUTO_SYNC_OVERRIDE.DISABLED;
      const details =
        !disabledOverride && this.autoSyncDetails?.url === url ? this.autoSyncDetails : null;
      const statusVia = disabledOverride ? null : status?.via || null;
      const actions = this.getSubtitleSyncPanelActions();
      this.subtitleSyncPanelFocusIndex = Math.max(
        0,
        Math.min(
          actions.length,
          Number.isFinite(Number(this.subtitleSyncPanelFocusIndex))
            ? Number(this.subtitleSyncPanelFocusIndex)
            : 0
        )
      );
      const visual = status ? AUTO_SYNC_STATUS_VISUALS[status.state] : null;
      const rows = [];
      if (statusVia) {
        rows.push([
          t("subtitle_sync_stat_source", {}, "Synced to"),
          t(
            statusVia === "audio" ? "subtitle_sync_source_audio" : "subtitle_sync_source_embedded",
            {},
            statusVia === "audio" ? "Audio" : "Embedded subtitles"
          )
        ]);
      }
      if (details) {
        const positionMs = Number(this.getPlaybackCurrentSeconds?.() || 0) * 1000;
        const offsetMs = details.offsetMsAt(positionMs);
        rows.push([
          t(
            details.applied ? "subtitle_sync_stat_offset" : "subtitle_sync_stat_offset_kept",
            {},
            details.applied ? "Current shift" : "Measured shift (not applied)"
          ),
          formatSyncOffset(offsetMs)
        ]);
        const speed = formatSyncSpeed(details.scaleAt?.(positionMs));
        if (speed) rows.push([t("subtitle_sync_stat_speed", {}, "Speed correction"), speed]);
        if (Array.isArray(details.segments) && details.segments.length > 1) {
          rows.push([t("subtitle_sync_stat_segments", {}, "Parts with different shifts"), String(details.segments.length)]);
        }
        if (details.coveragePercent != null) {
          rows.push([
            t("subtitle_sync_stat_coverage", {}, "Matched lines"),
            `${Math.round(Number(details.coveragePercent) || 0)}%`
          ]);
        }
      }
      const manualDelay = Number(this.subtitleDelayMs || 0);
      if (manualDelay !== 0) {
        rows.push([t("subtitle_sync_stat_user_delay", {}, "Your delay"), formatSyncOffset(manualDelay)]);
      }
      const statusMarkup = visual
        ? `<div class="player-subtitle-sync-status-row"><span class="player-subtitle-autosync-status-badge"><svg${status?.state === AUTO_SYNC_STATUS.IN_PROGRESS ? ' class="is-spinning"' : ""} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="${visual.icon}"/></svg></span><span class="player-subtitle-autosync-status-copy"><span class="player-subtitle-autosync-status-title">${escapeHtml(t("autosync_status_title", {}, "Auto Sync Status"))}</span><span class="player-subtitle-autosync-status-label">${escapeHtml(t(visual.label, {}, visual.fallback))}</span></span></div>`
        : "";
      const statsMarkup = rows.length
        ? `<div class="player-subtitle-sync-stats">${rows
            .map(
              ([label, value]) =>
                `<div class="player-subtitle-sync-stat-row"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`
            )
            .join("")}</div>`
        : "";
      const actionsMarkup = actions
        .map((action, index) => {
          const [title, description] = this.subtitleSyncActionCopy(action);
          return `<button type="button" class="player-subtitle-sync-action focusable${index === this.subtitleSyncPanelFocusIndex ? " focused" : ""}" data-sync-panel-index="${index}" data-sync-action="${escapeHtml(action)}"><span class="player-subtitle-sync-action-title">${escapeHtml(title)}</span><span class="player-subtitle-sync-action-desc">${escapeHtml(description)}</span></button>`;
        })
        .join("");
      const closeFocused = actions.length === this.subtitleSyncPanelFocusIndex;
      const markup = `
        <div class="player-subtitle-sync-panel-head">
          <div class="player-subtitle-sync-panel-title">${escapeHtml(t("subtitle_sync_panel_title", {}, "Subtitle sync"))}</div>
          <button type="button" class="player-subtitle-sync-close focusable${closeFocused ? " focused" : ""}" data-sync-panel-index="${actions.length}" data-sync-action="close">${escapeHtml(t("episodes_panel_close", {}, "Close"))}</button>
        </div>
        ${statusMarkup}
        ${statsMarkup}
        <div class="player-subtitle-sync-actions">${actionsMarkup}</div>
      `;
      if (this.renderedSubtitleSyncPanelMarkup !== markup) {
        node.innerHTML = markup;
        this.renderedSubtitleSyncPanelMarkup = markup;
      }
      node.setAttribute("data-focus-index", String(this.subtitleSyncPanelFocusIndex));
    },
    async applySubtitleSyncAction(action) {
      const subtitle = this.getSelectedAddonSubtitleForAutoSync?.();
      const source = this.currentAddonSubtitleSource;
      const url = String(
        this.autoSyncPanelSubtitleUrl || source?.subtitleUrl || subtitle?.url || ""
      );
      if (!url) return;
      this.closeSubtitleSyncPanel();
      if (!this.autoSyncOverrides) this.autoSyncOverrides = new Map();
      if (action === AUTO_SYNC_PANEL_ACTIONS.DISABLE) {
        this.autoSyncOverrides.set(url, AUTO_SYNC_OVERRIDE.DISABLED);
      } else if (action === AUTO_SYNC_PANEL_ACTIONS.FORCE_AUDIO) {
        this.autoSyncOverrides.set(url, AUTO_SYNC_OVERRIDE.AUDIO);
      } else {
        this.autoSyncOverrides.delete(url);
      }
      this.cancelAudioSubtitleSyncFallback?.();
      if (this.automaticSubtitleSyncTimer) {
        clearTimeout(this.automaticSubtitleSyncTimer);
        this.automaticSubtitleSyncTimer = null;
      }
      this.automaticSubtitleSyncRunToken = Number(this.automaticSubtitleSyncRunToken || 0) + 1;
      this.autoSyncProgressiveSession?.cancel?.();
      this.autoSyncProgressiveSession = null;
      if (action === AUTO_SYNC_PANEL_ACTIONS.DISABLE) {
        await this.restoreAutoSyncOriginalTiming(source);
        this.autoSyncDetails = null;
        this.setAutoSyncStatus(url, AUTO_SYNC_STATUS.DISABLED, { via: null, details: null });
        return;
      }
      await this.restoreAutoSyncOriginalTiming(source);
      this.autoSyncDetails = null;
      this.autoSyncStatus = null;
      if (subtitle && source) {
        const forceAudio = action === AUTO_SYNC_PANEL_ACTIONS.FORCE_AUDIO;
        this.maybeRunAutomaticSubtitleSync(subtitle, {
          source,
          scope: "selected",
          forceAudio
        });
      } else {
        this.renderSubtitleDialog?.();
        this.renderSubtitleSyncPanel?.();
      }
    },
    handleSubtitleSyncPanelKey(event) {
      if (!this.subtitleSyncPanelVisible) return false;
      const keyCode = Number(event?.keyCode || 0);
      const actions = this.getSubtitleSyncPanelActions();
      const count = actions.length + 1;
      if (keyCode === 38) {
        this.subtitleSyncPanelFocusIndex =
          (Math.max(0, Number(this.subtitleSyncPanelFocusIndex || 0)) - 1 + count) % count;
        this.renderSubtitleSyncPanel();
        return true;
      }
      if (keyCode === 40) {
        this.subtitleSyncPanelFocusIndex =
          (Math.max(0, Number(this.subtitleSyncPanelFocusIndex || 0)) + 1) % count;
        this.renderSubtitleSyncPanel();
        return true;
      }
      if (keyCode === 37 || keyCode === 39) {
        return true;
      }
      if (keyCode === 10009 || keyCode === 461 || keyCode === 27 || keyCode === 8) {
        this.closeSubtitleSyncPanel();
        return true;
      }
      if (keyCode === 13 || keyCode === 23 || keyCode === 32) {
        event?.preventDefault?.();
        const index = Math.max(0, Math.min(count - 1, Number(this.subtitleSyncPanelFocusIndex || 0)));
        if (index >= actions.length) {
          this.closeSubtitleSyncPanel();
        } else {
          void this.applySubtitleSyncAction(actions[index]);
        }
        return true;
      }
      return true;
    },
    triggerSubtitleOptionLongPress() {
      const pending = this.subtitleOptionHoldPending;
      if (!pending || !this.subtitleDialogVisible) return;
      pending.longPressed = true;
      if (pending.timer) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      const optionStillSelected = (this.collectSubtitleOptionItems?.() || []).some(
        (option) =>
          option?.selected &&
          option.id === pending.option?.id &&
          String(option?.entry?.track?.url || "") ===
            String(pending.option?.entry?.track?.url || "")
      );
      if (!optionStillSelected) return;
      this.subtitleSyncPanelIgnoreSelect = true;
      this.openSubtitleSyncPanel();
      this.renderSubtitleDialog?.();
    },
    triggerSubtitleControlLongPress() {
      const pending = this.subtitleControlHoldPending;
      if (!pending) return;
      pending.longPressed = true;
      if (pending.timer) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      this.toggleSubtitlesFromControls();
    },
    toggleSubtitlesFromControls() {
      const options = this.collectSubtitleOptionItems?.() || [];
      const selected = options.find((option) => option?.selected) || null;
      const offOption = options.find((option) => option?.id === "subtitle-off") || null;
      const anySubtitleSelected = Boolean(
        selected &&
          selected.id !== "subtitle-off" &&
          (selected.sourceType !== "off" || this.selectedAddonSubtitleId)
      );
      if (anySubtitleSelected) {
        this.subtitleBeforeToggleOff = {
          optionId: selected.id,
          languageKey: selected.languageKey,
          entry: selected.entry,
          sourceType: selected.sourceType,
          url: String(selected?.entry?.track?.url || "")
        };
        const offEntry = offOption?.entry || { trackIndex: -1 };
        this.applySubtitleEntry(offEntry);
        this.showAspectToast?.(t("player_subtitles_turned_off", {}, "Subtitles off"), 1200);
        this.renderSubtitleDialog?.();
        return true;
      }
      const previous = this.subtitleBeforeToggleOff;
      this.subtitleBeforeToggleOff = null;
      if (previous?.entry) {
        const currentOptions = this.collectSubtitleOptionItems?.() || [];
        const restoredOption =
          currentOptions.find((option) => option?.id === previous.optionId) ||
          currentOptions.find((option) => option?.entry?.id === previous.entry?.id) ||
          (previous.url
            ? currentOptions.find(
                (option) => String(option?.entry?.track?.url || "") === previous.url
              )
            : null);
        if (restoredOption) {
          this.selectSubtitleOption(restoredOption, { focusOptions: false });
        } else {
          this.applySubtitleEntry(previous.entry);
        }
        this.showAspectToast?.(t("player_subtitles_turned_on", {}, "Subtitles on"), 1200);
        this.renderSubtitleDialog?.();
        return true;
      }
      this.openSubtitleDialog?.();
      return false;
    },
    /**
     * Android maybeRunAutomaticSubtitleSync scopes:
     * - "startup" (STARTUP_SEARCH): the auto-selected subtitle and every same-language
     *   add-on subtitle are weighed on equal terms; the best fit is used.
     * - "restored" (SELECTED_THEN_SEARCH): the series preference is checked first and
     *   kept when it fits; only otherwise the full search runs.
     * - "selected" (SELECTED_ONLY): a manual pick is only synced, never swapped.
     */
    maybeRunAutomaticSubtitleSync(subtitle, { source = null, scope = "selected", forceAudio = false } = {}) {
      const settings = this.getAutomaticSubtitleSyncSettings();
      if (!settings.enabled || !subtitle?.url) {
        return false;
      }
      if (!Environment.extractsEmbeddedSubtitles() && !Environment.isTizen()) {
        return false;
      }
      if (typeof this.isLivePlayback === "function" && this.isLivePlayback()) {
        return false;
      }
      if (!String(subtitle.lang || subtitle.language || subtitle.languageCode || "").trim()) {
        return false;
      }
      const sourceUrl = String(this.getTrackProbeUrl() || "").trim();
      if (!/^https?:\/\//i.test(sourceUrl)) {
        return false;
      }
      const addonSource = source || this.currentAddonSubtitleSource;
      if (!addonSource || String(addonSource.subtitleUrl || "") !== String(subtitle.url || "")) {
        return false;
      }
      const selectedUrl = String(subtitle.url || "");
      if (!this.autoSyncOverrides) this.autoSyncOverrides = new Map();
      if (!this.autoSyncEmbeddedSyncedUrls) this.autoSyncEmbeddedSyncedUrls = new Set();
      const override = this.autoSyncOverrides.get(selectedUrl) || null;
      this.cancelAudioSubtitleSyncFallback?.();
      if (override === AUTO_SYNC_OVERRIDE.DISABLED && !forceAudio) {
        this.cancelAutomaticSubtitleSyncRun?.();
        this.setAutoSyncStatus(selectedUrl, AUTO_SYNC_STATUS.DISABLED, { via: null, details: null });
        return false;
      }
      const forceAudioSync = forceAudio || override === AUTO_SYNC_OVERRIDE.AUDIO;
      this.ensureAudioSpeechSampler?.();
      if (scope === "startup") {
        if (this.automaticSubtitleSyncStartupKey === sourceUrl) {
          return false;
        }
        this.automaticSubtitleSyncStartupKey = sourceUrl;
      }
      const referenceRequests = forceAudioSync
        ? []
        : this.getSubtitleAutoSyncReferenceRequests(subtitle);
      if (!referenceRequests.length && !settings.audioFallbackEnabled && !forceAudioSync) {
        this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.NO_REFERENCE);
        return false;
      }

      const runToken = Number(this.automaticSubtitleSyncRunToken || 0) + 1;
      this.automaticSubtitleSyncRunToken = runToken;
      const selectionTokenAtStart = Number(this.subtitleSelectionToken || 0);
      const subtitleUrlAtStart = String(subtitle.url || "");
      const playbackUrlAtStart = String(this.activePlaybackUrl || "");
      const isStillRelevant = () =>
        runToken === Number(this.automaticSubtitleSyncRunToken || 0) &&
        selectionTokenAtStart === Number(this.subtitleSelectionToken || 0) &&
        String(this.selectedAddonSubtitleId || "") === addonSource.subtitleId &&
        String(this.activePlaybackUrl || "") === playbackUrlAtStart &&
        String(this.currentAddonSubtitleSource?.subtitleUrl || "") === subtitleUrlAtStart;

      const applyTimeline = async (timeline, { via = "embedded", partial = false } = {}) => {
        if (
          settings.toleranceMs > 0 &&
          Number(timeline.maxShiftMs || 0) <= settings.toleranceMs
        ) {
          this.autoSyncDetails = this.syncDetailsFromTimeline(subtitle.url, timeline, {
            via,
            applied: false
          });
          this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.NOT_NEEDED, {
            via,
            details: this.autoSyncDetails
          });
          return false;
        }
        const applied = await this.applyAutomaticSubtitleSyncTimeline({
          subtitle,
          source: addonSource,
          timeline,
          via,
          partial
        });
        if (isStillRelevant()) {
          this.setAutoSyncStatus(
            subtitle.url,
            applied
              ? partial
                ? AUTO_SYNC_STATUS.PARTIAL
                : AUTO_SYNC_STATUS.SYNCED
              : AUTO_SYNC_STATUS.FAILED,
            { via, details: applied ? this.autoSyncDetails : null, partial }
          );
        }
        return applied;
      };

      const run = async () => {
        const cached = this.automaticSubtitleSyncResolved;
        if (
          cached?.sourceUrl === sourceUrl &&
          cached.subtitleUrl === subtitleUrlAtStart &&
          !forceAudioSync
        ) {
          await applyTimeline(cached.timeline, {
            via: cached.via || "embedded",
            partial: Boolean(cached.partial)
          });
          this.autoSyncProgressiveSession = null;
          return;
        }
        let selectedCues = addonSource.cues;
        if (addonSource.isAss) {
          selectedCues = this.parseSubtitleCues(convertAssBodyToVtt(addonSource.rawBody || ""));
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!isStillRelevant()) {
          return;
        }

        if (forceAudioSync) {
          const scheduled = await this.scheduleAudioSubtitleSyncFallback(
            subtitle,
            addonSource,
            selectedCues,
            { isStillRelevant }
          );
          if (!scheduled && isStillRelevant()) {
            this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.FAILED, { via: "audio", details: null });
          }
          return;
        }

        const references = [];
        let nextReferenceIndex = 0;
        const referenceAt = async (index) => {
          while (references.length <= index && nextReferenceIndex < referenceRequests.length) {
            const request = referenceRequests[nextReferenceIndex];
            nextReferenceIndex += 1;
            try {
              references.push(
                await localMediaEmbeddedSubtitleRepository.getTimeline({
                  url: sourceUrl,
                  trackNumber: request.trackNumber,
                  trackOrdinal: request.trackOrdinal
                })
              );
            } catch (_) {
              // Unreadable or unsupported reference (e.g. bitmap track): skipped.
            }
          }
          return references[index] || null;
        };

        let revision = 0;
        let progressApplied = null;
        let progressKeptOriginal = false;
        const progressiveSession = new AutoSyncProgressiveSession({
          runId: runToken,
          originalKey: subtitleUrlAtStart,
          syncToleranceMs: settings.toleranceMs,
          isOwnerValid: isStillRelevant,
          currentPlaybackPositionMs: () => Math.max(0, Number(this.getPlaybackCurrentSeconds?.() || 0) * 1000),
          isPlaybackPaused: () => Boolean(this.paused),
          prepare: async (proposal) => proposal,
          commit: async (proposal) => {
            if (!isStillRelevant()) return false;
            const applied = await this.applyAutomaticSubtitleSyncTimeline({
              subtitle,
              source: addonSource,
              timeline: proposal.timeline,
              via: "embedded",
              partial: proposal.partial
            });
            return applied;
          },
          onApplied: async (proposal, keptOriginal) => {
            revision = Math.max(revision, Number(proposal.revision || 0));
            progressApplied = proposal;
            progressKeptOriginal = keptOriginal;
            if (!isStillRelevant()) return;
            const state = keptOriginal
              ? AUTO_SYNC_STATUS.NOT_NEEDED
              : proposal.partial
                ? AUTO_SYNC_STATUS.PARTIAL
                : AUTO_SYNC_STATUS.SYNCED;
            this.autoSyncDetails = this.syncDetailsFromTimeline(subtitle.url, proposal.timeline, {
              via: "embedded",
              applied: !keptOriginal
            });
            this.setAutoSyncStatus(subtitle.url, state, {
              via: "embedded",
              details: this.autoSyncDetails,
              partial: proposal.partial
            });
          }
        });
        this.autoSyncProgressiveSession = progressiveSession;
        progressiveSession.start?.();

        const evaluate = async (cues, candidateSubtitle = subtitle) => {
          const deferProposals = scope === "startup" && candidateSubtitle === subtitle;
          const outcome = { bestMatch: null, bestProposal: null, evaluated: 0, ambiguous: 0 };
          if (!Array.isArray(cues) || cues.length < 4) {
            return outcome;
          }
          const targetCues = cues.map(toAutoSyncTargetCue);
          for (let index = 0; ; index += 1) {
            const reference = await referenceAt(index);
            if (!reference || !isStillRelevant()) {
              break;
            }
            outcome.evaluated += 1;
            let candidate = await alignSubtitleAutoSyncAsync({
              referenceCues: reference.cues,
              targetCues
            });
            if (!isStillRelevant()) {
              break;
            }
            if (candidate?.confident) {
              candidate = validateAutoSyncLocalAlignment(reference.cues, targetCues, candidate);
            }
            if (!candidate?.confident) {
              if (confirmsAutoSyncNoFit(candidate)) {
                outcome.ambiguous += 1;
              }
            } else {
              const quality = autoSyncMatchQuality(candidate);
              const spanRatio = (() => {
                const refCues = reference.cues || [];
                const firstRef = Number(refCues[0]?.startMs ?? 0);
                const lastRef = Number(refCues[refCues.length - 1]?.startMs ?? 0);
                const firstTarget = Number(targetCues[0]?.startTimeMs ?? targetCues[0]?.start ?? 0) || Math.round(Number(targetCues[0]?.start || 0) * 1000);
                const lastTarget = Number(targetCues[targetCues.length - 1]?.startTimeMs ?? targetCues[targetCues.length - 1]?.start ?? 0) || Math.round(Number(targetCues[targetCues.length - 1]?.start || 0) * 1000);
                const refSpan = Math.max(1, lastRef - firstRef);
                const targetSpan = Math.max(1, lastTarget - firstTarget);
                return Math.max(0.05, Math.min(1, refSpan / targetSpan));
              })();
              const partial = !isExceptionalAutoSyncMatch(candidate) && spanRatio < 0.75 && candidate.targetCoverage >= 0.9;
              const medianResidualMs = Number(candidate.averageMatchCost || 0) * 1250;
              const proposal =
                candidateSubtitle === subtitle
                  ? makeAutoSyncProposal({
                      runId: runToken,
                      revision: revision + 1,
                      candidateKey: subtitleUrlAtStart,
                      subtitleUrl: subtitleUrlAtStart,
                      subtitleLanguage: subtitle.lang || "",
                      subtitleName: subtitle.addonName || null,
                      timeline: candidate,
                      partial,
                      spanRatio,
                      qualityScore: quality,
                      medianResidualMs,
                      targetCoverage: candidate.targetCoverage,
                      referenceCoverage: candidate.referenceCoverage,
                      cues
                    })
                  : null;
              if (proposal) {
                revision += 1;
                proposal.revision = revision;
                if (!deferProposals) {
                  progressiveSession.offer(proposal);
                  await Promise.resolve();
                }
              }
              const best = outcome.bestMatch;
              if (!best) {
                outcome.bestMatch = { timeline: candidate, quality };
                outcome.bestProposal = proposal;
              } else {
                const firstMs = candidate.cues[0]?.originalStartTimeMs ?? 0;
                const lastMs = candidate.cues[candidate.cues.length - 1]?.originalStartTimeMs ?? 0;
                const disagreement = Math.max(
                  Math.abs(
                    (candidate.scale - best.timeline.scale) * firstMs +
                      candidate.interceptMs -
                      best.timeline.interceptMs
                  ),
                  Math.abs(
                    (candidate.scale - best.timeline.scale) * lastMs +
                      candidate.interceptMs -
                      best.timeline.interceptMs
                  )
                );
                const candidateIsTighter =
                  candidate.averageMatchCost < best.timeline.averageMatchCost;
                if (
                  (disagreement > 300 && candidateIsTighter) ||
                  (disagreement <= 300 && quality > best.quality)
                ) {
                  outcome.bestMatch = { timeline: candidate, quality };
                  outcome.bestProposal = proposal;
                }
              }
            }
          }
          return outcome;
        };

        const selectedOutcome = await evaluate(selectedCues);
        if (!isStillRelevant()) {
          progressiveSession.cancel?.();
          return;
        }
        let winner = selectedOutcome.bestMatch
          ? { subtitle, match: selectedOutcome.bestMatch, proposal: selectedOutcome.bestProposal }
          : null;
        const searchAll =
          (scope === "startup" || (scope === "restored" && !winner)) &&
          references.length > 0 &&
          !isExceptionalAutoSyncMatch(winner?.match?.timeline);
        if (searchAll) {
          for (const candidate of this.getAutoSyncAlternativeSubtitles(subtitle)) {
            const loaded = await this.loadAutoSyncCandidateCues(candidate);
            const outcome = await evaluate(loaded.cues, candidate);
            if (!isStillRelevant()) {
              progressiveSession.cancel?.();
              return;
            }
            const match = outcome.bestMatch;
            if (match && (!winner || match.quality > winner.match.quality)) {
              winner = { subtitle: candidate, match, loaded };
              if (isExceptionalAutoSyncMatch(match.timeline)) {
                break;
              }
            }
          }
        }

        // Finish the progressive scheduler; it commits the best proposal or reports terminal outcome.
        let terminalOutcome = null;
        if (!selectedOutcome.evaluated && !references.length) {
          terminalOutcome =
            referenceRequests.length
              ? AUTO_SYNC_ANALYSIS_OUTCOME.NO_USABLE_REFERENCE
              : AUTO_SYNC_ANALYSIS_OUTCOME.NO_SUBTITLE_TRACKS;
        } else if (!selectedOutcome.bestMatch) {
          const noFit = isConfirmedAutoSyncNoFit({
            evaluatedReferences: selectedOutcome.evaluated,
            ambiguousReferences: selectedOutcome.ambiguous,
            requestedReferences: referenceRequests.length
          });
          terminalOutcome = noFit
            ? AUTO_SYNC_ANALYSIS_OUTCOME.NO_FIT
            : references.length
              ? null
              : AUTO_SYNC_ANALYSIS_OUTCOME.NO_USABLE_REFERENCE;
        }
        const alternativeWinner =
          winner?.subtitle && winner.subtitle !== subtitle ? winner : null;
        const summary = await progressiveSession.finishAndDrain(
          alternativeWinner ? null : selectedOutcome.bestProposal || null,
          terminalOutcome
        );
        if (this.autoSyncProgressiveSession === progressiveSession) {
          this.autoSyncProgressiveSession = null;
        }
        if (!isStillRelevant()) return;
        if (summary.applied) {
          if (winner?.subtitle && winner.subtitle !== subtitle) {
            this.automaticSubtitleSyncResolved = {
              sourceUrl,
              subtitleUrl: String(winner.subtitle.url),
              timeline: winner.match.timeline,
              via: "embedded",
              partial: false
            };
            this.switchToAutoSyncAlternative(winner.subtitle);
            return;
          }
          return;
        }
        // No embedded result: try the audio fallback when enabled, else show the terminal status.
        if (winner?.subtitle && winner.subtitle !== subtitle && winner.match) {
          this.automaticSubtitleSyncResolved = {
            sourceUrl,
            subtitleUrl: String(winner.subtitle.url),
            timeline: winner.match.timeline,
            via: "embedded",
            partial: false
          };
          console.info("AutoSync: a same-language subtitle fits better, switching to it");
          this.switchToAutoSyncAlternative(winner.subtitle);
          return;
        }
        if (winner?.match?.timeline) {
          await applyTimeline(winner.match.timeline, { via: "embedded", partial: false });
          return;
        }
        if (settings.audioFallbackEnabled) {
          const audioScheduled = await this.scheduleAudioSubtitleSyncFallback(
            subtitle,
            addonSource,
            selectedCues,
            { isStillRelevant }
          );
          if (audioScheduled) return;
        }
        const noFit = isConfirmedAutoSyncNoFit({
          evaluatedReferences: selectedOutcome.evaluated,
          ambiguousReferences: selectedOutcome.ambiguous,
          requestedReferences: referenceRequests.length
        });
        this.setAutoSyncStatus(
          subtitle.url,
          noFit
            ? AUTO_SYNC_STATUS.NO_FIT
            : references.length
              ? AUTO_SYNC_STATUS.FAILED
              : AUTO_SYNC_STATUS.NO_REFERENCE
        );
      };

      if (!forceAudioSync && !referenceRequests.length && settings.audioFallbackEnabled) {
        // No embedded reference at all: audio fallback can still sync directly.
      }
      const statusRun = this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.IN_PROGRESS);
      if (this.automaticSubtitleSyncTimer) {
        clearTimeout(this.automaticSubtitleSyncTimer);
      }
      this.automaticSubtitleSyncTimer = setTimeout(() => {
        this.automaticSubtitleSyncTimer = null;
        run()
          .catch((error) => {
            console.warn("AutoSync failed", error);
            if (isStillRelevant()) {
              this.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.FAILED);
            }
          })
          .then(() => this.endAutoSyncStatusRun(statusRun));
      }, 0);
      return true;
    }
  };
}
