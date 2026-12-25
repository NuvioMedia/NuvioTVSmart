import { filenameMatches } from "./filenameEpisodeMatcher.js";
import { indexOfPluginBingeMatch } from "./pluginBingeGroup.js";
import { needsMissingHevcDecoder } from "./missingHevcDecoder.js";
import { canResolveMediaServerStream } from "../../data/mediaserver/mediaServerRepository.js";
// Auto stream selection, ported from the Android TV app's StreamAutoPlaySelector
// and StreamAutoPlayPolicy so the two clients behave the same. Given the list of
// streams shown in the picker and the user's auto-play settings, it returns the
// stream that should play automatically, or null to leave the picker open.

export const STREAM_AUTO_PLAY_MODE = {
  MANUAL: "MANUAL",
  FIRST_STREAM: "FIRST_STREAM",
  REGEX_MATCH: "REGEX_MATCH"
};

export const STREAM_AUTO_PLAY_SOURCE = {
  ALL_SOURCES: "ALL_SOURCES",
  INSTALLED_ADDONS_ONLY: "INSTALLED_ADDONS_ONLY",
  ENABLED_PLUGINS_ONLY: "ENABLED_PLUGINS_ONLY"
};

function normalizeMode(value) {
  const mode = String(value || "")
    .trim()
    .toUpperCase();
  return STREAM_AUTO_PLAY_MODE[mode] ? mode : STREAM_AUTO_PLAY_MODE.MANUAL;
}

function normalizeSource(value) {
  const source = String(value || "")
    .trim()
    .toUpperCase();
  return STREAM_AUTO_PLAY_SOURCE[source] ? source : STREAM_AUTO_PLAY_SOURCE.ALL_SOURCES;
}

// Android (Kotlin) accepts leading inline flags such as the "(?is)" of its
// "No Remux/HDR" preset; JS RegExp does not, so they become constructor flags.
export function compileAutoPlayRegex(regexPattern) {
  let pattern = String(regexPattern || "").trim();
  let flags = "i";
  const inline = /^\(\?([imsx]+)\)/.exec(pattern);
  if (inline) {
    pattern = pattern.slice(inline[0].length);
    if (inline[1].includes("s")) flags += "s";
    if (inline[1].includes("m")) flags += "m";
  }
  try {
    return new RegExp(pattern, flags);
  } catch (error) {
    // shortcut: Chromium < 62 (Tizen 4) has no dotAll, "." then stops at line breaks.
    if (!flags.includes("s")) throw error;
    return new RegExp(pattern, flags.replace("s", ""));
  }
}

export function isRegexSelectionConfigured(regexPattern) {
  const pattern = String(regexPattern || "").trim();
  if (!pattern || !/[a-z0-9]/i.test(pattern)) {
    return false;
  }
  try {
    compileAutoPlayRegex(pattern);
    return true;
  } catch (_) {
    return false;
  }
}

// Whether auto-play is active for these settings. Default mode MANUAL is off, so
// existing users see no change unless they opt in (or sync it from Android TV).
export function isAutoPlayEffectivelyEnabled(settings = {}) {
  // Match Android's StreamAutoPlayPolicy: either persisted stream reuse
  // preference is itself an effective auto-play capability, even when the
  // explicit mode remains MANUAL.
  if (settings.streamReuseLastLinkEnabled) {
    return true;
  }
  if (
    settings.streamAutoPlayReuseBingeGroup &&
    settings.streamAutoPlayPreferBingeGroupForNextEpisode
  ) {
    return true;
  }
  const mode = normalizeMode(settings.streamAutoPlayMode);
  if (mode === STREAM_AUTO_PLAY_MODE.FIRST_STREAM) {
    return true;
  }
  if (mode === STREAM_AUTO_PLAY_MODE.REGEX_MATCH) {
    return isRegexSelectionConfigured(settings.streamAutoPlayRegex);
  }
  return false;
}

function externalUrlOf(stream = {}) {
  return String(stream?.externalUrl || stream?.raw?.externalUrl || "").trim();
}

// nuvio:// links open a page inside Nuvio, so they are playable; other external
// links (error pages, websites) are not.
export function isNuvioAppLink(stream = {}) {
  return /^nuvio:\/\//i.test(externalUrlOf(stream));
}

