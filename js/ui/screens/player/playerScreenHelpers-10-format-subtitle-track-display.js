import { Environment } from "../../../platform/environment.js";

import { getSubtitleEntryLanguageSource, getTrackDescriptorLabels } from "./playerScreenHelpers-06-get-track-flag-candidates.js";
import { normalizeSubtitleLanguageKey, subtitleLanguageLabel } from "./playerScreenHelpers-09-format-bytes.js";
import { pushUniqueText, normalizeComparableText } from "./playerScreenHelpers-03-normalize-web-os-html-subtitle-text.js";
import { getSubtitleCodecDisplayLabel } from "./playerScreenHelpers-04-format-subtitle-codec-label.js";
import {
  getMeaningfulTrackLabel,
  getTrackLanguageValue,
  normalizeTrackLanguageCode,
  inferTrackLanguageCodeFromText
} from "./playerScreenHelpers-05-normalize-track-language-code.js";
import { SUBTITLE_LANGUAGE_UNKNOWN_KEY, subtitleLabel, cleanDisplayText } from "./playerScreenHelpers-02-language-code-aliases.js";

export function formatSubtitleTrackDisplay(track = {}, index = 0) {
  const languageSource = getSubtitleEntryLanguageSource(track);
  const languageKey = normalizeSubtitleLanguageKey(languageSource);
  const languageLabel = subtitleLanguageLabel(languageKey);
  const descriptors = getTrackDescriptorLabels(track).filter((detail) => !isSubtitleLanguageOnlyDetail(detail, languageLabel, languageKey));
  pushUniqueText(descriptors, getSubtitleCodecDisplayLabel(track));
  const rawLabel = getMeaningfulTrackLabel(track);
  const label = languageKey !== SUBTITLE_LANGUAGE_UNKNOWN_KEY && languageLabel ? languageLabel : rawLabel || subtitleLabel(index);

  return {
    label,
    language: getTrackLanguageValue(track) || languageSource,
    secondary: descriptors.join(" · "),
    languageKey,
    languageLabel
  };
}

export function isSubtitleLanguageOnlyDetail(value, languageLabel = "", languageKey = "") {
  const text = cleanDisplayText(value);
  if (!text) {
    return true;
  }
  const comparable = normalizeComparableText(text);
  const labelComparable = normalizeComparableText(languageLabel);
  if (labelComparable && comparable === labelComparable) {
    return true;
  }

  const normalizedDetailCode = normalizeTrackLanguageCode(text) || inferTrackLanguageCodeFromText(text);
  const normalizedLanguageCode = normalizeTrackLanguageCode(languageKey) || inferTrackLanguageCodeFromText(languageKey);
  if (normalizedDetailCode && normalizedLanguageCode) {
    return normalizedDetailCode === normalizedLanguageCode || normalizedDetailCode.split("-")[0] === normalizedLanguageCode.split("-")[0];
  }

  const inferredKey = normalizeSubtitleLanguageKey(text);
  if (normalizedLanguageCode && inferredKey && inferredKey !== SUBTITLE_LANGUAGE_UNKNOWN_KEY) {
    return inferredKey === normalizedLanguageCode || inferredKey.split("-")[0] === normalizedLanguageCode.split("-")[0];
  }
  return false;
}

