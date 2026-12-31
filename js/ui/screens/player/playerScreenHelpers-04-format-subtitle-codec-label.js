import { PlayerController } from "../../../core/player/playerController.js";

import { getAudioCodecFamily, getAudioTrackCodecCompatibilityText } from "../../../core/player/audioTrackCodecMetadata.js";

import { Environment } from "../../../platform/environment.js";

import { TizenCapabilities } from "../../../platform/tizen/tizenCapabilities.js";

import { canVidaaPlayDts } from "../../../platform/vidaa/vidaaAudio.js";

import { normalizeBitmapSubtitleFormat, supportsBitmapSubtitleDecoding } from "../../../core/player/bitmapSubtitleDecoder.js";

import {
  cleanDisplayText,
  t,
  UNSUPPORTED_EMBEDDED_SUBTITLE_CODECS,
  UNSUPPORTED_EMBEDDED_SUBTITLE_CODEC_PATTERNS
} from "./playerScreenHelpers-02-language-code-aliases.js";
import {
  isSubRipSubtitleCodec,
  SUBTITLE_CODEC_DISPLAY_LABELS,
  isTx3gSubtitleTrack,
  normalizeTrackCodecText,
  getTrackMetadataStrings
} from "./playerScreenHelpers-03-normalize-web-os-html-subtitle-text.js";

export function formatSubtitleCodecLabel(value) {
  const raw = cleanDisplayText(value);
  if (!raw) {
    return "";
  }
  const normalized = raw.toLowerCase().replace(/[\s_-]+/g, "");
  if (normalized === "text/utf8" || isSubRipSubtitleCodec(raw)) {
    return "SRT";
  }
  if (
    [
      "stext/ass",
      "stext/ssa",
      "text/ass",
      "text/ssa",
      "text/xass",
      "application/ass",
      "application/ssa",
      "application/xass",
      "text/xssa",
      "application/xssa",
      "ass",
      "ssa",
      "advancedsubstationalpha",
      "substationalpha"
    ].includes(normalized)
  ) {
    return "SSA";
  }
  if (["application/tx3g", "text/tx3g", "tx3g", "movtext", "mpeg4timedtext"].includes(normalized)) {
    return "TX3G";
  }
  return SUBTITLE_CODEC_DISPLAY_LABELS.get(normalized) || raw;
}

export function getSubtitleCodecDisplayLabel(track = {}) {
  return formatSubtitleCodecLabel(track?.codec || track?.codecs || track?.codec_name || track?.format);
}

export function getSubRipSubtitleCodecValue(track = {}) {
  return (
    track?.codec ||
    track?.subtitleCodec ||
    track?.codec_name ||
    track?.codecId ||
    track?.codec_id ||
    track?.format ||
    track?.raw?.codec ||
    track?.raw?.codec_name ||
    track?.raw?.codecId ||
    track?.raw?.codec_id ||
    track?.raw?.format ||
    ""
  );
}

export function isSubRipSubtitleTrack(track = {}) {
  return isSubRipSubtitleCodec(getSubRipSubtitleCodecValue(track));
}

export function getBitmapSubtitleFormatLabel(track = {}) {
  const format = getEmbeddedBitmapSubtitleFormat(track);
  if (format === "pgs") {
    return "PGS";
  }
  if (format === "vobsub") {
    return "VobSub";
  }
  return "bitmap";
}

export function isBitmapSubtitleSupportReason(reason = "") {
  return ["bitmap", "bitmap-runtime", "webos-bitmap", "webos-bitmap-runtime", "tizen-bitmap", "tizen-bitmap-runtime"].includes(reason);
}

