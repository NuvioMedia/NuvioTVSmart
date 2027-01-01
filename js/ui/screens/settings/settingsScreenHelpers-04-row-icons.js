import { TizenCapabilities } from "../../../platform/tizen/tizenCapabilities.js";

import { I18n } from "../../../i18n/index.js";

import { SECTION_ICONS } from "./settingsScreenHelpers-03-clamp-subtitle-text-opacity.js";

import { syncLayoutPreviewMetrics } from "../../components/layoutPreview.js";

export { renderLayoutPreviewMarkup, setLayoutPreviewMetric, syncLayoutPreviewMetrics } from "../../components/layoutPreview.js";

/** Material icons that Android mirrors (Icons.AutoMirrored). */
export const DIRECTIONAL_ICONS = new Set(["playlist_play", "view_list", "view_sidebar", "volume_up"]);

export const ROW_ICONS = {
  external: '<path d="M14 3h7v7h-2V6.41l-9.29 9.3-1.42-1.42 9.3-9.29H14z"></path><path d="M5 5h7v2H7v10h10v-5h2v7H5z"></path>',
  chevron: '<path d="m9 6 6 6-6 6"></path>',
  expand: '<path d="m7 10 5 5 5-5"></path>',
  qr: '<path d="M3 3h7v7H3zm2 2v3h3V5zm6-2h2v2h-2zm3 0h7v7h-7zm2 2v3h3V5zM3 14h7v7H3zm2 2v3h3v-3zm8-1h2v2h-2zm2 2h2v2h-2zm-4 0h2v2h-2zm8-3h2v2h-2zm-6 6h2v2h-2zm3-3h5v5h-5zm2 2v1h1v-1z"></path>',
  phone: '<path d="M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 3v13h10V5zm4 15h2v1h-2z"></path>',
  plus: '<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"></path>',
  back: '<path d="m15 6-6 6 6 6"></path>',
  check: '<path d="m5 13 4 4L19 7"></path>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4"></path><path d="M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"></path>',
  trash:
    '<path d="M4 7h16"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M6 7l1 12h10l1-12"></path><path d="M9 7V4h6v3"></path>',
  plugins:
    '<path d="m11 17-5-5.28 1.4-1.42 3.6 3.8L17.6 7.5 19 8.92 11 17zM12 22q-2.075 0-3.9-.788t-3.175-2.137Q3.6 17.725 2.8 15.9T2 12q0-2.075.788-3.9t2.137-3.175Q6.275 3.6 8.1 2.8T12 2q2.075 0 3.9.788t3.175 2.137Q20.4 6.275 21.2 8.1T22 12q0 2.075-.788 3.9t-2.137 3.175Q17.725 20.4 15.9 21.2T12 22z"></path>'
};

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function formatSettingsVersionLabel(value) {
  const normalized = String(value || "").trim();
  const shortMatch = normalized.match(/^(\d+\.\d+)\.0$/);
  if (shortMatch) {
    return shortMatch[1];
  }
  return normalized || "0.0.0";
}

export function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

export function arePluginsSupported() {
  return TizenCapabilities.canUsePlugins();
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function escapeAttribute(value) {
  return escapeHtml(value).replace(/'/g, "&#39;");
}

export function renderLayoutPreviewPlaceholderMarkup() {
  return `
    <span class="settings-layout-preview-placeholder" aria-hidden="true">
      <span class="settings-layout-placeholder-line is-short"></span>
      <span class="settings-layout-placeholder-panel"></span>
      <span class="settings-layout-placeholder-bars">
        <span class="settings-layout-placeholder-line"></span>
        <span class="settings-layout-placeholder-line"></span>
        <span class="settings-layout-placeholder-line"></span>
      </span>
    </span>
  `;
}

export function syncLayoutPreviewMetricsSoon(root) {
  if (!root) return;
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => syncLayoutPreviewMetrics(root));
    return;
  }
  syncLayoutPreviewMetrics(root);
}

export function iconSvg(path, className = "settings-inline-icon", viewBox = "0 0 24 24") {
  const directional = [ROW_ICONS.chevron, ROW_ICONS.external, ROW_ICONS.back].includes(path);
  return `<svg class="${className}${directional ? " icon-directional" : ""}" viewBox="${viewBox}" aria-hidden="true" focusable="false">${path}</svg>`;
}

export function translateOptionLabel(option, fallback = "") {
  if (!option) {
    return fallback;
  }
  if (option.labelKey) {
    return t(option.labelKey, option.labelParams || {}, option.label || fallback);
  }
  return String(option.label || fallback);
}

export function translateOptionCaption(option, fallback = "") {
  if (!option) {
    return fallback;
  }
  if (option.captionKey) {
    return t(option.captionKey, option.captionParams || {}, option.caption || fallback);
  }
  return String(option.caption || fallback);
}

export function translateSectionCopy(section) {
  if (!section) {
    return { label: "", subtitle: "" };
  }
  return {
    label: section.labelKey ? t(section.labelKey, section.labelParams || {}, section.label || "") : String(section.label || ""),
    subtitle: section.subtitleKey
      ? t(section.subtitleKey, section.subtitleParams || {}, section.subtitle || "")
      : String(section.subtitle || "")
  };
}

export function renderSectionNavIcon(sectionId) {
  if (sectionId === "trakt") {
    return '<span class="settings-nav-icon settings-nav-icon-material material-icons" aria-hidden="true">sync</span>';
  }
  if (sectionId === "playback") {
    return iconSvg(
      '<path d="M8 6.82v10.36c0 .79.87 1.27 1.54.84l8.14-5.18c.62-.39.62-1.29 0-1.69L9.54 5.98C8.87 5.55 8 6.03 8 6.82z"></path>',
      "settings-nav-icon settings-nav-icon-svg"
    );
  }
  const iconName = SECTION_ICONS[sectionId] || "settings";
  return `<span class="settings-nav-icon settings-nav-icon-material material-icons" aria-hidden="true">${iconName}</span>`;
}