export function styleChipLabel(value = "") {
  return String(value || "")
    .replace(/^#/, "")
    .toUpperCase();
}

export function createTrackDialogCache() {
  return {
    subtitleOptions: null,
    subtitleLanguageRail: null,
    subtitleOptionsByLanguage: new Map(),
    audioEntries: null,
    embeddedAudioByNativeIndex: null,
    embeddedAudioByEmbeddedIndex: null,
    embeddedSubtitleByNativeIndex: null,
    embeddedSubtitleByEmbeddedIndex: null
  };
}

export function createSubtitleOptionVirtualState() {
  return {
    languageKey: "",
    keys: [],
    measuredExtents: new Map(),
    model: null,
    window: null,
    scrollTop: 0,
    initialized: false
  };
}

export function dbToGain(db = 0) {
  return Math.pow(10, Number(db || 0) / 20);
}

export function supportsTvWebAudioAmplification() {
  return !Environment.isTv();
}

export function isMagnetUrl(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .startsWith("magnet:");
}

export function directPlaybackUrl(value = "") {
  const url = String(value || "").trim();
  return url && !isMagnetUrl(url) ? url : "";
}

export function streamDirectPlaybackUrl(stream = {}) {
  return directPlaybackUrl(stream?.url) || directPlaybackUrl(stream?.externalUrl);
}

export function streamDebridIdentity(item = {}) {
  const resolve = item.clientResolve || item.raw?.clientResolve || {};
  const behaviorHints = item.behaviorHints || item.raw?.behaviorHints || {};
  const infoHash = item.infoHash || item.raw?.infoHash || resolve.infoHash || "";
  const magnetUri = resolve.magnetUri || (isMagnetUrl(item.url) ? item.url : "") || (isMagnetUrl(item.externalUrl) ? item.externalUrl : "");
  const hasDebridMarker = Boolean(
    item.clientResolve || item.raw?.clientResolve || item.debridCacheStatus || item.raw?.debridCacheStatus || infoHash || magnetUri
  );
  if (!hasDebridMarker) {
    return "";
  }
  const locator = infoHash || magnetUri || item.url || item.externalUrl || item.ytId || "";
  if (!locator) {
    return "";
  }
  return [
    String(item.addonName || "Addon"),
    String(resolve.service || item.debridCacheStatus?.providerId || item.raw?.debridCacheStatus?.providerId || ""),
    String(locator),
    String(resolve.fileIdx ?? item.fileIdx ?? item.raw?.fileIdx ?? ""),
    String(behaviorHints.filename || resolve.filename || ""),
    String(resolve.torrentName || "")
  ].join("::");
}

export function streamMergeKey(item = {}) {
  const debridIdentity = streamDebridIdentity(item);
  if (debridIdentity) {
    return `debrid::${debridIdentity}`;
  }
  // A media server stream carries no url. It is resolved at play time from the
  // connection, so identify it by what it is resolved from.
  const mediaServer = (item.clientResolve || item.raw?.clientResolve)?.mediaServer;
  if (mediaServer) {
    return `server::${mediaServer.connectionId}::${mediaServer.itemId}::${mediaServer.mediaSourceId}`;
  }
  // Built-in Usenet releases have no URL until played: the NZB URL identifies them.
  const nzbUrl = item.nzbUrl || item.raw?.nzbUrl || "";
  if (!item.url && !item.externalUrl && !item.ytId && nzbUrl) {
    return ["usenet", String(item.addonName || "Usenet"), nzbUrl].join("::");
  }
  const locator = item.url || item.externalUrl || item.ytId || "";
  if (!locator) {
    return "";
  }
  return [
    String(item.addonName || "Addon"),
    String(locator),
    String(item.sourceType || ""),
    String(item.fileIdx ?? ""),
    String(item.behaviorHints?.filename || "")
  ].join("::");
}

export function mergeStreamItem(previous = {}, next = {}) {
  const behaviorHints = {
    ...(previous.behaviorHints || {}),
    ...(next.behaviorHints || {})
  };
  return {
    ...previous,
    ...next,
    id: previous.id || next.id,
    url: next.url || previous.url || "",
    externalUrl: next.externalUrl || previous.externalUrl || null,
    ytId: next.ytId || previous.ytId || null,
    behaviorHints: Object.keys(behaviorHints).length ? behaviorHints : null,
    subtitles: Array.isArray(next.subtitles) && next.subtitles.length ? next.subtitles : previous.subtitles,
    sources: Array.isArray(next.sources) && next.sources.length ? next.sources : previous.sources,
    nzbUrl: next.nzbUrl || previous.nzbUrl || null,
    servers: Array.isArray(next.servers) && next.servers.length ? next.servers : previous.servers,
    builtInUsenet: Boolean(next.builtInUsenet || previous.builtInUsenet),
    usenetSeason: next.usenetSeason ?? previous.usenetSeason ?? null,
    usenetEpisode: next.usenetEpisode ?? previous.usenetEpisode ?? null,
    fileMustInclude: next.fileMustInclude || previous.fileMustInclude || null,
    fileIdx: next.fileIdx ?? previous.fileIdx ?? null
  };
}
