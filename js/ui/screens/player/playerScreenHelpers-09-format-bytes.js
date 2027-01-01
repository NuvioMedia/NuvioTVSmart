import { renderStreamLabelBadges } from "../../components/streamLabelBadges.js";
import { normalizeImageUrl } from "../../../core/media/imageProxy.js";

import {
  getCachedAddonLogoDisplayUrl,
  hasFailedAddonLogo,
  normalizeAddonLogoUrl,
  requestAddonLogo
} from "../../../core/media/addonLogoCache.js";

import { StreamBadgeSettingsStore } from "../../../data/local/streamBadgeSettingsStore.js";

import { matchStreamBadges } from "../../../core/streams/streamBadgeRules.js";

import { I18n } from "../../../i18n/index.js";

import { Environment } from "../../../platform/environment.js";

import { normalizeSubtitleLanguageAlias } from "../../../core/player/subtitleLanguageAliases.js";

import { escapeHtml, escapeAttribute } from "./playerScreenHelpers-08-track-list-to-array.js";
import {
  t,
  cleanDisplayText,
  SUBTITLE_LANGUAGE_UNKNOWN_KEY,
  SUBTITLE_LANGUAGE_OFF_KEY
} from "./playerScreenHelpers-02-language-code-aliases.js";
import { clamp } from "./playerScreenHelpers-07-detect-track-language-variant.js";
import {
  inferTrackLanguageCodeFromText,
  normalizeTrackLanguageCode,
  normalizeLanguageNameText,
  getTrackLanguageLabel
} from "./playerScreenHelpers-05-normalize-track-language-code.js";
import { AUDIO_TRACK_LANGUAGE_KEY_BY_CODE } from "./playerScreenHelpers-01-clock-formatter-cache.js";

export function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let amount = bytes;
  let unitIndex = 0;
  while (amount >= 1024 && unitIndex < units.length - 1) {
    amount /= 1024;
    unitIndex += 1;
  }
  const precision = amount >= 10 || unitIndex === 0 ? 0 : 1;
  return `${amount.toFixed(precision)} ${units[unitIndex]}`;
}

export function formatBytesPerSecond(value) {
  const bytesPerSecond = Number(value || 0);
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return "";
  }
  if (bytesPerSecond >= 1_048_576) {
    return `${(bytesPerSecond / 1_048_576).toFixed(1)} MB/s`;
  }
  if (bytesPerSecond >= 1_024) {
    return `${Math.round(bytesPerSecond / 1_024)} KB/s`;
  }
  return `${Math.round(bytesPerSecond)} B/s`;
}

export function normalizeStreamBadgeChipColor(value = "") {
  const hex = String(value || "")
    .trim()
    .replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(hex)) {
    const cssColor = String(value || "").trim();
    return /^(transparent|rgba?\([\d\s,%.]+\))$/i.test(cssColor) ? cssColor : "";
  }
  if (hex.length === 6) {
    return `#${hex}`.toUpperCase();
  }
  const alpha = parseInt(hex.slice(0, 2), 16);
  const red = parseInt(hex.slice(2, 4), 16);
  const green = parseInt(hex.slice(4, 6), 16);
  const blue = parseInt(hex.slice(6, 8), 16);
  if (alpha >= 255) {
    return `#${hex.slice(2)}`.toUpperCase();
  }
  if (alpha <= 0) {
    return "transparent";
  }
  return `rgba(${red}, ${green}, ${blue}, ${(alpha / 255).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")})`;
}

export function renderPlayerImageBadgeChip(badge = {}) {
  const imageUrl = normalizeImageUrl(badge.imageURL);
  if (!imageUrl) {
    return "";
  }
  const backgroundColor = normalizeStreamBadgeChipColor(badge.tagColor);
  const outlineColor = normalizeStreamBadgeChipColor(badge.borderColor);
  const textColor = normalizeStreamBadgeChipColor(badge.textColor);
  const filled =
    String(badge.tagStyle || "")
      .trim()
      .toLowerCase() === "filled";
  const style = [
    filled && backgroundColor ? `background:${backgroundColor};` : "",
    outlineColor ? `border-color:${outlineColor};` : "",
    textColor ? `color:${textColor};` : ""
  ].join("");
  return `
    <span class="stream-route-stream-badge image${filled ? " filled" : ""}"${style ? ` style="${escapeHtml(style)}"` : ""}>
      <img src="${escapeAttribute(imageUrl)}" alt="${escapeAttribute(badge.name || "")}" loading="lazy" decoding="async" />
    </span>
  `;
}

export function getPlayerSourceLogoDisplayUrl(value = "", onSettled = null) {
  const logoUrl = normalizeAddonLogoUrl(value);
  if (!logoUrl || hasFailedAddonLogo(logoUrl)) {
    return "";
  }
  const cachedLogoUrl = getCachedAddonLogoDisplayUrl(logoUrl);
  if (cachedLogoUrl) {
    return cachedLogoUrl;
  }
  void requestAddonLogo(logoUrl, onSettled);
  if (Environment.isWebOS()) {
    return "";
  }
  return logoUrl;
}

export function renderPlayerSourceBadges(stream = {}, badgeSettings = StreamBadgeSettingsStore.snapshot()) {
  const matchedBadges = matchStreamBadges(stream, badgeSettings.rules);
  const labels = renderStreamLabelBadges(stream);
  const chips = labels ? [labels] : [];
  const sizeBytes = stream.behaviorHints?.videoSize;
  if (badgeSettings.showFileSizeBadges !== false && sizeBytes != null) {
    const label = formatBytes(sizeBytes);
    if (label) {
      chips.push(`<span class="stream-route-stream-badge size">${escapeHtml(t("streams_size", [label], `SIZE ${label}`))}</span>`);
    }
  }
  matchedBadges.slice(0, 8).forEach((badge) => {
    const chip = renderPlayerImageBadgeChip(badge);
    if (chip) {
      chips.push(chip);
    }
  });
  return chips.length
    ? `<div class="stream-route-card-badges player-source-badges" aria-label="${escapeHtml(t("settings_stream_badges_section", {}, "Fusion Style"))}">${chips.join("")}</div>`
    : "";
}

