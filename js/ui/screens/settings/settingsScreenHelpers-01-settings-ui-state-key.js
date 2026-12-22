/* global __NUVIO_APP_VERSION__ */

import { I18n } from "../../../i18n/index.js";

import { formatSettingsVersionLabel } from "./settingsScreenHelpers-04-row-icons.js";

export const SETTINGS_UI_STATE_KEY = "settingsScreenUiState";

export const SETTINGS_RAIL_SCROLL_TARGET_RATIO = 0.42;

export const SETTINGS_RAIL_SCROLL_STIFFNESS = 180;

export const SETTINGS_RAIL_SCROLL_DAMPING_RATIO = 0.95;

export const SETTINGS_MARQUEE_VELOCITY_PX_PER_SECOND = 90;

export const CURRENT_APP_VERSION = typeof __NUVIO_APP_VERSION__ !== "undefined" ? __NUVIO_APP_VERSION__ : "0.0.0";

export const SETTINGS_VERSION_LABEL = formatSettingsVersionLabel(CURRENT_APP_VERSION);

export const PRIVACY_URL = "https://nuvio.tv/privacy-policy";

export function formatHalfStepSettingValue(value, suffix = "") {
  const rounded = Math.round(Number(value || 0) * 2) / 2;
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.0$/, "");
  return `${text}${suffix}`;
}

export const NEXT_EPISODE_THRESHOLD_MODE_OPTIONS = [
  { id: "PERCENTAGE", label: "Percentage" },
  { id: "MINUTES_BEFORE_END", label: "Minutes before end" }
];

export const NEXT_EPISODE_THRESHOLD_PERCENT_OPTIONS = [97, 97.5, 98, 98.5, 99, 99.5, 100].map((value) => ({
  id: value,
  label: `${formatHalfStepSettingValue(value, "")}%`
}));

export const NEXT_EPISODE_THRESHOLD_MINUTE_OPTIONS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((value) => ({
  id: value,
  label: `${formatHalfStepSettingValue(value, "")} min`
}));

export const STILL_WATCHING_THRESHOLD_OPTIONS = [2, 3, 4, 5, 6].map((value) => ({
  id: value,
  label: String(value)
}));

export const THEME_OPTIONS = [
  {
    id: "GOLD",
    labelKey: "settings.appearance.themes.gold",
    color: "#e8a91c",
    onColor: "#111111"
  },
  {
    id: "JADE",
    labelKey: "settings.appearance.themes.jade",
    color: "#22d37c",
    onColor: "#111111"
  },
  {
    id: "ROSE_GOLD",
    labelKey: "settings.appearance.themes.roseGold",
    color: "#ec70a9",
    onColor: "#111111"
  },
  {
    id: "ARCTIC_BLUE",
    labelKey: "settings.appearance.themes.arcticBlue",
    color: "#3185f5",
    onColor: "#ffffff"
  },
  {
    id: "GRAPHITE",
    labelKey: "settings.appearance.themes.graphite",
    color: "#aab2be",
    onColor: "#111111"
  },
  {
    id: "CUSTOM",
    labelKey: "settings.appearance.themes.custom",
    color: "#ec70a9",
    onColor: "#111111"
  },
  {
    id: "WHITE",
    labelKey: "settings.appearance.themes.white",
    color: "#f5f5f5",
    onColor: "#111111"
  },
  {
    id: "CRIMSON",
    labelKey: "settings.appearance.themes.crimson",
    color: "#e53935",
    onColor: "#ffffff"
  },
  {
    id: "OCEAN",
    labelKey: "settings.appearance.themes.ocean",
    color: "#1e88e5",
    onColor: "#ffffff"
  },
  {
    id: "VIOLET",
    labelKey: "settings.appearance.themes.violet",
    color: "#8e24aa",
    onColor: "#ffffff"
  },
  {
    id: "EMERALD",
    labelKey: "settings.appearance.themes.emerald",
    color: "#43a047",
    onColor: "#ffffff"
  },
  {
    id: "AMBER",
    labelKey: "settings.appearance.themes.amber",
    color: "#fb8c00",
    onColor: "#ffffff"
  },
  { id: "ROSE", labelKey: "settings.appearance.themes.rose", color: "#d81b60", onColor: "#ffffff" }
];

export const FONT_OPTIONS = [
  { id: "INTER", label: "Inter" },
  { id: "DM_SANS", label: "DM Sans" },
  { id: "OPEN_SANS", label: "Open Sans" }
];

export const APP_LANGUAGE_NATIVE_LABELS = {
  ar: "Arabic",
  bg: "Bulgarian",
  bn: "Bangla",
  bs: "Bosnian",
  cs: "Cestina",
  da: "Dansk",
  de: "Deutsch",
  en: "English",
  el: "Greek",
  es: "Espanol",
  "es-419": "Espanol (Latinoamerica)",
  fr: "Francais",
  he: "Hebrew",
  hi: "Hindi",
  hr: "Hrvatski",
  hu: "Magyar",
  id: "Bahasa Indonesia",
  it: "Italiano",
  ja: "Japanese",
  lt: "Lietuviu",
  nl: "Nederlands",
  no: "Norsk",
  pl: "Polski",
  "pt-br": "Portugues (Brasil)",
  "pt-pt": "Portugues (Portugal)",
  ro: "Romana",
  ru: "Russian",
  sk: "Slovencina",
  sl: "Slovenscina",
  "sr-latn": "Srpski (latinica)",
  sv: "Svenska",
  ta: "Tamil",
  tr: "Turkce",
  uk: "Ukrainian",
  vi: "Tieng Viet",
  "zh-cn": "Chinese (Simplified)",
  "zh-tw": "Chinese (Traditional)"
};

export function appLanguageOptionLabel(localeId) {
  const normalized = String(localeId || "")
    .trim()
    .toLowerCase();
  if (!normalized) {
    return "System Default";
  }
  return APP_LANGUAGE_NATIVE_LABELS[normalized] || normalized.toUpperCase();
}

export const LANGUAGE_OPTIONS = [
  { id: null, labelKey: "common.systemDefault" },
  ...I18n.getSupportedLocales()
    .map((localeId) => ({
      id: localeId,
      label: appLanguageOptionLabel(localeId)
    }))
    .sort((left, right) => String(left.label || "").localeCompare(String(right.label || "")))
];