export function getBitmapSubtitleSupportState(track = {}) {
  const format = getEmbeddedBitmapSubtitleFormat(track);
  if (!format || (!Environment.isWebOS() && !Environment.isTizen())) {
    return { supported: true, unsupportedReason: null };
  }
  // Tizen renders PGS through AVPlay. Only VobSub needs the local bitmap
  // decoder because AVPlay does not draw that embedded format.
  if (Environment.isTizen() && format !== "vobsub") {
    return { supported: true, unsupportedReason: null };
  }

  if (track?.supported === false && isBitmapSubtitleSupportReason(track?.unsupportedReason)) {
    return {
      supported: false,
      unsupportedReason: track.unsupportedReason
    };
  }

  if (!canUseEmbeddedBitmapSubtitles()) {
    return {
      supported: false,
      unsupportedReason: Environment.isTizen() ? "tizen-bitmap" : "webos-bitmap"
    };
  }
  return { supported: true, unsupportedReason: null };
}

export function getTx3gSubtitleSupportState(track = {}) {
  // ASS/SSA is not exposed by AVPlay either. On Tizen those tracks use the
  // same local extractor as TX3G, so they share its service requirements.
  if ((!isTx3gSubtitleTrack(track) && !isTizenAssEmbeddedSubtitleTrack(track)) || !Environment.isTizen()) {
    return { supported: true, unsupportedReason: null };
  }

  const capabilities = TizenCapabilities.get();
  // Many Samsung TVs report web.service=false although the packaged service starts (#1609),
  // so that flag must not disable the track: a failed extraction marks it instead.
  if ((capabilities.tizenVersionKnown && capabilities.tizenMajorVersion < 4) || !capabilities.engineFsServicePackaged) {
    return { supported: false, unsupportedReason: "tizen-tx3g" };
  }
  return { supported: true, unsupportedReason: null };
}

export function getEmbeddedSubtitleSupportState(track = {}) {
  const bitmapSupport = getBitmapSubtitleSupportState(track);
  if (bitmapSupport.supported === false) {
    return bitmapSupport;
  }
  if (isTx3gSubtitleTrack(track) && track?.supported === false) {
    return {
      supported: false,
      unsupportedReason: track?.unsupportedReason || "tx3g-runtime"
    };
  }
  if (isTizenAssEmbeddedSubtitleTrack(track) && track?.supported === false) {
    return {
      supported: false,
      unsupportedReason: track?.unsupportedReason || "tizen-ass"
    };
  }
  return getTx3gSubtitleSupportState(track);
}

export function getTx3gSubtitleSupportMessage(reason = "") {
  return reason === "tx3g-runtime"
    ? t("player_subtitle_tizen_advanced_unavailable_short", {}, "Not fully supported on this TV")
    : t("settings_p2p_unsupported_subtitle", {}, "Not supported on this TV.");
}

export function getBitmapSubtitleSupportMessage() {
  return t("settings_p2p_unsupported_subtitle", {}, "Not supported on this TV.");
}

export function isBitmapSubtitleSupportError(error) {
  const errorText = [error?.code, error?.errorCode, error?.message, error?.errorText].filter(Boolean).join(" ").toLowerCase();
  return /unsupported|not supported|decoder|invalid[_ ](?:pgs|vobsub)|laced[_ ]bitmap/.test(errorText);
}

export function isTizenTx3gEmbeddedSubtitleTrack(track = {}) {
  return Environment.isTizen() && isTx3gSubtitleTrack(track);
}

export function isTizenSubRipEmbeddedSubtitleTrack(track = {}) {
  return Environment.isTizen() && isSubRipSubtitleTrack(track);
}

export function isTizenAssEmbeddedSubtitleTrack(track = {}) {
  return (
    Environment.isTizen() &&
    isAssSubtitleCodec(track?.codec || track?.subtitleCodec || track?.codec_name || track?.codecId || track?.format)
  );
}

/**
 * Android draws every text subtitle with the chosen appearance, so text tracks use the HTML overlay.
 * Bitmap tracks (PGS) and tracks whose kind is unknown keep the TV renderer, which can draw them.
 */
export function autoSubtitleRenderMode(track) {
  return track && !getEmbeddedBitmapSubtitleFormat(track) ? "html" : "native";
}

