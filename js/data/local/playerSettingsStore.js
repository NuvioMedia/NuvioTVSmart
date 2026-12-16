import { createProfileScopedStore } from "./profileScopedStore.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import {
  SUBTITLE_VERTICAL_OFFSET_CONTRACT,
  SUBTITLE_VERTICAL_OFFSET_DEFAULT,
  normalizeSubtitleVerticalOffset
} from "../../core/player/subtitleVerticalOffset.js";
import {
  SUBTITLE_TEXT_OPACITY_DEFAULT,
  normalizeSubtitleTextOpacity
} from "../../core/player/subtitleTextOpacity.js";
import {
  SOURCE_FALLBACK_MAX_SOURCES_DEFAULT,
  SOURCE_FALLBACK_MAX_SOURCES_MAX,
  SOURCE_FALLBACK_MAX_SOURCES_MIN,
  SOURCE_STARTUP_TIMEOUT_SECONDS_DEFAULT,
  SOURCE_STARTUP_TIMEOUT_SECONDS_MAX,
  SOURCE_STARTUP_TIMEOUT_SECONDS_MIN,
  SOURCE_STARTUP_TIMEOUT_SECONDS_STEP
} from "../../core/player/sourceFallback.js";
import {
  SUBTITLE_APPEARANCE_DEFAULTS,
  normalizeSubtitleAppearance,
  normalizeSubtitleFontId
} from "../../core/player/subtitleAppearance.js";
import { SubtitleFontStore } from "../../core/player/subtitleFonts.js";
import {
  AUTO_SYNC_DEFAULT_TOLERANCE_MS,
  AUTO_SYNC_TOLERANCE_OPTIONS_MS
} from "../../core/player/subtitleAutoSyncEngine.js";
import {
  HDR_BRIGHTNESS_DEFAULT,
  normalizeHdrBrightness,
  normalizeHdrTextColor
} from "../../core/player/hdrSubtitleStyle.js";

const KEY = "playerSettings";

export const MIN_POST_PLAY_MOVIE_THRESHOLD_PERCENT = 80;
export const MAX_POST_PLAY_MOVIE_THRESHOLD_PERCENT = 100;
export const DEFAULT_POST_PLAY_MOVIE_THRESHOLD_PERCENT = 96;

