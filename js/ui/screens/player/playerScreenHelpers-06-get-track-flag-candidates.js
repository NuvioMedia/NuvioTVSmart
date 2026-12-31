import {
  isTruthyTrackFlag,
  getTrackLanguageValue,
  normalizeTrackLanguageCode,
  inferTrackLanguageCodeFromText
} from "./playerScreenHelpers-05-normalize-track-language-code.js";
import {
  getTrackMetadataStrings,
  pushUniqueText,
  isGenericSubtitleTrackLabel
} from "./playerScreenHelpers-03-normalize-web-os-html-subtitle-text.js";
import { cleanDisplayText, t } from "./playerScreenHelpers-02-language-code-aliases.js";
import { detectTrackLanguageVariant } from "./playerScreenHelpers-07-detect-track-language-variant.js";

export function getTrackFlagCandidates(track = {}, keys = []) {
  const values = [];
  const pushFrom = (source) => {
    if (!source || typeof source !== "object") {
      return;
    }
    keys.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        values.push(source[key]);
      }
    });
  };

  pushFrom(track);
  pushFrom(track?.extraInfo);
  pushFrom(track?.attrs);
  pushFrom(track?.tags);
  pushFrom(track?.disposition);
  pushFrom(track?.raw);
  pushFrom(track?.raw?.extraInfo);
  pushFrom(track?.raw?.attrs);
  pushFrom(track?.raw?.tags);
  pushFrom(track?.raw?.disposition);
  return values;
}

export function hasTruthyTrackFlag(track = {}, keys = []) {
  return getTrackFlagCandidates(track, keys).some((value) => isTruthyTrackFlag(value));
}

export function isSdhSubtitleTrack(track = {}) {
  if (
    isTruthyTrackFlag(track?.sdh) ||
    isTruthyTrackFlag(track?.isSdh) ||
    isTruthyTrackFlag(track?.is_sdh) ||
    isTruthyTrackFlag(track?.hearingImpaired) ||
    isTruthyTrackFlag(track?.hearing_impaired)
  ) {
    return true;
  }
  const searchText = getTrackMetadataStrings(track).join(" ").toLowerCase();
  return /\b(sdh|hearing impaired|hearing-impaired|hard of hearing|hoh)\b/.test(searchText);
}

export function isClosedCaptionTrack(track = {}) {
  if (
    isTruthyTrackFlag(track?.cc) ||
    isTruthyTrackFlag(track?.closedCaption) ||
    isTruthyTrackFlag(track?.closedCaptions) ||
    isTruthyTrackFlag(track?.closed_caption)
  ) {
    return true;
  }
  const searchText = getTrackMetadataStrings(track).join(" ").toLowerCase();
  return /\b(cc|closed captions?|closed-caption(?:ed)?|captioned)\b/.test(searchText);
}

export function detectChannelLayout(value) {
  const text = cleanDisplayText(value).toLowerCase();
  if (!text) {
    return "";
  }
  const explicitLayout = text.match(/\b(7\.1|5\.1|2\.1|2\.0|1\.0)\b/);
  if (explicitLayout) {
    if (explicitLayout[1] === "2.0") {
      return t("player.track.stereo", {}, "Stereo");
    }
    return explicitLayout[1];
  }
  const numericMatch = text.match(/\b([0-9]{1,2})(?:ch| channels?)\b/) || text.match(/^([0-9]{1,2})(?:\/[a-z0-9.]+)?$/);
  if (!numericMatch) {
    return "";
  }
  const channels = Number(numericMatch[1]);
  if (!Number.isFinite(channels) || channels <= 0) {
    return "";
  }
  if (channels >= 8) {
    return "7.1";
  }
  if (channels >= 6) {
    return "5.1";
  }
  if (channels === 2) {
    return t("player.track.stereo", {}, "Stereo");
  }
  if (channels === 1) {
    return "1.0";
  }
  return `${channels}ch`;
}

