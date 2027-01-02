import {
  audioTrackLabelConflictsWithCodec,
  formatAudioCodecName,
  getAuthoritativeAudioCodecValue,
  getAudioTrackLabelPrefix
} from "../../../core/player/audioTrackCodecMetadata.js";

import { buildClockFormatOptions, resolveSystemHour12 } from "../../../core/player/clockFormat.js";

import { calculateRemainingPlaybackMilliseconds } from "../../../core/player/playbackEndTime.js";

import { I18n } from "../../../i18n/index.js";

import {
  getTrackLanguageValue,
  normalizeTrackLanguageCode,
  inferTrackLanguageCodeFromText,
  getMeaningfulTrackLabel,
  getUsableAudioTrackLanguageValue,
  getAudioTrackLanguageLabel
} from "./playerScreenHelpers-05-normalize-track-language-code.js";
import {
  getTrackMetadataStrings,
  capitalizeDisplayLabel,
  normalizeComparableText,
  pushUniqueText
} from "./playerScreenHelpers-03-normalize-web-os-html-subtitle-text.js";
import { cleanDisplayText, audioLabel } from "./playerScreenHelpers-02-language-code-aliases.js";
import { CLOCK_FORMATTER_CACHE } from "./playerScreenHelpers-01-clock-formatter-cache.js";

export function detectTrackLanguageVariant(track = {}, language = getTrackLanguageValue(track)) {
  const normalizedLanguage = normalizeTrackLanguageCode(language) || inferTrackLanguageCodeFromText(language);
  if (!normalizedLanguage) {
    return "";
  }
  if (
    normalizedLanguage === "pt-br" ||
    normalizedLanguage === "es-419" ||
    normalizedLanguage === "zh-ca" ||
    normalizedLanguage === "sr-me"
  ) {
    return normalizedLanguage;
  }
  const baseLanguage = normalizedLanguage.split("-")[0];
  const haystack = ` ${getTrackMetadataStrings(track)
    .concat([track?.trackId, track?.id])
    .map((value) => cleanDisplayText(value).toLowerCase())
    .join(" ")} `;
  if (baseLanguage === "pt") {
    const hasBrazilian = ["pt-br", "pt_br", "pob", "brazilian", "brazil", "brasil", "brasileiro", " br", "(br)"].some((tag) =>
      haystack.includes(tag)
    );
    const hasEuropean = ["pt-pt", "pt_pt", "iberian", "european", "portugal", "europeu", " eu", "(eu)"].some((tag) =>
      haystack.includes(tag)
    );
    return hasBrazilian && !hasEuropean ? "pt-br" : "pt";
  }
  if (baseLanguage === "es") {
    const hasLatino = [
      "es-419",
      "es_419",
      "es-la",
      "es-lat",
      "latino",
      "latinoamerica",
      "latinoamericano",
      "latam",
      "lat am",
      "latin america"
    ].some((tag) => haystack.includes(tag));
    const hasCastilian = ["es-es", "es_es", "castilian", "castellano", "spain", "españa", "espana", "iberian"].some((tag) =>
      haystack.includes(tag)
    );
    return hasLatino && !hasCastilian ? "es-419" : "es";
  }
  return baseLanguage;
}

export function formatAudioChannelLayout(value) {
  const numericValue = Number(value);
  if (Number.isFinite(numericValue) && numericValue > 0) {
    if (numericValue === 1) return "Mono";
    if (numericValue === 2) return "Stereo";
    if (numericValue === 6) return "5.1";
    if (numericValue === 8) return "7.1";
    return `${numericValue}ch`;
  }

  const text = cleanDisplayText(value).toLowerCase();
  if (!text) {
    return "";
  }
  if (text.includes("mono") || text === "1" || text === "1.0") return "Mono";
  if (text.includes("stereo") || text === "2" || text === "2.0") return "Stereo";
  if (text.includes("5.1") || text === "6") return "5.1";
  if (text.includes("7.1") || text === "8") return "7.1";
  const numericMatch = text.match(/\b(\d{1,2})(?:ch| channels?)\b/) || text.match(/^(\d{1,2})$/);
  if (!numericMatch) {
    return "";
  }
  const channels = Number(numericMatch[1]);
  if (!Number.isFinite(channels) || channels <= 0) {
    return "";
  }
  if (channels === 1) return "Mono";
  if (channels === 2) return "Stereo";
  if (channels === 6) return "5.1";
  if (channels === 8) return "7.1";
  return `${channels}ch`;
}

function formatAudioChannelCount(value) {
  const text = cleanDisplayText(value);
  if (!text) {
    return "";
  }
  const numericValue = Number(text);
  if (Number.isInteger(numericValue) && numericValue > 0) {
    return `${numericValue} ch`;
  }
  if (text === "Mono") return "1 ch";
  if (text === "Stereo") return "2 ch";
  if (text === "5.1") return "6 ch";
  if (text === "7.1") return "8 ch";
  const numericMatch = text.match(/^(\d{1,2})(?:\s*ch)?$/i);
  return numericMatch ? `${Number(numericMatch[1])} ch` : text;
}