export function isTizenEmbeddedTextSubtitleFallbackTrack(track = {}) {
  return isTizenTx3gEmbeddedSubtitleTrack(track) || isTizenSubRipEmbeddedSubtitleTrack(track);
}

// Text tracks the local Tizen extractor can read by text-stream ordinal.
// AVPlay does not expose ASS/SSA at all, so these tracks need that path.
export function isTizenEmbeddedTextExtractorTrack(track = {}) {
  return isTizenSubRipEmbeddedSubtitleTrack(track) || isTizenAssEmbeddedSubtitleTrack(track);
}

export function isAssSubtitleCodec(value) {
  const text = cleanDisplayText(value);
  if (!text) {
    return false;
  }
  // Matroska codec id (S_TEXT/ASS|SSA, or the deprecated S_ASS|S_SSA of old files, as
  // Android isMatroskaAssCodec), MIME aliases, and short codec names (ass|ssa) reported
  // by ffprobe / the companion tracks endpoint.
  return (
    /^S_(?:TEXT\/)?(?:ASS|SSA)$/i.test(text) ||
    /^(?:text\/x-ass|application\/x-ass|text\/x-ssa|application\/x-ssa)$/i.test(text) ||
    /^(?:ass|ssa|advanced substation alpha|substation alpha)$/i.test(text)
  );
}

export function isEmbeddedTextSubtitleSourceTrack(track = {}) {
  const codec = cleanDisplayText(
    track?.codec || track?.subtitleCodec || track?.codec_name || track?.codecId || track?.codec_id || track?.format || ""
  );
  return /^S_TEXT\//i.test(codec) || /^TEXT\//i.test(codec) || isSubRipSubtitleCodec(codec) || isAssSubtitleCodec(codec);
}

export function isUnsupportedEmbeddedSubtitleTrack(track = {}) {
  const codecText = normalizeTrackCodecText(track?.codec || track?.subtitleCodec || track?.codec_name || track?.format || "");
  if (codecText && UNSUPPORTED_EMBEDDED_SUBTITLE_CODECS.has(codecText)) {
    return true;
  }
  const searchText = getTrackMetadataStrings(track).join(" ");
  return UNSUPPORTED_EMBEDDED_SUBTITLE_CODEC_PATTERNS.some((pattern) => pattern.test(searchText));
}

export function getEmbeddedBitmapSubtitleFormat(track = {}) {
  const explicitFormat = normalizeBitmapSubtitleFormat(track?.bitmapSubtitleFormat);
  if (explicitFormat) {
    return explicitFormat;
  }
  const primaryFormat = normalizeBitmapSubtitleFormat(track?.codec || track?.subtitleCodec || track?.codec_name || track?.format || "");
  if (primaryFormat) {
    return primaryFormat;
  }
  return normalizeBitmapSubtitleFormat(getTrackMetadataStrings(track).join(" "));
}

let bitmapSubtitleDecodingSupport = null;

export function canUseEmbeddedBitmapSubtitles() {
  if (Environment.isTizen()) {
    const capabilities = TizenCapabilities.get();
    // web.service=false is not reliable (#1609): a service that cannot start marks the track instead.
    if ((capabilities.tizenVersionKnown && capabilities.tizenMajorVersion < 4) || !capabilities.engineFsServicePackaged) {
      return false;
    }
  } else if (!Environment.extractsEmbeddedSubtitles()) {
    return false;
  }
  if (bitmapSubtitleDecodingSupport !== true) {
    bitmapSubtitleDecodingSupport = supportsBitmapSubtitleDecoding();
  }
  return bitmapSubtitleDecodingSupport === true;
}

export function getWebOsAudioTrackCompatibilityText(track = {}) {
  return getAudioTrackCodecCompatibilityText(track, getTrackMetadataStrings(track).join(" "));
}