export function resolvePlayerSourceBadgePlacement(badgeSettings = StreamBadgeSettingsStore.snapshot()) {
  return String(badgeSettings.badgePlacement || "BOTTOM")
    .trim()
    .toUpperCase() === "TOP"
    ? "TOP"
    : "BOTTOM";
}

export function formatSubtitleDelay(delayMs = 0) {
  const seconds = Number(delayMs || 0) / 1000;
  return `${seconds >= 0 ? "+" : ""}${seconds.toFixed(3)}s`;
}

export function normalizeSubtitleFontSize(value = 120) {
  const parsed = Number(value ?? 120);
  if (!Number.isFinite(parsed)) {
    return 120;
  }
  return clamp(Math.round(parsed), 50, 200);
}

export function formatHtmlSubtitleFontSize(value = 120) {
  const scale = normalizeSubtitleFontSize(value) / 100;
  const documentRef = globalThis?.document;
  const viewportHeight = Number(
    globalThis?.innerHeight || documentRef?.documentElement?.clientHeight || documentRef?.body?.clientHeight || 0
  );
  const width = Number(globalThis?.innerWidth || documentRef?.documentElement?.clientWidth || 0);
  const height = width > viewportHeight ? Math.min(viewportHeight, (width * 9) / 16) : viewportHeight;
  const basePx = height > 0 ? height * 0.044 : 48;
  return `${Math.round(basePx * scale)}px`;
}

export function normalizeSubtitleLanguageKey(value) {
  const aliasCode = normalizeSubtitleLanguageAlias(value);
  const inferredCode = inferTrackLanguageCodeFromText(value);
  const normalizedCode = normalizeTrackLanguageCode(value);
  // Some providers expose `msa`/`ms` as the technical code while the human
  // label says Bahasa Indonesia. The text label wins for subtitle matching.
  const code = aliasCode || (normalizedCode?.split("-")[0] === "ms" && inferredCode === "id" ? "id" : normalizedCode || inferredCode);
  if (code) {
    return code;
  }
  const cleaned = cleanDisplayText(value);
  if (!normalizeLanguageNameText(cleaned)) {
    return SUBTITLE_LANGUAGE_UNKNOWN_KEY;
  }
  return cleaned ? cleaned.toLowerCase() : SUBTITLE_LANGUAGE_UNKNOWN_KEY;
}

export function extractSubtitleLanguageSetting(value, fallback = SUBTITLE_LANGUAGE_OFF_KEY) {
  if (value && typeof value === "object") {
    return extractSubtitleLanguageSetting(value.id ?? value.value ?? value.code ?? value.language ?? value.languageCode, fallback);
  }
  const code = cleanDisplayText(value);
  if (!code || code.toLowerCase() === "[object object]") {
    return fallback;
  }
  return code;
}

export function subtitleLanguageLabel(languageKey) {
  if (languageKey === SUBTITLE_LANGUAGE_OFF_KEY) {
    return t("subtitle_none", {}, "Off");
  }
  if (languageKey === SUBTITLE_LANGUAGE_UNKNOWN_KEY) {
    return t("common.unknown", {}, "Unknown");
  }
  const locale = typeof I18n.getLocale === "function" ? I18n.getLocale() : undefined;
  const normalizedCode = normalizeTrackLanguageCode(languageKey);
  // Cantonese is `zh-ca` on OpenSubtitles; Intl would read "CA" as Canada.
  if (normalizedCode === "zh-ca") {
    return `${t("common.chinese", {}, "Chinese")} (${t("common.cantonese", {}, "Cantonese")})`;
  }
  if (normalizedCode === "sr-me") {
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
        const name = cleanDisplayText(new Intl.DisplayNames([locale], { type: "language" }).of("sr-ME"));
        if (name) {
          return `${name.charAt(0).toLocaleUpperCase(locale)}${name.slice(1)}`;
        }
      }
    } catch (_) {
      // Fall through to the stable English label.
    }
    return "Serbian (Montenegro)";
  }
  if (normalizedCode === "pt-br" || normalizedCode === "es-419") {
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
        const displayName = cleanDisplayText(new Intl.DisplayNames([locale], { type: "language" }).of(normalizedCode));
        if (displayName) {
          return `${displayName.charAt(0).toLocaleUpperCase(locale)}${displayName.slice(1)}`;
        }
      }
    } catch (_) {
      // Older TV engines use the stable English fallback below.
    }
    return normalizedCode === "pt-br" ? "Portuguese (Brazil)" : "Spanish (Latin America)";
  }
  const baseCode = normalizedCode?.split("-")[0] || "";
  let label = "";
  if (baseCode) {
    label = getTrackLanguageLabel({ language: baseCode });
  }
  if (!label) {
    label = getTrackLanguageLabel({ language: languageKey });
  }
  if (!label && baseCode) {
    const baseLabelKey = AUDIO_TRACK_LANGUAGE_KEY_BY_CODE[baseCode];
    label = baseLabelKey ? t(baseLabelKey, {}, baseCode.toUpperCase()) : baseCode.toUpperCase();
  }
  if (!label) {
    label = String(languageKey || "").toUpperCase();
  }
  return label ? `${label.charAt(0).toLocaleUpperCase(locale)}${label.slice(1)}` : "";
}
