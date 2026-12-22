import { I18n } from "../../../i18n/index.js";

import { Environment } from "../../../platform/environment.js";

import { cleanDisplayText, MAX_PAUSE_OVERLAY_CAST } from "./playerScreenHelpers-02-language-code-aliases.js";

export function normalizeWebOsHtmlSubtitleText(value) {
  const text = String(value ?? "");
  // LG webOS renders U+2026 at the mid-line in the HTML subtitle overlay. Keep the
  // source cue unchanged and use the verified baseline-safe equivalent only here.
  return Environment.isWebOS() ? text.replace(/\u2026/g, "...") : text;
}

export function stableSubtitleTextKey(value = "") {
  const text = String(value ?? "");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeSubtitleRenderMode(value) {
  return String(value || "")
    .trim()
    .toLowerCase() === "html"
    ? "html"
    : "native";
}

export function capitalizeDisplayLabel(value) {
  const text = cleanDisplayText(value);
  if (!text) {
    return "";
  }
  const locale = typeof I18n.getLocale === "function" ? I18n.getLocale() : undefined;
  return `${text.charAt(0).toLocaleUpperCase(locale)}${text.slice(1)}`;
}

export function extractReleaseYear(value) {
  return String(value ?? "").match(/\b(19|20)\d{2}\b/)?.[0] || "";
}

export function normalizeComparableText(value) {
  return cleanDisplayText(value).toLowerCase().replace(/[_-]+/g, " ");
}

export function extractPauseOverlayCast(data = {}) {
  // Android: directors, writers and actors arrive as one list; a person credited more than once (a
  // director who also acts) keeps one chip, matched by TMDB id else by name, with the roles joined.
  const merged = new Map();
  const collections = [
    [data?.directors, "Director"],
    [data?.writers, "Writer"],
    [data?.castItems],
    [data?.castMembers],
    [data?.cast],
    [data?.credits?.cast]
  ];

  const pushEntry = (entry, forcedRole = "") => {
    if (!entry) {
      return;
    }
    const name =
      typeof entry === "string" ? cleanDisplayText(entry) : cleanDisplayText(entry?.name || entry?.fullName || entry?.actor || "");
    if (!name) {
      return;
    }
    const character = forcedRole || (typeof entry === "string" ? "" : cleanDisplayText(entry?.character || entry?.role || ""));
    const tmdbId = typeof entry === "string" ? null : (entry?.tmdbId ?? null);
    // Smart also reads plain cast names next to the people list, so a name matches across both.
    const nameKey = `name:${normalizeComparableText(name)}`;
    const key = tmdbId != null && tmdbId !== "" ? `tmdb:${tmdbId}` : nameKey;
    const existing = merged.get(key) || merged.get(nameKey);
    if (!existing) {
      const created = { name, character };
      merged.set(key, created);
      merged.set(nameKey, created);
      return;
    }
    const roles = [existing.character, character]
      .flatMap((role) => String(role || "").split(" / "))
      .map((role) => role.trim())
      .filter(Boolean)
      .filter((role, index, list) => list.findIndex((other) => other.toLowerCase() === role.toLowerCase()) === index);
    existing.character = roles.join(" / ");
  };

  collections.forEach(([collection, forcedRole]) => {
    if (!Array.isArray(collection)) {
      return;
    }
    collection.forEach((entry) => pushEntry(entry, forcedRole));
  });

  return Array.from(new Set(merged.values())).slice(0, MAX_PAUSE_OVERLAY_CAST);
}

export function pushUniqueText(target, value) {
  const text = cleanDisplayText(value);
  if (!text) {
    return;
  }
  const normalized = normalizeComparableText(text);
  if (target.some((entry) => normalizeComparableText(entry) === normalized)) {
    return;
  }
  target.push(text);
}

export function flattenTrackMetadata(value, into = []) {
  if (value === null || value === undefined) {
    return into;
  }
  if (Array.isArray(value)) {
    value.forEach((entry) => flattenTrackMetadata(entry, into));
    return into;
  }
  if (typeof value === "object") {
    Object.values(value).forEach((entry) => flattenTrackMetadata(entry, into));
    return into;
  }
  const text = cleanDisplayText(value);
  if (text) {
    into.push(text);
  }
  return into;
}

export function isGenericAudioTrackLabel(value) {
  const normalized = normalizeComparableText(value);
  return (
    normalized === "" ||
    /^audio\s*\d*$/.test(normalized) ||
    /^track\s*\d*$/.test(normalized) ||
    normalized === "soundhandler" ||
    normalized === "sound handler"
  );
}

export function isGenericSubtitleTrackLabel(value) {
  const normalized = normalizeComparableText(value);
  return /^subtitles?\s*\d*$/.test(normalized) || /^text\s*\d*$/.test(normalized);
}

export function getTrackMetadataStrings(track = {}) {
  const values = [];
  [
    track?.name,
    track?.label,
    track?.title,
    track?.language,
    track?.lang,
    track?.channels,
    track?.characteristics,
    track?.kind,
    track?.role,
    track?.accessibility,
    track?.forced,
    track?.isForced,
    track?.sdh,
    track?.isSdh,
    track?.is_sdh,
    track?.cc,
    track?.closedCaption,
    track?.closedCaptions,
    track?.closed_caption,
    track?.hearingImpaired,
    track?.hearing_impaired,
    track?.codec,
    track?.codecs,
    track?.audioCodec,
    track?.codecProfile,
    track?.profile,
    track?.codec_profile,
    track?.codec_id,
    track?.codec_name,
    track?.codec_tag_string,
    track?.mimeType,
    track?.mime_type,
    track?.sampleMimeType,
    track?.sample_mime_type,
    track?.format,
    track?.format_name,
    track?.format_long_name,
    track?.channelCount,
    track?.audioSampleRate,
    track?.sampleRate,
    track?.extraInfo,
    track?.attrs
  ].forEach((value) => flattenTrackMetadata(value, values));
  return values;
}

export function normalizeTrackCodecText(value) {
  return cleanDisplayText(value).toUpperCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

export function isTx3gSubtitleCodec(value) {
  const normalized = normalizeTrackCodecText(value);
  return ["TX3G", "MOV TEXT", "MPEG 4 TIMED TEXT", "MPEG-4 TIMED TEXT"].includes(normalized);
}

export function getTx3gSubtitleCodecValue(track = {}) {
  return (
    track?.codec ||
    track?.subtitleCodec ||
    track?.codec_name ||
    track?.codec_id ||
    track?.format ||
    track?.raw?.codec ||
    track?.raw?.codec_name ||
    track?.raw?.codec_id ||
    track?.raw?.format ||
    ""
  );
}

export function isTx3gSubtitleTrack(track = {}) {
  return isTx3gSubtitleCodec(getTx3gSubtitleCodecValue(track));
}

export function isSubRipSubtitleCodec(value) {
  const normalized = cleanDisplayText(value)
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  return ["subrip", "srt", "stext/utf8", "stext/srt", "text/utf8", "text/srt", "text/xsubrip", "application/xsubrip"].includes(normalized);
}

export const SUBTITLE_CODEC_DISPLAY_LABELS = new Map([
  ["application/pgs", "PGS"],
  ["hdmv/pgs", "PGS"],
  ["hdmvpgs", "PGS"],
  ["pgs", "PGS"],
  ["application/dvbsubs", "DVB"],
  ["application/dvbsubtitle", "DVB"],
  ["dvb", "DVB"],
  ["dvbsub", "DVB"],
  ["dvbsubs", "DVB"],
  ["application/ttml+xml", "TTML"],
  ["application/ttml", "TTML"],
  ["text/ttml", "TTML"],
  ["ttml", "TTML"],
  ["application/tx3g", "TX3G"],
  ["text/tx3g", "TX3G"],
  ["tx3g", "TX3G"],
  ["application/xvobsub", "VobSub"],
  ["vobsub", "VobSub"],
  ["application/xwebvtt", "VTT"],
  ["text/vtt", "VTT"],
  ["text/webvtt", "VTT"],
  ["vtt", "VTT"],
  ["webvtt", "VTT"]
]);
