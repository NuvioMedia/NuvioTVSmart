import { I18n } from "../../../i18n/index.js";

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

export function toTitleCase(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function normalizedCatalogType(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (normalized === "tv") {
    return "tv";
  }
  if (normalized === "show" || normalized === "shows") {
    return "series";
  }
  if (normalized === "movies") {
    return "movie";
  }
  if (["channel", "channels", "live", "tvchannel", "tvchannels"].includes(normalized)) {
    return "channel";
  }
  return normalized;
}

export function formatContentTypeLabel(type, fallback = "") {
  const normalized = normalizedCatalogType(type || fallback || "movie");
  const fallbackLabel = toTitleCase(type || fallback || "movie") || "Movie";
  if (normalized === "movie") {
    return I18n.t("type_movie", {}, { fallback: "Movie" });
  }
  if (normalized === "series") {
    return I18n.t("type_series", {}, { fallback: "Series" });
  }
  if (normalized === "tv") {
    return "TV";
  }
  if (normalized === "channel") {
    return I18n.t("stream_info_channels", {}, { fallback: "Channels" });
  }
  if (normalized === "anime") {
    return I18n.t("profile_avatar_category_anime", {}, { fallback: "Anime" });
  }
  return fallbackLabel;
}

// A name such as "Netflix Films" already states its type. \b only knows ASCII
// letters, so the character before the label is checked instead.
function endsWithLabel(text, label) {
  const lowerText = text.toLowerCase();
  const lowerLabel = label.toLowerCase();
  const before = lowerText.charAt(lowerText.length - lowerLabel.length - 1);
  return lowerText.endsWith(lowerLabel) && before === before.toUpperCase();
}

// The resume row of a media server mixes movies and series, so a type suffix
// would be wrong; its name carries the server name instead.
export function isMediaServerResumeRow(rowData) {
  return (
    String(rowData?.addonId || "").startsWith("media-server-") && rowData?.catalogId === "resume"
  );
}

export function formatCatalogRowTitle(catalogName, type, showTypeSuffix = true) {
  const rawBase = String(catalogName || "").trim();
  const base = rawBase ? rawBase.charAt(0).toUpperCase() + rawBase.slice(1) : "";
  const typeLabel = formatContentTypeLabel(type || "movie", "movie");
  if (!base) {
    return typeLabel;
  }
  if (!showTypeSuffix) {
    return base;
  }
  const normalized = normalizedCatalogType(type || "movie");
  const knownLabels = [typeLabel, toTitleCase(type) || typeLabel];
  if (normalized === "movie") {
    knownLabels.push(I18n.t("type_movies", {}, { fallback: "Movies" }));
  } else if (normalized === "series") {
    knownLabels.push(I18n.t("type_series_plural", {}, { fallback: "Series" }));
  }
  return knownLabels.some((label) => endsWithLabel(base, label)) ? base : `${base} - ${typeLabel}`;
}

export function prettyId(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "Untitled";
  }
  if (raw.includes(":")) {
    return raw.split(":").pop() || raw;
  }
  return raw;
}

export function firstNonEmpty(...values) {
  for (const value of values) {
    const normalized = String(value || "").trim();
    if (normalized) {
      return normalized;
    }
  }
  return "";
}

export function uniqueNonEmptyValues(values = []) {
  const seen = new Set();
  const result = [];
  values.forEach((value) => {
    const normalized = String(value || "").trim();
    if (!normalized || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    result.push(normalized);
  });
  return result;
}

export function limitTextToWordCount(value, maxWords = 0) {
  const text = String(value || "").trim();
  if (!text || !Number.isFinite(maxWords) || maxWords <= 0) {
    return { text, truncated: false };
  }
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return { text, truncated: false };
  }
  return {
    text: words.slice(0, maxWords).join(" "),
    truncated: true
  };
}

export function parseCssPx(value, fallback = 0) {
  const parsed = parseFloat(String(value || "").trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}
