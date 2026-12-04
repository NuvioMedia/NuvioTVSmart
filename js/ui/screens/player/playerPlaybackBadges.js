import { StreamBadgeSettingsStore } from "../../../data/local/streamBadgeSettingsStore.js";
import { matchPlayerBadges } from "../../../core/streams/streamBadgeRules.js";
import { formatAudioCodecName, getAuthoritativeAudioCodecValue } from "../../../core/player/audioTrackCodecMetadata.js";
import { isHdrMediaInfo } from "../../../core/player/hdrSubtitleStyle.js";
import { resolveStreamFilename } from "./streamFilename.js";

export function playbackMatchText(info = {}, languages = []) {
  const tokens = [];
  const width = Number(info.videoWidth),
    height = Number(info.videoHeight);
  if (width > 0 && height > 0) {
    tokens.push(
      ...(width >= 3800 || height >= 2100
        ? ["2160p", "4K", "UHD"]
        : width >= 2500 || height >= 1400
          ? ["1440p", "2K"]
          : width >= 1900 || height >= 1000
            ? ["1080p", "FHD"]
            : width >= 1260 || height >= 700
              ? ["720p"]
              : [`${height}p`, "SD"])
    );
  }
  const codec = String(info.videoCodec || "");
  if (/dvh[1e]|dva[1v]|dolby.?vision/i.test(codec)) tokens.push("DV", "DoVi", "Dolby Vision");
  if (/h26[5]|h\.265|hev[1c]|hvc1|dvh[1e]/i.test(codec)) tokens.push("HEVC", "H.265", "H265", "x265");
  else if (/avc|h26[4]|h\.264|dva[1v]/i.test(codec)) tokens.push("AVC", "H.264", "H264", "x264");
  else if (/av01|av1/i.test(codec)) tokens.push("AV1");
  else if (/vp09|vp9/i.test(codec)) tokens.push("VP9");
  else if (codec) tokens.push(codec);
  const hdr = [...(info.hdr || [])];
  if (/dvh[1e]|dva[1v]|dolby.?vision/i.test(codec) && !hdr.includes("DV")) hdr.push("DV");
  if (hdr.includes("DV")) tokens.push("DV", "DoVi", "Dolby Vision");
  if (hdr.includes("HDR10")) tokens.push("HDR", "HDR10");
  if (hdr.includes("HLG")) tokens.push("HDR", "HLG");
  const bitDepth = info.bitDepth || (hdr.length ? 10 : null);
  if (bitDepth > 0) tokens.push(`${bitDepth}bit`);
  const audio = formatAudioCodecName(info.audioCodec);
  const profile = String(info.audioProfile || "").toUpperCase();
  if (audio.startsWith("E-AC-3")) tokens.push("DD+", "DDP", "EAC3");
  else if (audio === "AC-3") tokens.push("DD", "AC3");
  else if (audio.startsWith("DTS")) {
    tokens.push("DTS");
    if (audio.includes("HD") || profile.includes("DTS-HD")) tokens.push("DTS-HD");
    if (profile.includes("MA")) tokens.push("DTS-HD MA");
    if (profile.includes("DTS:X")) tokens.push("DTS:X");
  } else if (audio) tokens.push(audio);
  if (audio.endsWith("JOC") || /ATMOS/.test(profile) || audio.includes("Atmos")) tokens.push("Atmos");
  const channels = { 1: "1.0", 2: "2.0", 6: "5.1", 8: "7.1" }[info.audioChannels];
  if (channels) tokens.push(channels);
  tokens.push(...languages.filter(Boolean));
  return [...new Set(tokens)].join(" ");
}

const REFINE_DTS_HD_MA = /dts-?hd[ ._-]?ma\b|master[ ._-]?audio/i;
const REFINE_DTS_X = /\bdts[ ._:-]?x\b/i;
const REFINE_HDR10_PLUS = /\bhdr10\+/i;