// A stream is auto-playable when it can actually start playback. External-url
// only entries (e.g. an addon's "open this website" cast link) are skipped so
// auto-play never lands on a non-video page.
function isPlayableStream(stream = {}) {
  const resolve = stream?.clientResolve || stream?.raw?.clientResolve || {};
  const debridState = String(stream?.debridCacheStatus?.state || "")
    .trim()
    .toUpperCase();
  if (["CHECKING", "NOT_CACHED", "UNKNOWN"].includes(debridState)) {
    return false;
  }
  if (needsMissingHevcDecoder(stream)) {
    return false;
  }
  return Boolean(
    stream &&
    (isNuvioAppLink(stream) ||
      canResolveMediaServerStream(stream) ||
      stream.url ||
      stream.ytId ||
      stream.infoHash ||
      resolve.infoHash ||
      resolve.magnetUri ||
      stream.engineFs ||
      stream.tizenP2p ||
      stream.debridCacheStatus)
  );
}

function streamBingeGroup(stream = {}) {
  return String(
    stream?.behaviorHints?.bingeGroup || stream?.raw?.behaviorHints?.bingeGroup || ""
  ).trim();
}

function streamAddonName(stream = {}) {
  return String(
    stream?.addonName || stream?.raw?.addonName || stream?.streamOrigin?.addonName || ""
  ).trim();
}

export function isStreamFromAddon(stream = {}, addonName = "") {
  const preferred = String(addonName || "").trim();
  return Boolean(preferred && streamAddonName(stream) === preferred);
}

export function orderStreamsByPreferredAddon(streams = [], preferredAddonName = "") {
  const list = Array.isArray(streams) ? streams.filter(Boolean) : [];
  const preferred = String(preferredAddonName || "").trim();
  if (!preferred || list.length <= 1) {
    return list.slice();
  }
  const first = [];
  const rest = [];
  list.forEach((stream) => {
    (isStreamFromAddon(stream, preferred) ? first : rest).push(stream);
  });
  return first.length ? [...first, ...rest] : list.slice();
}

/** The stream whose plugin variant continues the saved group when the strings are not equal. */
function findPluginBingeGroupMatchStream(streams = [], targetGroup = "") {
  const group = String(targetGroup || "").trim();
  if (!group) {
    return null;
  }
  const index = indexOfPluginBingeMatch(
    group,
    (Array.isArray(streams) ? streams : []).map((stream) => streamBingeGroup(stream))
  );
  return index == null ? null : streams[index] || null;
}

function streamSearchableText(stream = {}) {
  const parts = [stream.addonName, stream.name, stream.title, stream.description, stream.url];
  if (stream.infoHash) {
    parts.push(stream.infoHash);
  }
  return parts.map((part) => String(part || "")).join(" ");
}

function scopeStreamsBySource(streams, source, installedAddonNames) {
  const installed =
    installedAddonNames instanceof Set
      ? installedAddonNames
      : new Set(Array.isArray(installedAddonNames) ? installedAddonNames : []);
  if (source === STREAM_AUTO_PLAY_SOURCE.INSTALLED_ADDONS_ONLY) {
    return streams.filter((stream) => installed.has(String(stream.addonName || "")));
  }
  if (source === STREAM_AUTO_PLAY_SOURCE.ENABLED_PLUGINS_ONLY) {
    return streams.filter((stream) => !installed.has(String(stream.addonName || "")));
  }
  return streams;
}

// Extract excluded words from negative lookaheads like (?!.*(CAM|TS)) so a
// pattern can both include and exclude, matching the Android TV behaviour.
function buildExcludeRegex(pattern) {
  const matches = String(pattern || "").match(/\(\?![^)]*?\(([^)]+)\)/g) || [];
  const words = matches
    .map((match) => {
      const inner = /\(\?![^)]*?\(([^)]+)\)/.exec(match);
      return inner ? inner[1] : "";
    })
    .join("|")
    .split("|")
    .map((word) => word.trim())
    .filter(Boolean);
  if (!words.length) {
    return null;
  }
  try {
    return new RegExp(`\\b(${words.join("|")})\\b`, "i");
  } catch (_) {
    return null;
  }
}