const DEFAULTS = {
  autoplayNextEpisode: false,
  postPlayRecommendationsEnabled: true,
  postPlayMovieThresholdPercent: DEFAULT_POST_PLAY_MOVIE_THRESHOLD_PERCENT,
  // Legacy Web-only switch. Subtitle startup is controlled by the preferred
  // language ("off" = Android "None") plus useForcedSubtitles.
  subtitlesEnabled: true,
  subtitleLanguage: "en",
  secondarySubtitleLanguage: "off",
  preferredAudioLanguage: "system",
  secondaryPreferredAudioLanguage: "none",
  trailerAutoplay: true,
  trailerDelaySeconds: 7,
  trailerSubtitles: false,
  skipIntroEnabled: true,
  loadingOverlayEnabled: true,
  showPlayerLoadingStatus: true,
  pauseOverlayEnabled: true,
  parentalGuideEnabled: true,
  autoSkipSegmentTypes: [],
  nextEpisodeThresholdMode: "PERCENTAGE",
  nextEpisodeThresholdPercent: 99,
  nextEpisodeThresholdMinutesBeforeEnd: 2,
  stillWatchingEnabled: false,
  stillWatchingEpisodeThreshold: 3,
  osdClockEnabled: true,
  // Android "Show Chapters" (exo_chapters_enabled): marks, chapter title and the
  // chapters panel. Chapters still feed skip intro when it is off.
  chaptersEnabled: false,
  chapterTitleEnabled: true,
  subtitleRenderMode: "native",
  subtitleStyle: {
    fontSize: 100,
    textColor: "#FFFFFF",
    textOpacity: SUBTITLE_TEXT_OPACITY_DEFAULT,
    bold: false,
    stripSdh: false,
    outlineEnabled: true,
    outlineColor: "#000000",
    backgroundColor: "#00000000",
    verticalOffset: SUBTITLE_VERTICAL_OFFSET_DEFAULT,
    verticalOffsetContract: SUBTITLE_VERTICAL_OFFSET_CONTRACT,
    preferredLanguage: "en",
    secondaryPreferredLanguage: "off",
    useForcedSubtitles: true,
    showOnlyPreferredLanguages: false,
    autoSyncEnabled: true,
    autoSyncToleranceMs: AUTO_SYNC_DEFAULT_TOLERANCE_MS,
    hdrStyleEnabled: false,
    hdrTextColor: "#FFFFFF",
    hdrBrightness: HDR_BRIGHTNESS_DEFAULT,
    hdrDimPlayerControls: false,
    ...SUBTITLE_APPEARANCE_DEFAULTS
  },
  audioAmplificationDb: 0,
  persistAudioAmplification: false,
  // Auto stream selection (matches the Android TV app). When the mode is not
  // MANUAL, pressing play auto-selects a stream and plays it after a countdown.
  streamAutoPlayMode: "MANUAL",
  streamAutoPlaySource: "ALL_SOURCES",
  streamAutoPlaySelectedAddons: [],
  streamAutoPlaySelectedPlugins: [],
  streamAutoPlayRegex: "",
  streamAutoPlayPreferBingeGroupForNextEpisode: true,
  streamAutoPlayReuseBingeGroup: false,
  streamReuseLastLinkEnabled: false,
  streamReuseLastLinkCacheHours: 24,
  streamAutoPlayTimeoutSeconds: 3,
  // Android "Fallback to next matching source on failure" (synced like Android).
  streamAutoPlayNextEpisodeFallbackEnabled: true,
  preloadNextEpisodeSources: false,
  streamAutoPlayFallbackOnFailure: false,
  streamAutoPlayFallbackMaxSources: SOURCE_FALLBACK_MAX_SOURCES_DEFAULT,
  streamAutoPlayFallbackStartupTimeoutSeconds: SOURCE_STARTUP_TIMEOUT_SECONDS_DEFAULT
};

// Android keeps the tolerance only once the viewer picks one and otherwise uses its 300 ms
// default. Smart stored the old 0 ms default with every settings write, so a 0 nobody chose
// moves to the new default; a value picked in Settings is kept as is.
function normalizeAutoSyncToleranceMs(subtitleStyle = {}) {
  const tolerance = Math.trunc(Number(subtitleStyle.autoSyncToleranceMs));
  if (!AUTO_SYNC_TOLERANCE_OPTIONS_MS.includes(tolerance)) {
    return AUTO_SYNC_DEFAULT_TOLERANCE_MS;
  }
  return tolerance === 0 && subtitleStyle.autoSyncToleranceChosen !== true
    ? AUTO_SYNC_DEFAULT_TOLERANCE_MS
    : tolerance;
}

function normalizeIntInRange(value, min, max, fallback, step = 1) {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number)) {
    return fallback;
  }
  const clamped = Math.min(max, Math.max(min, number));
  return min + Math.round((clamped - min) / step) * step;
}

/** The stored subtitle style defaults, for "Reset Appearance". */
export const DEFAULT_SUBTITLE_STYLE = Object.freeze({ ...DEFAULTS.subtitleStyle });

const STREAM_AUTO_PLAY_MODES = ["MANUAL", "FIRST_STREAM", "REGEX_MATCH"];
const STREAM_AUTO_PLAY_SOURCES = ["ALL_SOURCES", "INSTALLED_ADDONS_ONLY", "ENABLED_PLUGINS_ONLY"];
const STREAM_AUTO_PLAY_TIMEOUT_UNLIMITED = 2147483647;
const STREAM_AUTO_PLAY_TIMEOUT_VALUES = [
  0,
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  15,
  20,
  25,
  30,
  STREAM_AUTO_PLAY_TIMEOUT_UNLIMITED
];
const NEXT_EPISODE_THRESHOLD_MODES = ["PERCENTAGE", "MINUTES_BEFORE_END"];