// Adds details the decoder cannot report but the filename confirms, only on top of a decoder-confirmed base format.
export function refinePlaybackText(decoderText = "", metadata = []) {
  if (!decoderText.trim() || !metadata.length) return decoderText;
  const joined = metadata.join(" ");
  const extra = [];
  const hasEac3OrTruehd = /DD\+|DDP|EAC3|TrueHD/.test(decoderText);
  if (hasEac3OrTruehd && !decoderText.includes("Atmos") && /atmos/i.test(joined)) extra.push("Atmos");
  if (decoderText.includes("DTS-HD") && !decoderText.includes("DTS-HD MA") && REFINE_DTS_HD_MA.test(joined)) extra.push("DTS-HD MA");
  if (decoderText.includes("DTS") && !decoderText.includes("DTS:X") && REFINE_DTS_X.test(joined)) extra.push("DTS:X");
  if (decoderText.includes("HDR10") && !decoderText.includes("HDR10+") && REFINE_HDR10_PLUS.test(joined)) extra.push("HDR10+");
  return extra.length ? `${decoderText} ${extra.join(" ")}` : decoderText;
}

const TONE_MAPPED_TO_SDR = /\bto[ ._-]*sdr\b|\b(?:hdr(?:10)?|dv|dovi)-?2-?sdr\b|\b2-?sdr\b|\btone[ ._-]?map(?:ped|ping)\b/i;
const HDR_CAPABLE_CODEC = /[hx][ .-]?265|hev[1c]|hvc1|dvh[1e]|dva[1v]|dav1|av01|av1|vp09|vp9/i;
const SDR_ONLY_METADATA_CODEC = /\b(?:h\.?264|x264|avc1?)\b/i;
const AVPLAY_VIDEO_CODEC_KEYS = ["codec", "video_codec", "fourCC", "fourcc", "codec_name", "codec_id", "codec_tag_string", "videoCodec"];
const AVPLAY_VIDEO_HDR_FORMAT_KEYS = ["hdr_type", "HDRType", "hdr_format", "hdr_info", "hdrInfo"];
const AVPLAY_VIDEO_TRANSFER_KEYS = ["transfer", "color_transfer"];
const AVPLAY_VIDEO_HDR_FLAG_KEYS = ["hdr", "is_hdr"];

function decodeMetadataUriSafe(value = "") {
  const text = String(value || "");
  if (!text.includes("%")) return text;
  try {
    return decodeURIComponent(text);
  } catch (_) {
    return text.replace(/%20/gi, " ").replace(/%2b/gi, "+").replace(/%5b/gi, "[").replace(/%5d/gi, "]");
  }
}

function normalizeMetadataText(metadata = []) {
  return metadata
    .map((entry) => decodeMetadataUriSafe(entry))
    .join(" ")
    .replace(/[._]/g, " ");
}

function extractDynamicRangeTokens(text = "") {
  if (!text || TONE_MAPPED_TO_SDR.test(text)) return [];
  const hdr = [];
  if (/\b(dv|dovi|dolby[ -]?vision)\b/i.test(text)) hdr.push("DV");
  if (/\bhdr(?:[ -]?10)?\b|\bhdr10(?:\+|plus|p\b)/i.test(text)) hdr.push("HDR10");
  if (/\bhlg\b/i.test(text)) hdr.push("HLG");
  return hdr;
}

function normalizeAvPlayHdrRange(rawValue, { isTransferKey = false, isFlagKey = false } = {}) {
  const range = String(rawValue || "")
    .trim()
    .toUpperCase();
  if (!range) return null;
  if (isTransferKey) {
    // ISO/IEC 23001-8 / FFmpeg color_transfer codes: 1=BT.709, 6=SMPTE170M, 13=sRGB (SDR);
    // 16=SMPTE2084 (PQ / HDR10), 18=ARIB-STD-B67 (HLG); 0/2=reserved/unspecified.
    if (range === "16") return ["HDR10"];
    if (range === "18") return ["HLG"];
    if (range === "1" || range === "6" || range === "13") return [];
    if (range === "0" || range === "2") return null;
  }
  if (/^(SDR|BT\.?709|REC\.?709|SDR[_ -]?BT709)$/.test(range)) return [];
  if (/^(NONE|0|FALSE|UNKNOWN|UNSPECIFIED|N\/A)$/.test(range)) return null;
  const hasDv = /\b(DV|DOVI|DOLBY[ _-]?VISION|DOLBYVISION)\b/.test(range);
  const hasHlg = /\b(HLG|HDR[_ -]?HLG|ARIB[ _-]?STD[ _-]?B67|BT\.?2[01]00[ _-]?HLG)\b/.test(range);
  const hasPq =
    /\b(HDR10(?:\+|[_ -]?PLUS|P|[_ -]?PQ)?|HDR[_ -]?10|HDR[_ -]?PQ|HDR|PQ|PQ10|SMPTE[ _-]?2084|ST[ _-]?2084|BT\.?2[01]00[ _-]?PQ)\b/.test(
      range
    );
  const tokens = [];
  if (hasDv) tokens.push("DV");
  if (hasPq) tokens.push("HDR10");
  if (hasHlg) tokens.push("HLG");
  if (tokens.length) return tokens;
  if (range === "TRUE" || (isFlagKey && range === "1")) return ["HDR10"];
  return null;
}