export function formatAudioTrackDisplay(track = {}, index = 0) {
  const rawLabel = getMeaningfulTrackLabel(track);
  const rawLanguage = cleanDisplayText(getUsableAudioTrackLanguageValue(track));
  const languageLabel = capitalizeDisplayLabel(getAudioTrackLanguageLabel(track));
  const rawLanguageLabel = capitalizeDisplayLabel(rawLanguage);
  const authoritativeCodecValue = getAuthoritativeAudioCodecValue(track);
  const codecName = formatAudioCodecName(authoritativeCodecValue || getTrackMetadataStrings(track).join(" "));
  const channelLayout = formatAudioChannelLayout(track?.channelCount || track?.channels);
  const sampleRate = Number(track?.sampleRate || track?.audioSampleRate || 0);
  const labelConflictsWithCodec = audioTrackLabelConflictsWithCodec(rawLabel, authoritativeCodecValue);
  const labelPrefix = labelConflictsWithCodec ? getAudioTrackLabelPrefix(rawLabel) : "";
  const baseName = labelPrefix || (labelConflictsWithCodec ? "" : rawLabel) || languageLabel || rawLanguageLabel || audioLabel(index);
  const suffix = [codecName, channelLayout].filter(Boolean).join(" ");
  const label = suffix ? `${baseName} (${suffix})` : baseName;
  const secondaryParts = [];
  if (languageLabel && normalizeComparableText(languageLabel) !== normalizeComparableText(baseName)) {
    pushUniqueText(secondaryParts, languageLabel);
  }
  if (Number.isFinite(sampleRate) && sampleRate > 0) {
    pushUniqueText(secondaryParts, `${Math.round(sampleRate / 1000)} kHz`);
  }
  const secondary = secondaryParts.join(" | ");
  // Android's audio card keeps the language on its own line and the codec,
  // channel count and sample rate together on the metadata line.
  const metadataParts = [];
  pushUniqueText(metadataParts, codecName);
  pushUniqueText(metadataParts, formatAudioChannelCount(track?.channelCount || track?.channels));
  if (Number.isFinite(sampleRate) && sampleRate > 0) {
    pushUniqueText(metadataParts, `${Math.round(sampleRate / 1000)} kHz`);
  }

  return { label, secondary, languageText: languageLabel, metadata: metadataParts.join(" | ") };
}

export function formatTime(secondsValue) {
  const total = Math.max(0, Math.floor(Number(secondsValue || 0)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatClock(date = new Date(), webOsLocaleInfo = null) {
  const locale = typeof I18n.getLocale === "function" ? I18n.getLocale() : undefined;
  const hour12 = resolveSystemHour12({
    tizenApi: typeof tizen !== "undefined" ? tizen : null,
    webOsLocaleInfo,
    intlApi: typeof Intl !== "undefined" ? Intl : null,
    locale
  });
  const localeKey = `${String(locale || "__default__")}:${String(hour12)}`;
  const options = buildClockFormatOptions(hour12);
  if (!CLOCK_FORMATTER_CACHE.has(localeKey)) {
    try {
      CLOCK_FORMATTER_CACHE.set(localeKey, new Intl.DateTimeFormat(locale || undefined, options));
    } catch (_) {
      CLOCK_FORMATTER_CACHE.set(localeKey, null);
    }
  }
  const formatter = CLOCK_FORMATTER_CACHE.get(localeKey);
  try {
    if (formatter?.format) {
      return formatter.format(date);
    }
    return date.toLocaleTimeString(locale || undefined, options);
  } catch (_) {
    return date.toLocaleTimeString(undefined, options);
  }
}

export function formatEndsAt(currentSeconds, durationSeconds, webOsLocaleInfo = null, playbackSpeed = 1) {
  const remainingMs = calculateRemainingPlaybackMilliseconds(currentSeconds, durationSeconds, playbackSpeed);
  if (remainingMs == null) {
    return "--:--";
  }
  const endDate = new Date(Date.now() + remainingMs);
  return formatClock(endDate, webOsLocaleInfo);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function hasExplicitSubtitleVerticalPosition(snapshot) {
  if (snapshot?.vertical) return true;
  const rawLine = snapshot?.line;
  if (rawLine == null || String(rawLine).trim().toLowerCase() === "auto") {
    return false;
  }
  const line = Number(rawLine);
  if (!Number.isFinite(line)) return false;
  // Android preserves top/middle placements, normalizing only bottom cues.
  return snapshot?.snapToLines === false ? line < 60 : line >= 0;
}