export function normalizePostPlayMovieThreshold(value) {
  const threshold = Math.trunc(Number(value));
  if (!Number.isFinite(threshold)) {
    return DEFAULT_POST_PLAY_MOVIE_THRESHOLD_PERCENT;
  }
  return Math.min(
    MAX_POST_PLAY_MOVIE_THRESHOLD_PERCENT,
    Math.max(MIN_POST_PLAY_MOVIE_THRESHOLD_PERCENT, threshold)
  );
}

function normalizeStreamAutoPlayMode(value) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return STREAM_AUTO_PLAY_MODES.includes(normalized) ? normalized : "MANUAL";
}

function normalizeStreamAutoPlaySource(value) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return STREAM_AUTO_PLAY_SOURCES.includes(normalized) ? normalized : "ALL_SOURCES";
}

function normalizeStreamAutoPlayTimeout(value) {
  const seconds = Math.trunc(Number(value));
  if (!Number.isFinite(seconds)) {
    return DEFAULTS.streamAutoPlayTimeoutSeconds;
  }
  if (seconds === 11 || seconds === STREAM_AUTO_PLAY_TIMEOUT_UNLIMITED) {
    return STREAM_AUTO_PLAY_TIMEOUT_UNLIMITED;
  }
  return STREAM_AUTO_PLAY_TIMEOUT_VALUES.filter(
    (entry) => entry !== STREAM_AUTO_PLAY_TIMEOUT_UNLIMITED
  ).reduce(
    (closest, entry) => (Math.abs(entry - seconds) < Math.abs(closest - seconds) ? entry : closest),
    DEFAULTS.streamAutoPlayTimeoutSeconds
  );
}

function normalizeStringList(value) {
  return [
    ...new Set(
      (Array.isArray(value) ? value : []).map((entry) => String(entry || "").trim()).filter(Boolean)
    )
  ];
}

function normalizeReuseLastLinkCacheHours(value) {
  const hours = Math.trunc(Number(value));
  if (!Number.isFinite(hours)) {
    return DEFAULTS.streamReuseLastLinkCacheHours;
  }
  return Math.min(168, Math.max(1, hours));
}

function normalizeNextEpisodeThresholdMode(value) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return NEXT_EPISODE_THRESHOLD_MODES.includes(normalized)
    ? normalized
    : DEFAULTS.nextEpisodeThresholdMode;
}

function normalizeHalfStep(value, min, max, fallback) {
  const next = Number(value);
  if (!Number.isFinite(next)) {
    return fallback;
  }
  return Math.round(Math.max(min, Math.min(max, next)) * 2) / 2;
}

function normalizeStillWatchingThreshold(value) {
  const threshold = Math.trunc(Number(value));
  if (!Number.isFinite(threshold)) {
    return DEFAULTS.stillWatchingEpisodeThreshold;
  }
  return Math.min(6, Math.max(2, threshold));
}

function extractLanguageCode(value, fallback = "off") {
  if (value && typeof value === "object") {
    return extractLanguageCode(
      value.id ?? value.value ?? value.code ?? value.language ?? value.languageCode,
      fallback
    );
  }
  const code = String(value ?? "").trim();
  if (!code || code.toLowerCase() === "[object object]") {
    return fallback;
  }
  return code;
}