export function getTrackDescriptorLabels(track = {}) {
  const descriptors = [];
  const metadataStrings = getTrackMetadataStrings(track);
  const searchText = metadataStrings.join(" ").toLowerCase();

  const channelCandidates = [track?.channels, ...metadataStrings];
  for (const candidate of channelCandidates) {
    const channelLayout = detectChannelLayout(candidate);
    if (channelLayout) {
      pushUniqueText(descriptors, channelLayout);
      break;
    }
  }

  if (!descriptors.length) {
    if (/\bstereo\b/.test(searchText)) {
      pushUniqueText(descriptors, t("player.track.stereo", {}, "Stereo"));
    } else if (/\bsurround\b/.test(searchText)) {
      pushUniqueText(descriptors, t("player.track.surround", {}, "Surround"));
    }
  }

  if (/\b(atmos|joc)\b/.test(searchText)) {
    pushUniqueText(descriptors, "Dolby Atmos");
  } else if (/\b(eac3|ec-3|ddp|dolby digital plus)\b/.test(searchText)) {
    pushUniqueText(descriptors, "Dolby Digital Plus");
  } else if (/\b(ac3|ac-3|dolby digital)\b/.test(searchText)) {
    pushUniqueText(descriptors, "Dolby Digital");
  } else if (/\b(truehd)\b/.test(searchText)) {
    pushUniqueText(descriptors, "TrueHD");
  } else if (/\b(dts:x|dts-hd|dts)\b/.test(searchText)) {
    pushUniqueText(descriptors, "DTS");
  } else if (/\b(aac|mp4a)\b/.test(searchText)) {
    pushUniqueText(descriptors, "AAC");
  } else if (/\b(opus)\b/.test(searchText)) {
    pushUniqueText(descriptors, "Opus");
  } else if (/\b(flac)\b/.test(searchText)) {
    pushUniqueText(descriptors, "FLAC");
  } else if (/\b(mp3|mpeg audio)\b/.test(searchText)) {
    pushUniqueText(descriptors, "MP3");
  }

  if (isForcedSubtitleTrack(track)) {
    pushUniqueText(descriptors, t("sub_forced_lang", {}, "Forced"));
  }
  if (isSdhSubtitleTrack(track)) {
    pushUniqueText(descriptors, "SDH");
  }
  if (isClosedCaptionTrack(track)) {
    pushUniqueText(descriptors, "CC");
  }
  if (/\b(commentary)\b/.test(searchText)) {
    pushUniqueText(descriptors, t("player.track.commentary", {}, "Commentary"));
  }
  if (/\b(audio description|audio-description|describes-video|describes video|descriptive)\b/.test(searchText)) {
    pushUniqueText(descriptors, t("player.track.audioDescription", {}, "Audio description"));
  }

  return descriptors;
}

// "FRC"/"FORC" only count as whole words; "forcé" is covered because é ends the word.
const FORCED_NAME_PATTERN = /forced|forzat|forzad|forçad|erzwungen|(?:^|[^a-z0-9])(?:frc|forc)(?:[^a-z0-9]|$)/;

function nameIndicatesForced(value) {
  return FORCED_NAME_PATTERN.test(cleanDisplayText(value).toLowerCase());
}

export function isForcedSubtitleTrack(track = {}) {
  if (
    hasTruthyTrackFlag(track, [
      "forced",
      "isForced",
      "is_forced",
      "forcedSubtitle",
      "forced_subtitle",
      "flagForced",
      "flag_forced",
      "defaultForced",
      "default_forced",
      "trackForced",
      "track_forced"
    ])
  ) {
    return true;
  }
  const searchText = getTrackMetadataStrings(track).join(" ").toLowerCase();
  // "frc" is also the Cajun French language code, so a label that only repeats
  // the language is not a name.
  const language = cleanDisplayText(getTrackLanguageValue(track)).toLowerCase();
  const hasForcedName =
    /\b(forced|forc)\b/.test(searchText) ||
    [track?.name, track?.label, track?.title].some(
      (value) => cleanDisplayText(value).toLowerCase() !== language && nameIndicatesForced(value)
    );
  // Match Android TV: anime releases commonly label forced dialogue tracks as
  // "Songs & Signs" without exposing "forced" in the track name.
  const isSongsAndSigns = searchText.includes("songs") && searchText.includes("sign");
  return hasForcedName || isSongsAndSigns;
}

// An address or an id often holds the film's title or a query: "reinforced" and "forced=0" do not mark a forced file.
const NOT_FORCED_PATTERN = /(?:rein|en|un)forced|forced(?:=|%3d)(?:0|false|no)(?![a-z0-9])/gi;

export function isForcedAddonSubtitle(subtitle = {}) {
  return [subtitle?.id, subtitle?.url, subtitle?.addonName, subtitle?.title, subtitle?.label].some((value) =>
    nameIndicatesForced(cleanDisplayText(value).replace(NOT_FORCED_PATTERN, " "))
  );
}

export function getSubtitleEntryLanguageSource(entry = {}) {
  const track = entry?.track || entry;
  const explicitLanguage = getTrackLanguageValue(track) || getTrackLanguageValue(entry);
  if (explicitLanguage) {
    const normalizedLanguage = normalizeTrackLanguageCode(explicitLanguage);
    const metadataLanguage = inferTrackLanguageCodeFromText(getTrackMetadataStrings(track).join(" "));
    if (normalizedLanguage?.split("-")[0] === "ms" && metadataLanguage === "id") {
      return "id";
    }
    return detectTrackLanguageVariant(track, explicitLanguage);
  }
  const secondaryLanguage = normalizeTrackLanguageCode(entry.secondary) ? entry.secondary : "";
  if (secondaryLanguage) {
    return secondaryLanguage;
  }
  const fallbackLabel = entry.label || entry.title || "";
  return isGenericSubtitleTrackLabel(fallbackLabel) ? "" : fallbackLabel;
}
