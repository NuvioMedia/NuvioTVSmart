import { I18n } from "../../../i18n/index.js";

import { normalizeHbsLanguageAlias } from "../../../core/player/subtitleLanguageAliases.js";

import { cleanDisplayText, LANGUAGE_CODE_ALIASES, LANGUAGE_NAME_ALIASES, t } from "./playerScreenHelpers-02-language-code-aliases.js";
import {
  normalizeComparableText,
  getTrackMetadataStrings,
  isGenericAudioTrackLabel,
  isGenericSubtitleTrackLabel
} from "./playerScreenHelpers-03-normalize-web-os-html-subtitle-text.js";
import { detectTrackLanguageVariant } from "./playerScreenHelpers-07-detect-track-language-variant.js";
import {
  LANGUAGE_DISPLAY_OVERRIDES,
  LANGUAGE_DISPLAY_NAME_CACHE,
  AUDIO_TRACK_LANGUAGE_KEY_BY_CODE
} from "./playerScreenHelpers-01-clock-formatter-cache.js";

export function normalizeTrackLanguageCode(value) {
  const raw = cleanDisplayText(value).toLowerCase();
  if (!raw || raw === "unknown") {
    return "";
  }
  const hbsLanguage = normalizeHbsLanguageAlias(raw, LANGUAGE_CODE_ALIASES);
  if (hbsLanguage) return hbsLanguage;
  if (!/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(raw)) {
    return "";
  }
  const parts = raw.split(/[-_]/);
  const base = LANGUAGE_CODE_ALIASES[parts[0]] ?? parts[0];
  if (!base) {
    return "";
  }
  return [base, ...parts.slice(1)].join("-");
}

export function resolveRouteContentLanguage(params = {}) {
  return (
    [params?.contentLanguage, params?.originalLanguage, params?.original_language]
      .map((value) => normalizeTrackLanguageCode(value))
      .find(Boolean) || ""
  );
}

