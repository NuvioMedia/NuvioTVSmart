import { DEBRID_SORT_PROFILES } from "../../../data/local/debridSettingsStore.js";

import { DebridProviders } from "../../../core/debrid/debridProviders.js";

import { QrCodeGenerator } from "../../../core/qr/qrCodeGenerator.js";

import {
  TRAKT_CONTINUE_WATCHING_DAYS_CAP_ALL,
  TraktLibrarySourceMode,
  WatchProgressSource
} from "../../../data/local/traktSettingsStore.js";

import { FONT_OPTIONS, LANGUAGE_OPTIONS } from "./settingsScreenHelpers-01-settings-ui-state-key.js";
import { translateOptionLabel, t, escapeHtml } from "./settingsScreenHelpers-04-row-icons.js";
import {
  TRAKT_WATCH_PROGRESS_OPTIONS,
  TRAKT_LIBRARY_SOURCE_OPTIONS,
  TMDB_LANGUAGE_OPTIONS,
  DEBRID_SORT_PROFILE_OPTIONS
} from "./settingsScreenHelpers-03-clamp-subtitle-text-opacity.js";
import { normalizeTmdbLanguageCode } from "./settingsScreenHelpers-07-normalize-tmdb-language-code.js";
import { PREFERRED_PLAYBACK_LANGUAGE_OPTIONS } from "./settingsScreenHelpers-02-available-languages.js";

export function maskValue(value, fallback) {
  const trimmed = String(value || "").trim();
  if (!trimmed) {
    return fallback;
  }
  if (trimmed.length <= 4) {
    return "••••";
  }
  return `••••••${trimmed.slice(-4)}`;
}

export function labelForFont(fontFamily) {
  return FONT_OPTIONS.find((item) => item.id === String(fontFamily || "").toUpperCase())?.label || "Inter";
}

export function labelForLanguage(language) {
  return translateOptionLabel(
    LANGUAGE_OPTIONS.find((item) => String(item.id) === String(language)),
    t("common.systemDefault")
  );
}

export function labelForTraktContinueWatchingDays(days) {
  const normalizedDays = Number(days || 0);
  if (normalizedDays === TRAKT_CONTINUE_WATCHING_DAYS_CAP_ALL) {
    return t("trakt_all_history", {}, "All history");
  }
  return t("trakt_days_format", [normalizedDays], `${normalizedDays} days`);
}

export function labelForTraktWatchProgressSource(source) {
  return translateOptionLabel(
    TRAKT_WATCH_PROGRESS_OPTIONS.find((item) => item.id === String(source || WatchProgressSource.TRAKT)),
    t("trakt_watch_progress_source_trakt", {}, "Trakt")
  );
}

export function labelForTraktLibrarySource(mode) {
  return translateOptionLabel(
    TRAKT_LIBRARY_SOURCE_OPTIONS.find((item) => item.id === String(mode || TraktLibrarySourceMode.TRAKT)),
    t("trakt_library_source_trakt", {}, "Trakt")
  );
}

export function labelForTraktComments(enabled) {
  return enabled ? t("trakt_setting_on", {}, "On") : t("trakt_setting_off", {}, "Off");
}