function normalizeSelectableSubtitleLanguageCode(language, fallback = "off") {
  const code = extractLanguageCode(language, fallback).trim().toLowerCase();
  if (!code) {
    return fallback;
  }
  switch (code) {
    case "pt-br":
    case "pt_br":
    case "br":
    case "pob":
      return "pt-br";
    case "pt-pt":
    case "pt_pt":
    case "por":
      return "pt";
    case "forced":
    case "force":
    case "forc":
      return "forced";
    case "none":
    case "off":
      return "off";
    default:
      return code;
  }
}

export function normalizePlayerSettings(settings = {}) {
  const {
    subtitleDelayMs: _ignoredSubtitleDelayMs,
    nextEpisodeCountdownEnabled: _removedCountdown,
    minimalBufferingUiEnabled: _removedBufferingUi,
    addonSubtitleStartupMode: _removedSubtitleStartup,
    addonSubtitleStartupModeAutoPreferred: _removedAutoPreferred,
    forceDtsTrueHdAudio: _removedAudioOverride,
    ...persistentSettings
  } = settings || {};
  const subtitleStyle = {
    ...DEFAULTS.subtitleStyle,
    ...(persistentSettings.subtitleStyle || {})
  };
  const storedOffsetContract = String(
    persistentSettings.subtitleStyle?.verticalOffsetContract || ""
  );
  const storedOffset = persistentSettings.subtitleStyle?.verticalOffset;
  subtitleStyle.verticalOffset = normalizeSubtitleVerticalOffset(
    storedOffsetContract === SUBTITLE_VERTICAL_OFFSET_CONTRACT
      ? storedOffset
      : Number(storedOffset) === 0
        ? SUBTITLE_VERTICAL_OFFSET_DEFAULT
        : storedOffset
  );
  subtitleStyle.verticalOffsetContract = SUBTITLE_VERTICAL_OFFSET_CONTRACT;
  subtitleStyle.textOpacity = normalizeSubtitleTextOpacity(subtitleStyle.textOpacity);
  Object.assign(subtitleStyle, normalizeSubtitleAppearance(subtitleStyle));
  subtitleStyle.fontId = normalizeSubtitleFontId(
    SubtitleFontStore.get().currentId(subtitleStyle.fontId)
  );
  let preferredLanguage = normalizeSelectableSubtitleLanguageCode(
    subtitleStyle.preferredLanguage ?? persistentSettings.subtitleLanguage,
    DEFAULTS.subtitleStyle.preferredLanguage
  );
  // Migrate the removed Web-only master switch to Android's "None" language
  // contract. Keep the legacy field enabled so forced-only mode can still run
  // when the preferred language is off, matching Android TV.
  if (persistentSettings.subtitlesEnabled === false) {
    preferredLanguage = "off";
  }
  let secondaryPreferredLanguage = normalizeSelectableSubtitleLanguageCode(
    subtitleStyle.secondaryPreferredLanguage ?? persistentSettings.secondarySubtitleLanguage,
    DEFAULTS.subtitleStyle.secondaryPreferredLanguage
  );
  let useForcedSubtitles = Boolean(
    subtitleStyle.useForcedSubtitles ?? persistentSettings.useForcedSubtitles
  );

  if (preferredLanguage === "forced") {
    useForcedSubtitles = true;
    preferredLanguage =
      secondaryPreferredLanguage &&
      secondaryPreferredLanguage !== "forced" &&
      secondaryPreferredLanguage !== "off"
        ? secondaryPreferredLanguage
        : "en";
    secondaryPreferredLanguage = "off";
  }
  if (secondaryPreferredLanguage === "forced") {
    useForcedSubtitles = true;
    secondaryPreferredLanguage = "off";
  }

  return {
    ...DEFAULTS,
    ...persistentSettings,
    postPlayRecommendationsEnabled: Boolean(
      persistentSettings.postPlayRecommendationsEnabled ?? DEFAULTS.postPlayRecommendationsEnabled
    ),
    postPlayMovieThresholdPercent: normalizePostPlayMovieThreshold(
      persistentSettings.postPlayMovieThresholdPercent
    ),
    trailerAutoplay: persistentSettings.trailerAutoplay ?? DEFAULTS.trailerAutoplay,
    trailerDelaySeconds: Math.min(
      15,
      Math.max(0, Math.trunc(Number(persistentSettings.trailerDelaySeconds ?? 7)) || 0)
    ),
    trailerSubtitles: persistentSettings.trailerSubtitles === true,
    loadingOverlayEnabled: persistentSettings.loadingOverlayEnabled !== false,
    showPlayerLoadingStatus: persistentSettings.showPlayerLoadingStatus !== false,
    pauseOverlayEnabled: persistentSettings.pauseOverlayEnabled !== false,
    parentalGuideEnabled: persistentSettings.parentalGuideEnabled !== false,
    autoSkipSegmentTypes: [
      ...new Set(
        (Array.isArray(persistentSettings.autoSkipSegmentTypes)
          ? persistentSettings.autoSkipSegmentTypes
          : []
        )
          .map((entry) => String(entry).toLowerCase())
          .filter((entry) => ["intro", "recap", "outro", "movie-credits"].includes(entry))
      )
    ],
    streamAutoPlayMode: normalizeStreamAutoPlayMode(
      persistentSettings.streamAutoPlayMode ?? DEFAULTS.streamAutoPlayMode
    ),
    streamAutoPlaySource: normalizeStreamAutoPlaySource(
      persistentSettings.streamAutoPlaySource ?? DEFAULTS.streamAutoPlaySource
    ),
    streamAutoPlaySelectedAddons: normalizeStringList(
      persistentSettings.streamAutoPlaySelectedAddons
    ),
    streamAutoPlaySelectedPlugins: normalizeStringList(
      persistentSettings.streamAutoPlaySelectedPlugins
    ),
    streamAutoPlayRegex: String(persistentSettings.streamAutoPlayRegex ?? "").slice(0, 500),
    streamAutoPlayPreferBingeGroupForNextEpisode: Boolean(
      persistentSettings.streamAutoPlayPreferBingeGroupForNextEpisode ??
      DEFAULTS.streamAutoPlayPreferBingeGroupForNextEpisode
    ),
    streamAutoPlayReuseBingeGroup: Boolean(
      persistentSettings.streamAutoPlayReuseBingeGroup ?? DEFAULTS.streamAutoPlayReuseBingeGroup
    ),
    streamReuseLastLinkEnabled: Boolean(
      persistentSettings.streamReuseLastLinkEnabled ?? DEFAULTS.streamReuseLastLinkEnabled
    ),
    streamReuseLastLinkCacheHours: normalizeReuseLastLinkCacheHours(
      persistentSettings.streamReuseLastLinkCacheHours
    ),
    streamAutoPlayNextEpisodeFallbackEnabled:
      persistentSettings.streamAutoPlayNextEpisodeFallbackEnabled !== false,
    preloadNextEpisodeSources: persistentSettings.preloadNextEpisodeSources === true,
    streamAutoPlayFallbackOnFailure: persistentSettings.streamAutoPlayFallbackOnFailure === true,
    streamAutoPlayFallbackMaxSources: normalizeIntInRange(
      persistentSettings.streamAutoPlayFallbackMaxSources,
      SOURCE_FALLBACK_MAX_SOURCES_MIN,
      SOURCE_FALLBACK_MAX_SOURCES_MAX,
      SOURCE_FALLBACK_MAX_SOURCES_DEFAULT
    ),
    streamAutoPlayFallbackStartupTimeoutSeconds: normalizeIntInRange(
      persistentSettings.streamAutoPlayFallbackStartupTimeoutSeconds,
      SOURCE_STARTUP_TIMEOUT_SECONDS_MIN,
      SOURCE_STARTUP_TIMEOUT_SECONDS_MAX,
      SOURCE_STARTUP_TIMEOUT_SECONDS_DEFAULT,
      SOURCE_STARTUP_TIMEOUT_SECONDS_STEP
    ),
    streamAutoPlayTimeoutSeconds: normalizeStreamAutoPlayTimeout(
      persistentSettings.streamAutoPlayTimeoutSeconds
    ),
    nextEpisodeThresholdMode: normalizeNextEpisodeThresholdMode(
      persistentSettings.nextEpisodeThresholdMode ?? DEFAULTS.nextEpisodeThresholdMode
    ),
    nextEpisodeThresholdPercent: normalizeHalfStep(
      persistentSettings.nextEpisodeThresholdPercent ?? DEFAULTS.nextEpisodeThresholdPercent,
      97,
      100,
      DEFAULTS.nextEpisodeThresholdPercent
    ),
    nextEpisodeThresholdMinutesBeforeEnd: normalizeHalfStep(
      persistentSettings.nextEpisodeThresholdMinutesBeforeEnd ??
        DEFAULTS.nextEpisodeThresholdMinutesBeforeEnd,
      0,
      3.5,
      DEFAULTS.nextEpisodeThresholdMinutesBeforeEnd
    ),
    stillWatchingEnabled: Boolean(settings.stillWatchingEnabled ?? DEFAULTS.stillWatchingEnabled),
    stillWatchingEpisodeThreshold: normalizeStillWatchingThreshold(
      settings.stillWatchingEpisodeThreshold ?? DEFAULTS.stillWatchingEpisodeThreshold
    ),
    osdClockEnabled: Boolean(persistentSettings.osdClockEnabled ?? DEFAULTS.osdClockEnabled),
    chaptersEnabled: Boolean(persistentSettings.chaptersEnabled ?? DEFAULTS.chaptersEnabled),
    chapterTitleEnabled: Boolean(
      persistentSettings.chapterTitleEnabled ?? DEFAULTS.chapterTitleEnabled
    ),
    subtitlesEnabled: true,
    secondaryPreferredAudioLanguage: (() => {
      const normalized = String(
        persistentSettings.secondaryPreferredAudioLanguage ??
          DEFAULTS.secondaryPreferredAudioLanguage
      )
        .trim()
        .toLowerCase();
      return !normalized || ["default", "device", "forced", "off"].includes(normalized)
        ? "none"
        : normalized;
    })(),
    subtitleLanguage: preferredLanguage,
    secondarySubtitleLanguage: secondaryPreferredLanguage,
    subtitleStyle: {
      ...subtitleStyle,
      stripSdh: subtitleStyle.stripSdh === true,
      preferredLanguage,
      secondaryPreferredLanguage,
      useForcedSubtitles,
      // Android: the filter only applies with a preferred or secondary language, and is switched off
      // when the last one is cleared, so it can never hide every subtitle.
      showOnlyPreferredLanguages:
        Boolean(subtitleStyle.showOnlyPreferredLanguages) &&
        hasPreferredSubtitleLanguage({ preferredLanguage, secondaryPreferredLanguage }),
      autoSyncEnabled: subtitleStyle.autoSyncEnabled === true,
      autoSyncToleranceMs: normalizeAutoSyncToleranceMs(subtitleStyle),
      autoSyncToleranceChosen: subtitleStyle.autoSyncToleranceChosen === true,
      hdrStyleEnabled: subtitleStyle.hdrStyleEnabled === true,
      hdrTextColor: normalizeHdrTextColor(subtitleStyle.hdrTextColor),
      hdrBrightness: normalizeHdrBrightness(subtitleStyle.hdrBrightness),
      hdrDimPlayerControls: subtitleStyle.hdrDimPlayerControls === true
    }
  };
}