export function normalizeLanguageNameText(value) {
  const comparable = normalizeComparableText(value);
  const asciiComparable = typeof comparable.normalize === "function" ? comparable.normalize("NFD") : comparable;
  return asciiComparable
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(
      /\b(forced|force|forc|forzato|forzata|forzati|forzate|subtitle|subtitles|sub|sdh|cc|closed|captions?|full|normal|default|signs?|songs?|foreign|only)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

// Every track refresh asks for the same few names once per track, and each miss
// scans the whole alias table: seconds of work on old TVs (#472).
const LANGUAGE_TEXT_CACHE_MAX_ENTRIES = 1000;
const LANGUAGE_NAME_ALIASES_BY_LENGTH = Object.entries(LANGUAGE_NAME_ALIASES).sort((left, right) => right[0].length - left[0].length);

function cacheByText(infer) {
  const cache = new Map();
  return (value) => {
    const key = String(value ?? "");
    if (!cache.has(key)) {
      if (cache.size >= LANGUAGE_TEXT_CACHE_MAX_ENTRIES) cache.clear();
      cache.set(key, infer(value));
    }
    return cache.get(key);
  };
}

export const inferTrackLanguageCodeFromText = cacheByText((value) => {
  const normalized = normalizeLanguageNameText(value);
  if (!normalized) {
    return "";
  }
  const padded = ` ${normalized} `;
  const match = LANGUAGE_NAME_ALIASES_BY_LENGTH.find(([name]) => padded.includes(` ${name} `));
  return match?.[1] || "";
});

export const inferUniqueTrackLanguageCodeFromText = cacheByText((value) => {
  const normalized = normalizeLanguageNameText(value);
  if (!normalized) {
    return "";
  }
  const padded = ` ${normalized} `;
  const matchedCodes = new Set();
  LANGUAGE_NAME_ALIASES_BY_LENGTH.forEach(([name, code]) => {
    if (padded.includes(` ${name} `)) {
      matchedCodes.add(code);
    }
  });
  if (matchedCodes.size === 1) {
    return Array.from(matchedCodes)[0];
  }
  // A regional alias also contains its generic language name (for example,
  // "Brazilian Portuguese" matches both pt-BR and pt). That is refinement,
  // not ambiguity: keep the single regional variant.
  const regionalCodes = Array.from(matchedCodes).filter((code) => code.includes("-"));
  if (
    regionalCodes.length === 1 &&
    Array.from(matchedCodes).every((code) => code === regionalCodes[0] || code === regionalCodes[0].split("-")[0])
  ) {
    return regionalCodes[0];
  }
  return "";
});

export function getTrackLanguageValue(track = {}) {
  const candidates = [track?.language, track?.lang, track?.track_lang, track?.extraInfo?.track_lang, track?.extraInfo?.language].map(
    (value) => cleanDisplayText(value)
  );
  const knownLanguage = candidates.find((value) => {
    const code = normalizeTrackLanguageCode(value) || inferTrackLanguageCodeFromText(value);
    const baseCode = String(code || "").split("-")[0];
    return Boolean(code) && !["und", "unk", "zxx"].includes(baseCode);
  });
  return knownLanguage || candidates.find((value) => value) || "";
}

export function isUnknownAudioTrackLanguageValue(value) {
  const normalized = cleanDisplayText(value).toLowerCase().replace(/_/g, "-");
  if (!normalized) {
    return false;
  }
  const normalizedCode = normalizeTrackLanguageCode(normalized);
  const baseCode = String(normalizedCode || "").split("-")[0];
  return ["und", "unk", "zxx"].includes(baseCode) || ["unknown", "unknown language", "undetermined", "undefined"].includes(normalized);
}

export function getUsableAudioTrackLanguageValue(track = {}) {
  const value = getTrackLanguageValue(track);
  return isUnknownAudioTrackLanguageValue(value) ? "" : value;
}

export function inferAudioTrackDisplayLanguageCode(track = {}, entry = {}) {
  const candidates = [track?.name, track?.label, track?.title, entry?.label];
  for (const candidate of candidates) {
    const inferredCode = inferUniqueTrackLanguageCodeFromText(candidate);
    if (inferredCode) {
      return inferredCode;
    }
  }
  return "";
}

export function inferAudioTrackLanguageKey(track = {}, entry = {}) {
  const explicit = detectTrackLanguageVariant(track, getUsableAudioTrackLanguageValue(track));
  const displayCode = inferAudioTrackDisplayLanguageCode(track, entry);
  if (displayCode) {
    if (!explicit) {
      return displayCode;
    }
    const explicitBase = explicit.split("-")[0];
    const displayBase = displayCode.split("-")[0];
    if (explicitBase === displayBase) {
      if (!explicit.includes("-") && displayCode.includes("-")) {
        return displayCode;
      }
      return explicit;
    }
    return explicit;
  }
  if (explicit) {
    return explicit;
  }

  const candidates = [track?.name, track?.label, track?.title, entry?.label, entry?.secondary, ...getTrackMetadataStrings(track)];
  for (const candidate of candidates) {
    const normalizedCode = normalizeTrackLanguageCode(candidate);
    if (normalizedCode && !isUnknownAudioTrackLanguageValue(normalizedCode)) {
      return normalizedCode;
    }
    const inferredCode = inferTrackLanguageCodeFromText(candidate);
    if (inferredCode) {
      return inferredCode;
    }
  }
  return "";
}

export function getAudioTrackLanguageLabel(track = {}, entry = {}) {
  const languageKey = inferAudioTrackLanguageKey(track, entry);
  return languageKey && !isUnknownAudioTrackLanguageValue(languageKey) ? getTrackLanguageLabel({ language: languageKey }) : "";
}

export function getTrackLanguageLabel(track = {}) {
  const rawLanguage = cleanDisplayText(getTrackLanguageValue(track));
  if (!rawLanguage) {
    return "";
  }

  const normalizedCode = normalizeTrackLanguageCode(rawLanguage);
  const displayCode = normalizedCode ? normalizedCode.split("-")[0] : "";
  const displayOverride = LANGUAGE_DISPLAY_OVERRIDES[rawLanguage.toLowerCase()] || LANGUAGE_DISPLAY_OVERRIDES[displayCode];
  if (displayOverride) {
    return displayOverride;
  }
  const locale = typeof I18n.getLocale === "function" ? I18n.getLocale() : "en";
  if (displayCode) {
    const cacheKey = `${locale}::${displayCode}`;
    if (!LANGUAGE_DISPLAY_NAME_CACHE.has(cacheKey)) {
      let displayName = "";
      try {
        if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
          const formatter = new Intl.DisplayNames([locale], { type: "language" });
          displayName = cleanDisplayText(formatter.of(displayCode));
        }
      } catch (_) {
        displayName = "";
      }
      if (!displayName) {
        const fallbackKey = AUDIO_TRACK_LANGUAGE_KEY_BY_CODE[displayCode];
        displayName = fallbackKey ? t(fallbackKey, {}, rawLanguage.toUpperCase()) : rawLanguage.toUpperCase();
      }
      LANGUAGE_DISPLAY_NAME_CACHE.set(cacheKey, displayName);
    }
    return LANGUAGE_DISPLAY_NAME_CACHE.get(cacheKey) || "";
  }

  return rawLanguage;
}

export function getMeaningfulTrackLabel(track = {}) {
  const candidates = [track?.name, track?.label, track?.title];
  for (const candidate of candidates) {
    const text = cleanDisplayText(candidate);
    if (!text || isGenericAudioTrackLabel(text) || isGenericSubtitleTrackLabel(text)) {
      continue;
    }
    if (normalizeTrackLanguageCode(text)) {
      continue;
    }
    return text;
  }
  return "";
}

export function isTruthyTrackFlag(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value === 1;
  }
  const text = cleanDisplayText(value).toLowerCase();
  return text === "1" || text === "true" || text === "yes" || text === "y";
}