export function isUnsupportedWebOsAudioTrack(track = {}) {
  if (!Environment.isWebOS()) {
    return false;
  }
  if (typeof PlayerController.isLikelyUnsupportedWebOsAudioTrackDescription !== "function") {
    return false;
  }
  return PlayerController.isLikelyUnsupportedWebOsAudioTrackDescription(getWebOsAudioTrackCompatibilityText(track));
}

// Startup avoids this track, but it stays selectable: an amplifier can still decode it.
export function isSilentVidaaAudioTrack(track) {
  return Boolean(
    Environment.isVidaa?.() && getAudioCodecFamily(getWebOsAudioTrackCompatibilityText(track)) === "dts" && !canVidaaPlayDts()
  );
}

export function getAudioTrackSupportState(track = {}) {
  const supported = !isUnsupportedWebOsAudioTrack(track);
  return {
    supported,
    canTryAudioConversion:
      !supported && Environment.isWebOS() && /dts|true[\s_-]*hd|flac/i.test(getWebOsAudioTrackCompatibilityText(track)),
    unsupportedReason: supported ? null : "codec"
  };
}

export function hasWebOsAudioConversionFailed(entry) {
  return Boolean(
    entry?.canTryAudioConversion &&
    PlayerController.hasWebOsDtsAudioConversionFailed?.(
      entry.track,
      Number.isFinite(Number(entry.track?.nativeTrackIndex))
        ? Number(entry.track.nativeTrackIndex)
        : (entry.embeddedAudioTrackIndex ?? entry.audioTrackIndex)
    )
  );
}

// Android TrackInfo.subtitleFormatBadge: only the formats that matter to a viewer get a badge,
// ASS for styled text and PGS, VobSub or DVB for image subtitles; other codecs show nothing.
const SUBTITLE_FORMAT_BADGES = new Map([
  ...[
    "ass",
    "ssa",
    "textass",
    "textssa",
    "textxass",
    "textxssa",
    "applicationass",
    "applicationssa",
    "applicationxass",
    "applicationxssa",
    "advancedsubstationalpha",
    "substationalpha"
  ].map((key) => [key, "ASS"]),
  ...["pgs", "hdmvpgs", "hdmvpgssubtitle", "pgssub", "applicationpgs"].map((key) => [key, "PGS"]),
  ...["vobsub", "dvdsubtitle", "dvdsub", "applicationxvobsub", "applicationvobsub"].map((key) => [key, "VobSub"]),
  ...["dvb", "dvbsub", "dvbsubs", "dvbsubtitle", "applicationdvbsubs", "applicationdvbsubtitle"].map((key) => [key, "DVB"])
]);

export function getSubtitleFormatBadge(track = {}) {
  const codecs = [
    track?.bitmapSubtitleFormat,
    track?.codec,
    track?.subtitleCodec,
    track?.codec_name,
    track?.codecId,
    track?.codec_id,
    track?.codecs,
    track?.format,
    track?.raw?.codec,
    track?.raw?.codec_name,
    track?.raw?.codecId
  ];
  for (const codec of codecs) {
    // Matroska ids (S_TEXT/ASS, S_HDMV/PGS, S_VOBSUB, S_DVBSUB), MIME types and ffprobe names.
    const key = String(codec || "")
      .trim()
      .toLowerCase()
      .replace(/^s_/, "")
      .replace(/[^a-z0-9]/g, "");
    const badge = SUBTITLE_FORMAT_BADGES.get(key);
    if (badge) {
      return badge;
    }
  }
  return null;
}

/** Android Subtitle.subtitleFormatBadge: add-on and stream subtitles get ASS for an .ass/.ssa file. */
export function getAddonSubtitleFormatBadge(subtitle = {}) {
  const path = String(subtitle?.url || "")
    .split("#")[0]
    .split("?")[0]
    .replace(/\/+$/, "")
    .toLowerCase();
  return path.endsWith(".ass") || path.endsWith(".ssa") ? "ASS" : null;
}