export function formatTraktDuration(valueMs) {
  const totalSeconds = Math.max(0, Math.floor(Number(valueMs || 0) / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor(totalSeconds / 3600) % 24;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function renderTraktCountdownText(key, remainingMs, fallbackPrefix, attributeName) {
  const duration = formatTraktDuration(remainingMs);
  const text = t(key, [duration], `${fallbackPrefix} ${duration}`);
  const escapedDuration = escapeHtml(duration);
  return escapeHtml(text).replace(escapedDuration, `<span ${attributeName}>${escapedDuration}</span>`);
}

export function createTraktQrDataUrl(userCode) {
  if (!userCode || typeof document === "undefined") {
    return "";
  }
  if (typeof globalThis.qrcode !== "function") {
    return "";
  }
  try {
    const canvas = document.createElement("canvas");
    QrCodeGenerator.generate(canvas, `https://trakt.tv/activate/${encodeURIComponent(userCode)}`, 420);
    return canvas.toDataURL("image/png");
  } catch (error) {
    console.warn("Failed to generate Trakt QR", error);
    return "";
  }
}

export function labelForTmdbLanguage(language) {
  const normalized = normalizeTmdbLanguageCode(language);
  return translateOptionLabel(
    TMDB_LANGUAGE_OPTIONS.find((item) => String(item.id) === normalized),
    String(language || normalized || "en")
  );
}

export function labelForPlaybackLanguage(language) {
  return translateOptionLabel(
    PREFERRED_PLAYBACK_LANGUAGE_OPTIONS.find((item) => String(item.id) === String(language)),
    t("common.system")
  );
}

export function labelForDebridProvider(providerId) {
  const provider = DebridProviders.byId(providerId);
  return provider?.displayName || t("common.none", {}, "None");
}

export function labelForOption(options, value, fallback = "") {
  return translateOptionLabel(
    options.find((option) => String(option.id) === String(value)),
    fallback || String(value ?? "")
  );
}

export function sameDebridSortCriteria(left = [], right = []) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
    return false;
  }
  return left.every((criterion, index) => criterion?.key === right[index]?.key && criterion?.direction === right[index]?.direction);
}

export function debridSortProfileFor(criteria = []) {
  const normalized = Array.isArray(criteria) ? criteria : [];
  const legacyQuality = [
    { key: "RESOLUTION", direction: "DESC" },
    { key: "QUALITY", direction: "DESC" },
    { key: "SIZE", direction: "DESC" }
  ];
  if (!normalized.length) return "ORIGINAL";
  if (sameDebridSortCriteria(normalized, DEBRID_SORT_PROFILES.BEST_QUALITY) || sameDebridSortCriteria(normalized, legacyQuality)) {
    return "BEST_QUALITY";
  }
  if (sameDebridSortCriteria(normalized, DEBRID_SORT_PROFILES.LARGEST)) return "LARGEST";
  if (sameDebridSortCriteria(normalized, DEBRID_SORT_PROFILES.SMALLEST)) return "SMALLEST";
  if (
    normalized[0]?.key === "AUDIO_TAG" &&
    normalized[0]?.direction === "DESC" &&
    normalized[1]?.key === "AUDIO_CHANNEL" &&
    normalized[1]?.direction === "DESC"
  ) {
    return "AUDIO";
  }
  if (normalized[0]?.key === "LANGUAGE" && normalized[0]?.direction === "DESC") {
    return "LANGUAGE";
  }
  return "BEST_QUALITY";
}

export function debridSortProfileLabel(criteria = []) {
  return labelForOption(
    DEBRID_SORT_PROFILE_OPTIONS,
    debridSortProfileFor(criteria),
    t("debrid_stream_sort_best_quality", {}, "Best quality first")
  );
}

export function debridSelectionCountLabel(values = []) {
  const count = Array.isArray(values) ? values.length : 0;
  if (!count) {
    return t("debrid_selection_count_any", {}, "Any");
  }
  return t("debrid_selection_count_value", { count }, `${count} selected`);
}

export function debridSizeRangeId(preferences = {}) {
  const min = Math.max(0, Math.trunc(Number(preferences.sizeMinGb || 0)));
  const max = Math.max(0, Math.trunc(Number(preferences.sizeMaxGb || 0)));
  return `${min}:${max}`;
}

export function debridSizeRangeLabel(minGb = 0, maxGb = 0) {
  const min = Math.max(0, Math.trunc(Number(minGb || 0)));
  const max = Math.max(0, Math.trunc(Number(maxGb || 0)));
  if (min <= 0 && max <= 0) {
    return t("debrid_size_range_any", {}, "Any");
  }
  if (min <= 0) {
    return t("debrid_size_range_up_to", { count: max, max }, `Up to ${max} GB`);
  }
  if (max <= 0) {
    return t("debrid_size_range_min_plus", { count: min, min }, `${min} GB+`);
  }
  return t("debrid_size_range_min_max", { min, max }, `${min}-${max} GB`);
}

export function debridOptionList(items = []) {
  return items.map((item) => ({ id: item.id, label: item.label }));
}