function readAvPlayHdrRange(controller, avVideo = {}) {
  const pick = (keys) => controller.pickAvPlayExtraValue?.(avVideo, keys);
  for (const key of AVPLAY_VIDEO_HDR_FORMAT_KEYS) {
    const normalized = normalizeAvPlayHdrRange(pick([key]));
    if (normalized !== null) return normalized;
  }
  for (const key of AVPLAY_VIDEO_TRANSFER_KEYS) {
    const normalized = normalizeAvPlayHdrRange(pick([key]), { isTransferKey: true });
    if (normalized !== null) return normalized;
  }
  for (const key of AVPLAY_VIDEO_HDR_FLAG_KEYS) {
    const normalized = normalizeAvPlayHdrRange(pick([key]), { isFlagKey: true });
    if (normalized !== null) return normalized;
  }
  return null;
}

function mergeAvPlayVideoExtra(currentExtra = {}, totalExtra = {}) {
  const merged = { ...totalExtra };
  for (const [key, value] of Object.entries(currentExtra)) {
    if (value !== null && value !== undefined && String(value).trim() !== "") {
      merged[key] = value;
    }
  }
  return merged;
}

function readAvPlayStreams(controller) {
  const avplay = controller.getAvPlay?.();
  const current = avplay?.getCurrentStreamInfo?.();
  const currentList = Array.isArray(current) ? current : [];
  const currentVideo = currentList.find((entry) => String(entry?.type || "").toUpperCase() === "VIDEO");
  const currentVideoExtra = currentVideo
    ? controller.parseAvPlayExtraInfo?.(currentVideo?.extra_info || currentVideo?.extraInfo) || {}
    : null;
  const currentHasCodec = Boolean(currentVideoExtra && controller.pickAvPlayExtraValue?.(currentVideoExtra, AVPLAY_VIDEO_CODEC_KEYS));
  const currentHasHdr = Boolean(currentVideoExtra && readAvPlayHdrRange(controller, currentVideoExtra) !== null);
  if (currentVideo && currentHasCodec && currentHasHdr) {
    return currentList;
  }
  const total = avplay?.getTotalTrackInfo?.();
  const totalList = Array.isArray(total) ? total : [];
  const totalVideo = totalList.find((entry) => String(entry?.type || "").toUpperCase() === "VIDEO");
  if (!totalVideo) {
    return currentList;
  }
  if (!currentVideo) {
    return [...currentList, totalVideo];
  }
  const totalVideoExtra = controller.parseAvPlayExtraInfo?.(totalVideo?.extra_info || totalVideo?.extraInfo) || {};
  const totalAddsCodec = !currentHasCodec && Boolean(controller.pickAvPlayExtraValue?.(totalVideoExtra, AVPLAY_VIDEO_CODEC_KEYS));
  const totalAddsHdr = !currentHasHdr && readAvPlayHdrRange(controller, totalVideoExtra) !== null;
  if (totalAddsCodec || totalAddsHdr) {
    const mergedVideo = {
      ...totalVideo,
      ...currentVideo,
      extra_info: mergeAvPlayVideoExtra(currentVideoExtra, totalVideoExtra)
    };
    return currentList.map((entry) => (String(entry?.type || "").toUpperCase() === "VIDEO" ? mergedVideo : entry));
  }
  return currentList;
}