const store = createProfileScopedStore({
  key: KEY,
  normalize: normalizePlayerSettings,
  merge(current, partial) {
    const { subtitleDelayMs: _ignoredSubtitleDelayMs, ...persistentPartial } = partial || {};
    return {
      ...current,
      ...persistentPartial,
      subtitleStyle: {
        ...current.subtitleStyle,
        ...(persistentPartial.subtitleStyle || {})
      }
    };
  }
});

// Playback ticks read these settings repeatedly. Keep only the last normalized
// snapshot, checking the persisted value on every read so cloud updates, profile
// changes and storage clears remain visible without an invalidation protocol.
let cachedRead = null;

function deepFreezeValue(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  Object.keys(value).forEach((key) => deepFreezeValue(value[key]));
  return value;
}

// Built on the first read-only hit so mutable get() callers never pay for it.
function cachedSnapshot(entry) {
  return entry.snapshot || (entry.snapshot = deepFreezeValue(JSON.parse(entry.value)));
}

function getPlayerSettingsForProfile(profileId, { readOnly = false } = {}) {
  const normalizedProfileId =
    String(profileId ?? ProfileManager.getActiveProfileId() ?? "1").trim() || "1";
  let raw;
  try {
    raw = localStorage.getItem(KEY);
  } catch (_) {
    cachedRead = null;
    const value = store.getForProfile(normalizedProfileId);
    return readOnly ? deepFreezeValue(JSON.parse(JSON.stringify(value))) : value;
  }
  if (cachedRead && cachedRead.profileId === normalizedProfileId && cachedRead.raw === raw) {
    // Hot read-only callers share one frozen snapshot; mutating callers still
    // get an independent copy so nested edits cannot leak into later reads.
    return readOnly ? cachedSnapshot(cachedRead) : JSON.parse(cachedRead.value);
  }
  cachedRead = null;
  const value = store.getForProfile(normalizedProfileId);
  try {
    // The normal read may migrate/normalize storage or seed a missing profile.
    const persisted = localStorage.getItem(KEY);
    const serializedValue = JSON.stringify(value);
    if (
      persisted !== null &&
      JSON.stringify(JSON.parse(persisted)?.profiles?.[normalizedProfileId]) === serializedValue
    ) {
      cachedRead = {
        profileId: normalizedProfileId,
        raw: persisted,
        value: serializedValue,
        snapshot: null
      };
    }
  } catch (_) {
    // Storage may be unavailable; retain the existing uncached behavior.
  }
  if (!readOnly) {
    return value;
  }
  if (cachedRead) {
    return cachedSnapshot(cachedRead);
  }
  // Storage could not be memoized on this call (for example it changed while
  // migrating); return a frozen copy without caching it.
  return deepFreezeValue(JSON.parse(JSON.stringify(value)));
}

