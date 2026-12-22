import { t } from "./playerScreenHelpers-02-language-code-aliases.js";

export function buildSkipIntervalLabel(interval = {}, { targetsPostCredits = false } = {}) {
  const type = String(interval?.type || "")
    .trim()
    .toLowerCase();
  if (type === "recap") {
    return t("skip_recap", {}, "Skip Recap");
  }
  if (type === "movie-credits") {
    return targetsPostCredits ? t("skip_to_post_credits", {}, "Skip to Post-Credits") : t("skip_movie_credits", {}, "Skip Movie Credits");
  }
  if (type === "outro" || type === "ed" || type === "mixed-ed") {
    return targetsPostCredits ? t("skip_to_post_credits", {}, "Skip to Post-Credits") : t("skip_outro", {}, "Skip Outro");
  }
  return t("skip_intro", {}, "Skip Intro");
}

export function getSkipIntervalKey(interval = null) {
  return interval ? `${interval.type}:${interval.startTime}:${interval.endTime}` : "";
}

export function stripQuotes(value) {
  const text = String(value || "").trim();
  if (text.startsWith('"') && text.endsWith('"')) {
    return text.slice(1, -1);
  }
  return text;
}

export function parseHlsAttributeList(value) {
  const raw = String(value || "");
  const attributes = {};
  const regex = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi;
  let match;
  while ((match = regex.exec(raw)) !== null) {
    const key = String(match[1] || "").toUpperCase();
    const attributeValue = stripQuotes(match[2] || "");
    if (!key) {
      continue;
    }
    attributes[key] = attributeValue;
  }
  return attributes;
}

export function resolveUrl(baseUrl, maybeRelativeUrl) {
  try {
    return new URL(String(maybeRelativeUrl || ""), String(baseUrl || "")).toString();
  } catch (_) {
    return String(maybeRelativeUrl || "");
  }
}

export function uniqueNonEmptyValues(values = []) {
  const seen = new Set();
  const unique = [];
  (values || []).forEach((value) => {
    const normalized = String(value || "").trim();
    if (!normalized || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    unique.push(normalized);
  });
  return unique;
}