export function selectAutoPlayStream(streams, options = {}) {
  const rawList = Array.isArray(streams) ? streams.filter(Boolean) : [];
  if (!rawList.length) {
    return null;
  }
  const preferredAddonName = String(options.preferredAddonName || "").trim();
  const list = orderStreamsByPreferredAddon(rawList, preferredAddonName);
  if (preferredAddonName && !options.bingeGroupOnly) {
    const watched = list.filter((stream) => isStreamFromAddon(stream, preferredAddonName));
    // Android tries the watched addon's filename match and normal selection
    // before falling back to another addon's filename match.
    if (watched.length && watched.length < list.length) {
      const watchedSelection = selectAutoPlayStream(watched, {
        ...options,
        preferredAddonName: ""
      });
      if (watchedSelection) {
        return watchedSelection;
      }
    }
  }
  const filename = (stream) =>
    stream?.behaviorHints?.filename || stream?.raw?.behaviorHints?.filename;
  const preciseCandidates = list.filter(
    (stream) => (!externalUrlOf(stream) || isNuvioAppLink(stream)) && isPlayableStream(stream)
  );
  const group = String(options.preferredBingeGroup || "").trim();
  if (options.filenameOnlyFallback && options.preferredFilename) {
    const match = preciseCandidates.find((stream) =>
      filenameMatches(filename(stream), options.preferredFilename)
    );
    if (match) return match;
  }
  if (options.preferBingeGroupInSelection && group) {
    const sameGroup = preciseCandidates.filter((stream) => streamBingeGroup(stream) === group);
    const match =
      sameGroup.find((stream) => filenameMatches(filename(stream), options.preferredFilename)) ||
      (options.preferredInfoHash &&
        sameGroup.find(
          (stream) =>
            String(stream.infoHash || stream.raw?.infoHash || "").toLowerCase() ===
            String(options.preferredInfoHash).toLowerCase()
        ));
    if (match) return match;
    // A plugin keeps its provider/variant when the episode title changes: match the
    // saved token group, not only the exact string.
    if (!sameGroup.length) {
      const pluginMatch = findPluginBingeGroupMatchStream(preciseCandidates, group);
      if (pluginMatch) return pluginMatch;
    }
  }
  const mode = normalizeMode(options.mode);
  const source = normalizeSource(options.source);
  const installedAddonNames =
    options.installedAddonNames instanceof Set
      ? options.installedAddonNames
      : new Set(Array.isArray(options.installedAddonNames) ? options.installedAddonNames : []);
  const selectedAddons =
    options.selectedAddons instanceof Set
      ? options.selectedAddons
      : new Set(Array.isArray(options.selectedAddons) ? options.selectedAddons : []);
  const selectedPlugins =
    options.selectedPlugins instanceof Set
      ? options.selectedPlugins
      : new Set(Array.isArray(options.selectedPlugins) ? options.selectedPlugins : []);
  const candidates = scopeStreamsBySource(list, source, installedAddonNames).filter((stream) => {
    const addonName = String(stream?.addonName || "");
    const isAddonStream = installedAddonNames.has(addonName);
    return isAddonStream
      ? !selectedAddons.size || selectedAddons.has(addonName)
      : !selectedPlugins.size || selectedPlugins.has(addonName);
  });
  if (!candidates.length) {
    return null;
  }

  // Android gives a binge-group match priority over the normal mode, including MANUAL,
  // and searches every stream, not just the source-filtered candidates. In bingeGroupOnly
  // mode, a miss must open the picker.
  const preferredBingeGroup = String(options.preferredBingeGroup || "").trim();
  if (options.preferBingeGroupInSelection && preferredBingeGroup) {
    const bingeGroupMatch =
      preciseCandidates.find((stream) => streamBingeGroup(stream) === preferredBingeGroup) ||
      findPluginBingeGroupMatchStream(preciseCandidates, preferredBingeGroup);
    if (bingeGroupMatch) {
      return bingeGroupMatch;
    }
    if (options.bingeGroupOnly) {
      return null;
    }
  }

  if (mode === STREAM_AUTO_PLAY_MODE.MANUAL) {
    return null;
  }

  if (mode === STREAM_AUTO_PLAY_MODE.FIRST_STREAM) {
    return candidates.find((stream) => isPlayableStream(stream)) || null;
  }

  // REGEX_MATCH
  const pattern = String(options.regexPattern || "").trim();
  // An empty or unusable pattern matches everything as /(?:)/. Android's
  // StreamAutoPlayPolicy treats that as unconfigured, so no stream is picked.
  if (!isRegexSelectionConfigured(pattern)) {
    return null;
  }
  let includeRegex;
  try {
    includeRegex = compileAutoPlayRegex(pattern);
  } catch (_) {
    return null;
  }
  const excludeRegex = buildExcludeRegex(pattern);
  const match = candidates.find((stream) => {
    if (!isPlayableStream(stream)) {
      return false;
    }
    const text = streamSearchableText(stream);
    if (!includeRegex.test(text)) {
      return false;
    }
    if (excludeRegex && excludeRegex.test(text)) {
      return false;
    }
    return true;
  });
  return match || null;
}