function isSubtitleLanguageChoice(language) {
  const normalized = String(language || "")
    .trim()
    .toLowerCase();
  return (
    Boolean(normalized) && normalized !== "off" && normalized !== "none" && normalized !== "forced"
  );
}

export function hasPreferredSubtitleLanguage(subtitleStyle = {}) {
  return (
    isSubtitleLanguageChoice(subtitleStyle?.preferredLanguage) ||
    isSubtitleLanguageChoice(subtitleStyle?.secondaryPreferredLanguage)
  );
}

export const PlayerSettingsStore = {
  getDefaults() {
    return normalizePlayerSettings({});
  },

  getForProfile(profileId) {
    return getPlayerSettingsForProfile(profileId);
  },

  get() {
    return getPlayerSettingsForProfile();
  },

  // Frozen read-only views for hot paths (player ticks). Repeated reads of an
  // unchanged profile reuse one object with no JSON clone per call.
  getSnapshot() {
    return getPlayerSettingsForProfile(undefined, { readOnly: true });
  },

  replaceForProfile(profileId, nextValue, options = {}) {
    return store.replaceForProfile(profileId, nextValue, options);
  },

  setForProfile(profileId, partial, options = {}) {
    return store.setForProfile(profileId, partial, options);
  },

  set(partial, options = {}) {
    return store.set(partial, options);
  }
};