export function collectStreamHdrMetadata(screen) {
  const stream = screen?.getCurrentStreamCandidate?.() || null;
  const resolve = stream?.clientResolve || stream?.raw?.clientResolve || null;
  const raw = resolve?.stream?.raw || stream?.raw || null;
  const nestedRaw = raw?.raw && typeof raw.raw === "object" ? raw.raw : null;
  const presentation = stream?.streamPresentation || raw?.streamPresentation || nestedRaw?.streamPresentation || null;
  const parsed = raw?.parsed || nestedRaw?.parsed || null;
  const resolvedFilename = resolveStreamFilename(stream, screen?.initialFilenameStreamCandidate, screen?.params?.filename);
  const activeUrlBasename = !resolvedFilename
    ? (() => {
        const url = String(screen?.activePlaybackUrl || "").split("?")[0];
        const basename = url.slice(url.lastIndexOf("/") + 1);
        return basename && basename.includes(".") ? basename : "";
      })()
    : "";
  const rawValues = [
    resolvedFilename || activeUrlBasename,
    raw?.filename,
    nestedRaw?.filename,
    nestedRaw?.behaviorHints?.filename,
    resolve?.filename,
    stream?.debridCacheStatus?.cachedName,
    raw?.debridCacheStatus?.cachedName,
    nestedRaw?.debridCacheStatus?.cachedName,
    raw?.torrentName,
    nestedRaw?.torrentName,
    resolve?.torrentName,
    stream?.quality,
    raw?.quality,
    nestedRaw?.quality,
    stream?.behaviorHints?.bingeGroup,
    raw?.behaviorHints?.bingeGroup,
    nestedRaw?.behaviorHints?.bingeGroup,
    raw?.name,
    nestedRaw?.name,
    stream?.name,
    stream?.label,
    raw?.title,
    nestedRaw?.title,
    stream?.title,
    raw?.description,
    nestedRaw?.description,
    stream?.description,
    parsed?.rawTitle,
    ...(Array.isArray(presentation?.visualTags) ? presentation.visualTags : []),
    ...(Array.isArray(parsed?.hdr) ? parsed.hdr : [])
  ];
  const seen = new Set();
  const result = [];
  for (const value of rawValues) {
    const trimmed = String(value || "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Early HDR hint from stream candidate metadata before the decoder reports ready,
 * so HDR UI dimming is already composited before AVPlay switches the TV panel into HDR mode.
 */
export function readStreamMetadataHdrHint(screen) {
  const metadata = collectStreamHdrMetadata(screen);
  if (!metadata.length) return false;
  const text = normalizeMetadataText(metadata);
  const hdr = extractDynamicRangeTokens(text);
  if (!hdr.length) return false;
  if (SDR_ONLY_METADATA_CODEC.test(text) && !HDR_CAPABLE_CODEC.test(text) && !hdr.includes("DV")) {
    return false;
  }
  return true;
}

export function isUnconfirmedHdrCapableAvPlay(controller) {
  if (!controller?.isUsingAvPlay?.() || controller.avplaySeekInFlight || (!controller.avplayReady && !controller.avplayPreparedHandled)) {
    return false;
  }
  try {
    const info = readPlaybackMediaInfo(controller);
    if (Array.isArray(info.hdr)) {
      return false;
    }
    const codec = String(info.videoCodec || "").trim();
    if (!codec) {
      return true;
    }
    return HDR_CAPABLE_CODEC.test(codec);
  } catch (_) {
    return false;
  }
}

// AVPlay and <video> expose no colour info, so an HDR-capable codec takes its dynamic range from the filename.
export function metadataDynamicRange(videoCodec, metadata = []) {
  if (!HDR_CAPABLE_CODEC.test(String(videoCodec || ""))) return [];
  const text = normalizeMetadataText(metadata);
  return extractDynamicRangeTokens(text);
}

export function readPlaybackMediaInfo(controller) {
  const video = controller.video;
  let videoInfo = {},
    audio = {},
    hdr = null;
  const usingAvPlay = controller.isUsingAvPlay?.();
  if (usingAvPlay) {
    const streams = readAvPlayStreams(controller);
    const extra = (type) => {
      const track = streams.find((entry) => String(entry.type).toUpperCase() === type);
      return controller.parseAvPlayExtraInfo(track?.extra_info || track?.extraInfo) || {};
    };
    const avVideo = extra("VIDEO"),
      avAudio = extra("AUDIO");
    const pick = (source, keys) => controller.pickAvPlayExtraValue(source, keys);
    const dimensions = controller.getAvPlayVideoDimensions?.();
    videoInfo = {
      width: dimensions?.width,
      height: dimensions?.height,
      codec: pick(avVideo, AVPLAY_VIDEO_CODEC_KEYS),
      bitDepth: Number(pick(avVideo, ["bit_depth", "bitDepth"])) || null
    };
    const selectedAudio =
      controller.avplayAudioTracks?.find((track) => track.avplayTrackIndex === controller.selectedAvPlayAudioTrackIndex) || {};
    hdr = readAvPlayHdrRange(controller, avVideo);
    audio = {
      ...selectedAudio,
      codec: pick(avAudio, ["codec", "audio_type", "fourCC", "audio_codec"]) || selectedAudio.codec,
      codecProfile: pick(avAudio, ["profile", "codec_profile"]) || selectedAudio.codecProfile,
      channels: pick(avAudio, ["channels", "audio_channel", "audio_channel_count"]) || selectedAudio.channels,
      language: pick(avAudio, ["language", "lang", "track_lang"]) || selectedAudio.language
    };
  } else if (controller.hlsInstance) {
    const hls = controller.hlsInstance;
    const level = hls.levels?.[hls.currentLevel] || {};
    videoInfo = { width: level.width, height: level.height, codec: level.videoCodec };
    if (level.videoRange) hdr = level.videoRange === "PQ" ? ["HDR10"] : level.videoRange === "HLG" ? ["HLG"] : [];
    const selected = hls.audioTracks?.[hls.audioTrack];
    // A muxed level's audio codec is authoritative only without alternate audio tracks.
    audio = selected
      ? { ...selected, codec: selected.audioCodec || selected.codec }
      : hls.audioTracks?.length
        ? {}
        : { codec: level.audioCodec };
  } else if (controller.dashInstance) {
    const dash = controller.dashInstance;
    const representation = dash.getCurrentRepresentationForType?.("video") || {};
    videoInfo = { width: representation.width, height: representation.height, codec: representation.codecs };
    const track = dash.getCurrentTrackFor?.("audio") || {};
    const audioRepresentation = dash.getCurrentRepresentationForType?.("audio") || {};
    audio = { ...track, codec: audioRepresentation.codecs || track.codec, channels: track.audioChannelConfiguration?.[0]?.value };
  } else {
    audio = Array.from(video?.audioTracks || []).find((track) => track.enabled || track.selected) || {};
  }
  const channels = String(audio.channels || audio.channelCount || "");
  return {
    videoWidth: usingAvPlay ? videoInfo.width : video?.videoWidth || videoInfo.width,
    videoHeight: usingAvPlay ? videoInfo.height : video?.videoHeight || videoInfo.height,
    videoCodec: videoInfo.codec,
    bitDepth: videoInfo.bitDepth,
    hdr,
    audioCodec: getAuthoritativeAudioCodecValue(audio),
    audioProfile: audio.codecProfile || audio.profile || (/JOC/i.test(channels) ? "Atmos" : ""),
    audioChannels: channels === "5.1" ? 6 : channels === "7.1" ? 8 : channels === "2.0" ? 2 : Number(channels.split("/")[0]),
    language: audio.language || audio.lang || ""
  };
}

const states = new WeakMap();

/**
 * Reads HDR/Dolby Vision status along with readiness and explicit-SDR confirmation so callers can
 * avoid latching pre-ready `waiting` states or dropping HDR across transient stream reloads.
 */
export function readPlaybackHdrStatus(screen, controller) {
  if (!controller || screen?.hdrAwaitingStreamStart || controller.playbackTeardownPendingToken) {
    return { isHdr: false, confirmed: false, ready: false };
  }
  try {
    const playbackEngine = String(controller.playbackEngine || "");
    const usingAvPlay = Boolean(controller.isUsingAvPlay?.());
    if (playbackEngine.endsWith("avplay") && (!usingAvPlay || controller.avplayReady === false || controller.avplaySeekInFlight)) {
      return { isHdr: false, confirmed: false, ready: false };
    }
    if (usingAvPlay) {
      if (controller.avplayReady === false || controller.avplaySeekInFlight) {
        return { isHdr: false, confirmed: false, ready: false };
      }
      const streams = readAvPlayStreams(controller);
      if (!Array.isArray(streams) || !streams.length) {
        return { isHdr: false, confirmed: false, ready: false };
      }
      if (!streams.some((entry) => String(entry?.type || "").toUpperCase() === "VIDEO")) {
        return { isHdr: false, confirmed: false, ready: false };
      }
    } else if (controller.hlsInstance) {
      const hls = controller.hlsInstance;
      const level = hls.levels?.[hls.currentLevel];
      if (!level || (!level.videoRange && !String(level.videoCodec || "").trim())) {
        return { isHdr: false, confirmed: false, ready: false };
      }
    } else if (controller.dashInstance) {
      const representation = controller.dashInstance.getCurrentRepresentationForType?.("video");
      if (!representation || !String(representation.codecs || "").trim()) {
        return { isHdr: false, confirmed: false, ready: false };
      }
    } else {
      const video = controller.video;
      if (
        !playbackEngine ||
        playbackEngine === "none" ||
        !video ||
        (!Number(video.readyState) && !Number(video.videoWidth) && !Number(video.videoHeight))
      ) {
        return { isHdr: false, confirmed: false, ready: false };
      }
      const metadata = collectStreamHdrMetadata(screen);
      if (metadata.length) {
        const text = normalizeMetadataText(metadata);
        const hdr = extractDynamicRangeTokens(text);
        if (hdr.length && (!SDR_ONLY_METADATA_CODEC.test(text) || HDR_CAPABLE_CODEC.test(text) || hdr.includes("DV"))) {
          return { isHdr: true, confirmed: false, ready: true };
        }
        if (TONE_MAPPED_TO_SDR.test(text) || (SDR_ONLY_METADATA_CODEC.test(text) && !HDR_CAPABLE_CODEC.test(text))) {
          return { isHdr: false, confirmed: true, ready: true };
        }
      }
      return { isHdr: false, confirmed: false, ready: true };
    }

    const info = readPlaybackMediaInfo(controller);
    if (usingAvPlay && !Array.isArray(info.hdr) && !String(info.videoCodec || "").trim()) {
      return { isHdr: false, confirmed: false, ready: false };
    }
    const metadata = collectStreamHdrMetadata(screen);
    const hdr = Array.isArray(info.hdr) ? info.hdr : metadataDynamicRange(info.videoCodec, metadata);
    const isHdr = isHdrMediaInfo({ videoCodec: info.videoCodec, hdr });
    const text = normalizeMetadataText(metadata);
    const hasCodec = Boolean(String(info.videoCodec || "").trim());
    const isExplicitSdr = Array.isArray(info.hdr)
      ? !info.hdr.length
      : TONE_MAPPED_TO_SDR.test(text) || (hasCodec && !HDR_CAPABLE_CODEC.test(String(info.videoCodec || "")));
    return {
      isHdr,
      confirmed: Boolean(isHdr || isExplicitSdr),
      ready: true
    };
  } catch (_) {
    return { isHdr: false, confirmed: false, ready: false };
  }
}

/** Whether the playing video is HDR/Dolby Vision, from the decoder first and the source name after. */
export function readPlaybackHdrState(screen, controller) {
  return readPlaybackHdrStatus(screen, controller).isHdr;
}

export function syncPlayerPlaybackBadges(screen, controller, renderChip, languageLabel) {
  const node = screen.uiRefs?.playbackBadges;
  if (!node) return;
  let state = states.get(screen);
  if (!state || state.node !== node) {
    state = { node, visible: false };
    states.set(screen, state);
  }
  const visible = Boolean(screen.controlsVisible && !screen.loadingVisible && !screen.bufferingActive);
  if (!visible) {
    state.visible = false;
    if (!node.hidden) node.hidden = true;
    return;
  }
  if (!state.visible) {
    state.settings = StreamBadgeSettingsStore.snapshot();
    state.hasKey = false;
  }
  state.visible = true;
  if (!state.settings.showInPlayer) {
    if (!node.hidden) node.hidden = true;
    return;
  }
  try {
    const video = controller.video;
    const hls = controller.hlsInstance;
    const dash = controller.dashInstance;
    const audioTrack = hls?.audioTracks?.[hls.audioTrack];
    const level = hls?.levels?.[hls.currentLevel];
    const rawAudioTracks = video?.audioTracks;
    let activeAudioTrackIndex = -1;
    if (rawAudioTracks && typeof rawAudioTracks.length === "number") {
      for (let i = 0; i < rawAudioTracks.length; i += 1) {
        const track = rawAudioTracks[i];
        if (track && (track.enabled || track.selected)) {
          activeAudioTrackIndex = i;
          break;
        }
      }
    }
    const engine = controller.playbackEngine;
    const avplayUrl = controller.avplayUrl;
    const currentSrc = video?.currentSrc;
    const videoWidth = video?.videoWidth;
    const videoHeight = video?.videoHeight;
    const streamIndex = screen.currentStreamIndex;
    const selectedAudioIndex = screen.selectedAudioTrackIndex;
    const avplayAudioIndex = controller.selectedAvPlayAudioTrackIndex;
    const hlsAudioTrack = hls?.audioTrack;
    const hlsCurrentLevel = hls?.currentLevel;
    const levelVideoCodec = level?.videoCodec;
    const levelVideoRange = level?.videoRange;
    const audioCodec = audioTrack?.audioCodec;
    const audioLang = audioTrack?.lang;
    const audioChannels = audioTrack?.channels;
    const dashAudioId = dash?.getCurrentTrackFor?.("audio")?.id;
    const dashVideoId = dash?.getCurrentRepresentationForType?.("video")?.id;
    if (
      state.hasKey &&
      state.hls === hls &&
      state.dash === dash &&
      Object.is(state.engine, engine) &&
      Object.is(state.avplayUrl, avplayUrl) &&
      Object.is(state.currentSrc, currentSrc) &&
      Object.is(state.videoWidth, videoWidth) &&
      Object.is(state.videoHeight, videoHeight) &&
      Object.is(state.streamIndex, streamIndex) &&
      Object.is(state.selectedAudioIndex, selectedAudioIndex) &&
      Object.is(state.avplayAudioIndex, avplayAudioIndex) &&
      Object.is(state.hlsAudioTrack, hlsAudioTrack) &&
      Object.is(state.hlsCurrentLevel, hlsCurrentLevel) &&
      Object.is(state.levelVideoCodec, levelVideoCodec) &&
      Object.is(state.levelVideoRange, levelVideoRange) &&
      Object.is(state.audioCodec, audioCodec) &&
      Object.is(state.audioLang, audioLang) &&
      Object.is(state.audioChannels, audioChannels) &&
      Object.is(state.dashAudioId, dashAudioId) &&
      Object.is(state.dashVideoId, dashVideoId) &&
      state.activeAudioTrackIndex === activeAudioTrackIndex
    ) {
      return;
    }
    state.hls = hls;
    state.dash = dash;
    state.engine = engine;
    state.avplayUrl = avplayUrl;
    state.currentSrc = currentSrc;
    state.videoWidth = videoWidth;
    state.videoHeight = videoHeight;
    state.streamIndex = streamIndex;
    state.selectedAudioIndex = selectedAudioIndex;
    state.avplayAudioIndex = avplayAudioIndex;
    state.hlsAudioTrack = hlsAudioTrack;
    state.hlsCurrentLevel = hlsCurrentLevel;
    state.levelVideoCodec = levelVideoCodec;
    state.levelVideoRange = levelVideoRange;
    state.audioCodec = audioCodec;
    state.audioLang = audioLang;
    state.audioChannels = audioChannels;
    state.dashAudioId = dashAudioId;
    state.dashVideoId = dashVideoId;
    state.activeAudioTrackIndex = activeAudioTrackIndex;
    state.hasKey = true;
    const info = readPlaybackMediaInfo(controller);
    const stream = screen.getCurrentStreamCandidate?.();
    const meta = [
      resolveStreamFilename(stream, screen.initialFilenameStreamCandidate, screen.params?.filename),
      stream?.raw?.name || stream?.label
    ]
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    if (!info.hdr) info.hdr = metadataDynamicRange(info.videoCodec, meta);
    const text = playbackMatchText(info, [info.language, info.language ? languageLabel({ language: info.language }) : ""]);
    const badges = matchPlayerBadges(refinePlaybackText(text, meta), meta, state.settings.playerRules);
    const html = badges
      .filter((badge) => badge.imageURL)
      .map(renderChip)
      .join("");
    if (node.innerHTML !== html) node.innerHTML = html;
    const nextHidden = !html;
    if (node.hidden !== nextHidden) node.hidden = nextHidden;
  } catch (_) {
    state.hasKey = false;
    if (!node.hidden) node.hidden = true;
  }
}
