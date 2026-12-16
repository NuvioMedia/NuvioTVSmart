/* eslint-disable no-useless-escape, no-misleading-character-class, no-control-regex */
import {
  normalizeFilterRules,
  usenetIndexerDownloadAgent
} from "../../data/local/usenetSourcesStore.js";
import { usenetDownloadAgent } from "../../data/local/usenetSettingsStore.js";
import {
  parseStreamRankingFacts,
  streamRankingEngineFor,
  streamRankingLanguages,
  streamRankingProfileForSettings
} from "../streams/streamRanking.js";

export const GROUP_NAME = "Built-in Usenet";
const ITUNES_SOURCE_TAG = /(^|[^A-Za-z0-9])iT(?![A-Za-z0-9])/g;
const ITUNES_SOURCE_TEST = /(^|[^A-Za-z0-9])iT(?![A-Za-z0-9])/;

export const USENET_CRITERIA = [
  "RESOLUTION",
  "QUALITY",
  "ENCODE",
  "VISUAL",
  "AUDIO",
  "CHANNEL",
  "AUDIO_LANGUAGE",
  "SUBTITLE_LANGUAGE",
  "INDEXER",
  "SIZE",
  "AGE",
  "INDEXER_PRIORITY"
];

export const USENET_CRITERION_CHOICES = Object.freeze({
  RESOLUTION: [
    "2160p",
    "1440p",
    "1080p",
    "720p",
    "576p",
    "480p",
    "360p",
    "240p",
    "144p",
    "Unknown"
  ],
  QUALITY: [
    "BluRay REMUX",
    "BluRay",
    "WEB-DL",
    "WEBRip",
    "HDRip",
    "HC HD-Rip",
    "DVD REMUX",
    "DVDRip",
    "HDTV",
    "CAM",
    "TS",
    "TC",
    "SCR",
    "Unknown"
  ],
  ENCODE: ["AV1", "HEVC", "AVC", "VC-1", "XviD", "DivX", "MPEG-4", "Unknown"],
  VISUAL: [
    "HDR+DV",
    "DV Only",
    "HDR Only",
    "HDR10+",
    "HDR10",
    "DV",
    "HDR",
    "HLG",
    "10bit",
    "3D",
    "IMAX",
    "AI",
    "Upscaled",
    "SDR",
    "H-OU",
    "H-SBS",
    "Unknown"
  ],
  AUDIO: [
    "Atmos",
    "DD+",
    "DD",
    "DTS:X",
    "DTS-HD MA",
    "DTS-HD",
    "DTS-ES",
    "DTS",
    "TrueHD",
    "PCM",
    "Opus",
    "FLAC",
    "AAC",
    "Unknown"
  ],
  CHANNEL: ["1.0", "2.0", "2.1", "5.1", "6.1", "7.1", "Unknown"],
  AUDIO_LANGUAGE: [],
  SUBTITLE_LANGUAGE: [],
  INDEXER: [],
  SIZE: [],
  AGE: [],
  INDEXER_PRIORITY: []
});

export const USENET_LANGUAGE_ALIASES = Object.freeze({
  en: "en",
  eng: "en",
  english: "en",
  it: "it",
  ita: "it",
  italian: "it",
  italiano: "it",
  es: "es",
  spa: "es",
  esp: "es",
  spanish: "es",
  espanol: "es",
  castellano: "es",
  latino: "la",
  fr: "fr",
  fre: "fr",
  fra: "fr",
  french: "fr",
  truefrench: "fr",
  vostfr: "fr",
  de: "de",
  ger: "de",
  deu: "de",
  german: "de",
  deutsch: "de",
  pt: "pt",
  por: "pt",
  portuguese: "pt",
  portugues: "pt",
  pl: "pl",
  pol: "pl",
  polish: "pl",
  cs: "cs",
  cze: "cs",
  ces: "cs",
  czech: "cs",
  ja: "ja",
  jpn: "ja",
  japanese: "ja",
  ko: "ko",
  kor: "ko",
  korean: "ko",
  zh: "zh",
  chi: "zh",
  chinese: "zh",
  he: "he",
  heb: "he",
  hebrew: "he",
  ar: "ar",
  ara: "ar",
  arabic: "ar",
  ru: "ru",
  rus: "ru",
  russian: "ru",
  nl: "nl",
  dut: "nl",
  dutch: "nl",
  sv: "sv",
  swe: "sv",
  swedish: "sv",
  no: "no",
  nor: "no",
  norwegian: "no",
  da: "da",
  dan: "da",
  danish: "da",
  fi: "fi",
  fin: "fi",
  finnish: "fi",
  tr: "tr",
  tur: "tr",
  turkish: "tr",
  hu: "hu",
  hun: "hu",
  hungarian: "hu",
  ro: "ro",
  rum: "ro",
  ron: "ro",
  romanian: "ro",
  el: "el",
  gre: "el",
  ell: "el",
  greek: "el",
  multi: "multi",
  "multi audio": "multi",
  "multi subs": "multi",
  dual: "dual",
  "dual audio": "dual",
  dubbed: "dubbed",
  original: "original"
});

function token(pattern) {
  return new RegExp(`(^|[^a-z0-9])(?:${pattern})(?![a-z0-9])`, "i");
}

const YEAR = /(^|[^0-9a-zA-Z])((?:19|20)[0-9]{2})(?![0-9a-zA-Z])/g;
const EPISODE = /(^|[^a-z0-9])s[0-9]{1,3}(?:[ ._-]?e[0-9]{1,4})?(?![a-z0-9])/i;
const RESOLUTION = /(^|[^0-9a-z])(2160|1440|1080|720|576|480|360|240|144)[pi](?![a-z0-9])/i;
const FOUR_K = /\b4k\b/i;
const FULL_DISC =
  /(?:^|[ ._(\[-])(?:complete[ ._-]+(?:uhd[ ._-]+)?(?:blu-?ray|bd|dvd|mpeg)|bd(?:25|50|66|100)|bdmv|dvd[59]|iso)(?:$|[ ._)\]-])/i;
const NOT_DISC =
  /(?:^|[ ._-])(?:remux|[xh][ .]?26[45]|av1|re-?encode|[a-z]*rip|web-?dl)(?:$|[ ._-])/i;
const DVD = /(?:^|[ ._(\[-])(?:dvd[59r]?|complete[ ._-]+dvd)(?:$|[ ._)\]-])/i;
const ISO = /(?:^|[ ._(\[-])iso(?:$|[ ._)\]-])/i;
const UHD = /(?:^|[ ._(\[-])uhd(?:$|[ ._)\]-])/i;
const LOW_QUALITY =
  /(?:^|[ ._-])(?:cam|hdcam|telesync|telecine|hdts|ts|tc|scr|dvdscr)(?:$|[ ._-])/i;
const SEASON = /(?:^|[ ._-])(?:S|Season[ ._-]*)(\d{1,3})(?=$|[ ._-])/gi;
const SEASON_RANGE =
  /(?:^|[ ._-])(?:S|Season[ ._-]*)(\d{1,3})[ ._]*-[ ._]*(?:S|Season[ ._-]*)?(\d{1,3})(?=$|[ ._-])/gi;
const EPISODES = [
  /(?:^|[^a-z0-9])(?:S|Season[ ._-]*)(\d{1,3})[ ._-]*(?:Episodes?|Eps?|E)[ ._-]*(\d{1,3})(?!\d)/i,
  /(?:^|[^0-9])(\d{1,2})x(\d{1,3})(?!\d)/i
];
const EPISODE_NUMBER = /^(?:s\d{1,3}(?:e\d{1,4})*|e\d{1,4}|ep\d{1,4}|\d{1,2}x\d{1,3})$/i;
const RELEASE_TAGS = new Set([
  "german",
  "french",
  "truefrench",
  "vostfr",
  "ita",
  "italian",
  "spanish",
  "castellano",
  "latino",
  "multi",
  "dl",
  "dual",
  "dubbed",
  "subbed",
  "nordic",
  "dutch",
  "polish",
  "russian",
  "hindi",
  "korean",
  "japanese",
  "bluray",
  "bdrip",
  "brrip",
  "webrip",
  "web",
  "webdl",
  "hdtv",
  "hdrip",
  "dvdrip",
  "dvd",
  "remux",
  "uhd",
  "hdr",
  "hdr10",
  "dv",
  "dovi",
  "sdr",
  "x264",
  "x265",
  "h264",
  "h265",
  "hevc",
  "avc",
  "xvid",
  "av1",
  "imax",
  "extended",
  "unrated",
  "remastered",
  "proper",
  "repack",
  "internal",
  "limited",
  "directors",
  "uncut",
  "theatrical",
  "cam",
  "ts",
  "telesync",
  "hdcam",
  "dvdscr",
  "screener",
  "3d",
  "amzn",
  "nf",
  "dsnp",
  "hmax",
  "atvp",
  "us",
  "uk",
  "au",
  "ca",
  "nz"
]);
const RELEASE_MARKER =
  /^(?:(?:19|20)\d{2}|s\d{1,3}(?:e\d{1,4})*|e\d{1,4}|\d{1,2}x\d{1,3}|\d{3,4}[pi]|[48]k|\d{1,2}bit|season|complete)$/i;
const ARTICLES = new Set(["the", "a", "an"]);
const UMLAUTS = { ä: "ae", ö: "oe", ü: "ue", ø: "oe" };
const LETTERS = { ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", ł: "l", þ: "th", ı: "i" };
const APOSTROPHES = /['’‘`´ʼ]/g;

export function releaseSpelling(value = "", umlauts = true) {
  const text = String(value || "");
  let letters = "";
  for (const char of text) {
    const lower = char.toLowerCase();
    const spelled = (umlauts && UMLAUTS[lower]) || LETTERS[lower];
    if (spelled == null) {
      letters += char;
    } else {
      letters +=
        char === char.toUpperCase() && char !== char.toLowerCase()
          ? spelled.charAt(0).toUpperCase() + spelled.slice(1)
          : spelled;
    }
  }
  return letters
    .normalize("NFD")
    .replace(/([A-Za-z])[\u0300-\u036f]/g, "$1")
    .normalize("NFC")
    .replace(APOSTROPHES, "");
}

export function releaseWords(value = "", umlauts = true) {
  return releaseSpelling(value, umlauts)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(
      /[^A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u0370-\u1FFF\u0590-\u06FF\u0900-\u097F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]+/g,
      " "
    )
    .trim();
}

export function hasLatinLetter(value = "") {
  return /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/.test(String(value || ""));
}

function titleVariants(names = []) {
  const result = [];
  const seen = new Set();
  names.filter(Boolean).forEach((name) => {
    [releaseWords(name), releaseWords(name, false)].forEach((words) => {
      if (!words || seen.has(words)) return;
      seen.add(words);
      result.push(words.split(" "));
    });
  });
  return result;
}

function nameWords(names = []) {
  const result = [];
  const seen = new Set();
  names.filter(Boolean).forEach((name) => {
    const variants = [
      releaseWords(name),
      releaseWords(name, false),
      releaseWords(String(name).replace(/[^\x00-\x7F\u0300-\u036f]/g, ""))
    ];
    variants.forEach((value) => {
      const words = value.split(" ").filter((word) => word && !ARTICLES.has(word));
      if (
        !words.some((word) =>
          /[A-Za-z\u00C0-\u024F\u0370-\u1FFF\u0590-\u06FF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/.test(
            word
          )
        )
      )
        return;
      const key = words.join(" ");
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(new Set(words));
    });
  });
  return result;
}

function isNamedAs(name, title, series = false, strict = false) {
  if (!title.length || name.length < title.length) return false;
  for (let index = 0; index <= name.length - title.length; index += 1) {
    if (!title.every((word, offset) => name[index + offset] === word)) continue;
    if (series && title.length === 1) {
      const prefix = name.slice(0, index).filter((word) => !/^\d+$/.test(word));
      if (prefix.length > 1 || (prefix.length === 1 && ARTICLES.has(prefix[0]))) continue;
    }
    const before = name.slice(0, index);
    const leading =
      series && !strict
        ? !before.some((word) => EPISODE_NUMBER.test(word)) &&
          (title.length > 1 || !before.length || before.some((word) => !ARTICLES.has(word)))
        : before.every((word) => ARTICLES.has(word));
    const after = name.slice(index + title.length);
    const marker = after.findIndex((word) => RELEASE_TAGS.has(word) || RELEASE_MARKER.test(word));
    const yearMarker = marker > 0 && /^(?:19|20)\d{2}$/.test(after[marker]);
    const trailing =
      marker === 0 || !after.length || (!strict && !series && marker > 0 && yearMarker);
    if (leading && trailing) return true;
  }
  return false;
}

function titleWords(release = "") {
  if (!/(^|[^0-9a-zA-Z])(?:19|20)\d{2}(?![0-9a-zA-Z])/.test(release)) return new Set();
  const words = [];
  for (const word of releaseWords(release).split(" ")) {
    if (!word || RELEASE_TAGS.has(word) || RELEASE_MARKER.test(word)) break;
    if (!ARTICLES.has(word)) words.push(word);
  }
  return new Set(words);
}

function contradictsYear(release, year, titleWordsSet = []) {
  if (!year) return false;
  const years = Array.from(
    String(release).matchAll(/(^|[^A-Za-z0-9])((?:19|20)\d{2})(?![A-Za-z0-9])/g)
  ).map((match) => Number(match[2]));
  if (!years.length) return false;
  const titleSet = new Set(titleWordsSet);
  const titleYearValues = Array.from(titleSet).filter((word) => /^\d{4}$/.test(word));
  return (
    !years.some((value) => value >= year - 1 && value <= year + 1) &&
    years.some((value) => !titleYearValues.includes(String(value)))
  );
}

export function usenetPackSeasons(title = "") {
  if (EPISODES.some((pattern) => pattern.test(title))) return [];
  const result = [];
  for (const match of String(title).matchAll(SEASON_RANGE)) {
    const first = Number(match[1]);
    const last = Number(match[2]);
    if (last > first && last - first < 50) {
      for (let season = first; season <= last; season += 1) result.push(season);
    } else {
      result.push(first, last);
    }
  }
  for (const match of String(title).matchAll(SEASON)) {
    result.push(Number(match[1]));
  }
  return Array.from(new Set(result));
}

export function usenetEpisodeTemplate(title = "") {
  const matches = [];
  EPISODES.forEach((pattern) => {
    pattern.lastIndex = 0;
    const match = pattern.exec(title);
    pattern.lastIndex = 0;
    if (match) matches.push(match);
  });
  if (matches.length !== 1) return null;
  const match = matches[0];
  const after = title.slice(match.index + match[0].length);
  if (/^\s*\d{1,3}/.test(after)) return null;
  const tag = after.match(
    /(?:^|[ ._-])(?:2160|1080|720|576|480)[pi]|4k|uhd|web-?dl|web-?rip|blu-?ray|bdrip|hdtv|remux|[xh][ .]?26[45]|hevc|proper|repack/i
  );
  const rest = tag ? after.slice(tag.index) : after;
  return {
    template: `${title.slice(0, match.index)}S${Number(match[1])}E?${rest}`,
    episode: Number(match[2])
  };
}

export function usenetBingeGroup(title, series = true) {
  const name = String(title || "")
    .trim()
    .toLowerCase();
  if (!name) return null;
  if (!series) return `${GROUP_NAME}|${name}`;
  const template = usenetEpisodeTemplate(name)?.template;
  if (template) return `${GROUP_NAME}|${template}`;
  if (usenetPackSeasons(name).length) return `${GROUP_NAME}|${name}`;
  return null;
}

function parseLanguageAttributes(values = []) {
  const result = new Set();
  for (const attribute of Array.isArray(values) ? values : [values]) {
    for (const raw of String(attribute || "").split(/[,;/|]/)) {
      const label = raw.trim().toLowerCase().replace(/_/g, "-");
      if (!label) continue;
      const base = label.split("(")[0].split("-")[0].trim();
      const language = USENET_LANGUAGE_ALIASES[label] || USENET_LANGUAGE_ALIASES[base];
      if (language) result.add(language.toLowerCase());
    }
  }
  return result;
}

function tagPattern(pattern) {
  return new RegExp(`(^|[^A-Za-z0-9])(?:${pattern})(?![A-Za-z0-9])`, "i");
}

const MULTI_SUBS = tagPattern("multi[ ._-]*sub(?:title)?s?");
const AUDIO_TAG_PATTERNS = {
  dual: tagPattern("dual(?:[ ._-]*(?:audio|aac2?|ac3))?"),
  multi: tagPattern("multi(?:[ ._-]*audio)?"),
  dubbed: tagPattern("dub(?:s|bed|bing)?")
};
const YEAR_OR_EPISODE = tagPattern("(?:19|20)[0-9]{2}|s[0-9]{1,2}(?:e[0-9]{1,3})?");
const RESOLUTION_TAG = tagPattern("[0-9]{3,4}[pi]|4k");

function releaseTags(release, subtitles = false) {
  const tags = new Set(subtitles ? release.subtitleLanguages || [] : release.audioLanguages || []);
  const title = String(release.title || "");
  const marker = YEAR_OR_EPISODE.exec(title);
  const tail = marker ? title.slice(marker.index + marker[0].length) : title;
  if (subtitles) {
    if (MULTI_SUBS.test(tail)) tags.add("multi");
  } else {
    const audioTitle = tail.replace(new RegExp(MULTI_SUBS.source, "gi"), " ");
    for (const [code, pattern] of Object.entries(AUDIO_TAG_PATTERNS)) {
      if (pattern.test(audioTitle)) tags.add(code);
    }
    if (!(release.audioLanguages || []).size) {
      const languageTitle = audioTitle.replace(ITUNES_SOURCE_TAG, "$1 ");
      const resolutionMatch = RESOLUTION_TAG.exec(languageTitle);
      const start =
        tail !== title
          ? 0
          : resolutionMatch
            ? resolutionMatch.index + resolutionMatch[0].length
            : languageTitle.length;
      for (const word of languageTitle.matchAll(/[A-Za-z\u00C0-\u024F]+/g)) {
        const tokenValue = word[0].toLowerCase();
        if (
          (word.index >= start || tokenValue.length >= 3) &&
          !Object.prototype.hasOwnProperty.call(AUDIO_TAG_PATTERNS, tokenValue) &&
          tokenValue !== "original"
        ) {
          const language = USENET_LANGUAGE_ALIASES[tokenValue];
          if (language) tags.add(language.toLowerCase());
        }
      }
    }
  }
  if (!tags.size) tags.add("unknown");
  return tags;
}

function labelsTags(title = "") {
  const text = String(title).slice(0, 2048);
  const positions = [];
  YEAR.lastIndex = 0;
  const year = YEAR.exec(text);
  YEAR.lastIndex = 0;
  if (year && year.index > 0) positions.push(year.index);
  const episode = EPISODE.exec(text);
  if (episode) positions.push(episode.index);
  const resolution = RESOLUTION.exec(text);
  if (resolution) positions.push(resolution.index);
  if (!positions.length) return text;
  return text.slice(Math.min(...positions));
}

function audioCodecPattern(value) {
  return new RegExp(`(^|[^a-z0-9])(?:${value})(?:[ ._-]?([1-8])[ ._]([0-2]))?(?![a-z0-9])`, "i");
}
const AUDIO_CODEC_CHANNEL_DEFS = [
  ["TrueHD", audioCodecPattern("true[ ._-]?hd")],
  ["DTS:X", audioCodecPattern("dts[ ._:-]?x")],
  ["DTS-HD MA", audioCodecPattern("dts[ ._-]?hd[ ._-]?ma|dts[ ._-]?ma")],
  ["DTS-HD", audioCodecPattern("dts[ ._-]?hd(?:[ ._-]?hra)?")],
  ["DD+", audioCodecPattern("ddp|dd\\+|e[ ._-]?ac[ ._-]?3")],
  ["DD", audioCodecPattern("dd|ac[ ._-]?3")],
  ["DTS-ES", audioCodecPattern("dts[ ._-]?es")],
  ["DTS", audioCodecPattern("dts")],
  ["FLAC", audioCodecPattern("flac")],
  ["LPCM", audioCodecPattern("l?pcm")],
  ["AAC", audioCodecPattern("aac")],
  ["Opus", audioCodecPattern("opus")]
];
const CHANNELS = /(^|[^0-9])([1-8])[ ._]([0-2])(?![0-9])(?![ ._][0-9])/g;
const KNOWN_CHANNELS = new Set(["1.0", "2.0", "2.1", "5.1", "6.1", "7.1"]);
const CHANNEL_COUNT = token("([2678])ch");
const SPEAKERS = { 2: "2.0", 6: "5.1", 7: "6.1", 8: "7.1" };
const ATMOS = token("atmos");
const VISUAL_TAGS = [
  ["HDR10+", token("hdr10(?:[+]|plus)")],
  ["HDR10", token("hdr10(?![+])")],
  ["HLG", token("hlg")],
  ["10bit", token("10[ ._-]?bit")],
  ["3D", token("3d")],
  ["IMAX", token("imax")],
  ["AI", token("ai")],
  ["Upscaled", token("upscal(?:e|ed)")],
  ["H-OU", token("h[ ._-]?ou")],
  ["H-SBS", token("h[ ._-]?sbs")]
];
const QUALITY_TYPES = [
  ["DVD REMUX", token("dvd[ ._-]?remux|remux[ ._-]?dvd")],
  ["HC HD-Rip", token("hc[ ._-]?hd[ ._-]?rip")],
  ["HDRip", token("hd[ ._-]?rip")],
  ["TS", token("telesync|hdts|ts")],
  ["TC", token("telecine|hdtc|tc")],
  ["SCR", token("dvd[ ._-]?scr|scr|screener")]
];
const OTHER_ENCODES = [
  ["VC-1", token("vc[ ._-]?1")],
  ["XviD", token("xvid")],
  ["DivX", token("divx")],
  ["MPEG-4", token("mpeg[ ._-]?4")]
];
const SERVICES = [
  ["Prime", token("amzn")],
  ["Netflix", token("nf")],
  ["Apple TV+", token("atvp")],
  ["Disney+", token("dsnp")],
  ["Max", token("hmax|max")],
  ["Hulu", token("hulu")],
  ["Peacock", token("pcok")],
  ["Paramount+", token("pmtp")],
  ["Crunchyroll", token("cr")],
  ["Stan", token("stan")]
];

export function parseUsenetLabels(title = "") {
  const tags = labelsTags(title);
  const service = ITUNES_SOURCE_TEST.test(tags)
    ? "iTunes"
    : SERVICES.find(([, pattern]) => pattern.test(tags))?.[0] || null;
  const found = AUDIO_CODEC_CHANNEL_DEFS.find(([, pattern]) => pattern.test(tags));
  const match = found ? tags.match(found[1]) : null;
  let channels = match?.[2] ? `${match[2]}.${match[3]}` : "";
  if (!channels) {
    for (const item of tags.matchAll(CHANNELS)) {
      const candidate = `${item[2]}.${item[3]}`;
      if (KNOWN_CHANNELS.has(candidate)) {
        channels = candidate;
        break;
      }
    }
  }
  if (!channels) {
    const speakers = CHANNEL_COUNT.exec(tags);
    if (speakers) channels = SPEAKERS[speakers[1]] || "";
  }
  const audio =
    [found?.[0], channels, ATMOS.test(tags) ? "Atmos" : ""].filter(Boolean).join(" ") || null;
  const languageText = ITUNES_SOURCE_TEST.test(tags)
    ? tags.replace(ITUNES_SOURCE_TAG, "$1 ")
    : tags;
  const languages = Array.from(languageText.matchAll(/\b[a-z]{2,12}\b/gi))
    .map((entry) => USENET_LANGUAGE_ALIASES[entry[0].toLowerCase()])
    .filter(Boolean)
    .map((code) => code.toUpperCase())
    .filter((code, index, all) => all.indexOf(code) === index);
  const group = String(title).match(/-([a-z0-9][a-z0-9._]{1,24})(?:$|\.)/i)?.[1] || null;
  return { service, audio, languages, group };
}

export function parseUsenetFacts(title = "") {
  const rawTitle = String(title || "");
  const text = labelsTags(rawTitle);
  const lower = rawTitle.toLowerCase();
  const resolutionMatch = RESOLUTION.exec(rawTitle);
  const resolution = resolutionMatch
    ? Number(resolutionMatch[2])
    : FOUR_K.test(rawTitle)
      ? 2160
      : 0;
  let quality = "Unknown";
  if (FULL_DISC.test(rawTitle)) quality = "BluRay";
  else if (/remux/i.test(text)) quality = "BluRay REMUX";
  else if (/(blu-?ray|bdrip|brrip)/i.test(text)) quality = "BluRay";
  else if (/web-?dl|webdl/i.test(text)) quality = "WEB-DL";
  else if (/web-?rip/i.test(text)) quality = "WEBRip";
  else if (/hd-?rip/i.test(text)) quality = "HDRip";
  else if (/hd-?rip|hcrip/i.test(text)) quality = "HC HD-Rip";
  else if (/dvd-?rip/i.test(text)) quality = "DVDRip";
  else if (/hdtv/i.test(text)) quality = "HDTV";
  else quality = QUALITY_TYPES.find(([, pattern]) => pattern.test(text))?.[0] || "Unknown";
  if (quality === "Unknown") {
    if (/\bcam\b/i.test(text)) quality = "CAM";
    else if (/\bts\b/i.test(text)) quality = "TS";
    else if (/\btc\b/i.test(text)) quality = "TC";
    else if (/\bscr\b/i.test(text)) quality = "SCR";
  }
  let encode = /(av1)/i.test(text)
    ? "AV1"
    : /(hevc|h[ .]?265|x265)/i.test(text)
      ? "HEVC"
      : /(avc|h[ .]?264|x264)/i.test(text)
        ? "AVC"
        : OTHER_ENCODES.find(([, pattern]) => pattern.test(text))?.[0] || "Unknown";
  const visual = new Set();
  for (const [name, pattern] of VISUAL_TAGS) {
    if (pattern.test(text)) visual.add(name);
  }
  if (/(^|[^a-z0-9])(dv|dovi|dolby[ ._-]?vision)([^a-z0-9]|$)/i.test(text)) visual.add("DV");
  if (
    /(^|[^a-z0-9])(hdr|hdr10plus|hdr10\+|hlg)([^a-z0-9]|$)/i.test(text) ||
    visual.has("HDR10") ||
    visual.has("HDR10+")
  ) {
    visual.add("HDR");
  }
  if (/(^|[^a-z0-9])sdr([^a-z0-9]|$)/i.test(text)) visual.add("SDR");
  if (visual.has("DV") && visual.has("HDR")) visual.add("HDR+DV");
  else if (visual.has("DV")) visual.add("DV Only");
  else if (visual.has("HDR")) visual.add("HDR Only");
  const audio = new Set();
  const channels = new Set();
  for (const [name, pattern] of AUDIO_CODEC_CHANNEL_DEFS) {
    const match = text.match(pattern);
    if (!match) continue;
    audio.add(name === "LPCM" ? "PCM" : name);
    if (match[2]) channels.add(`${match[2]}.${match[3]}`);
  }
  if (ATMOS.test(text)) audio.add("Atmos");
  text.replace(new RegExp(CHANNELS.source, CHANNELS.flags), "");
  for (const item of text.matchAll(new RegExp(CHANNELS.source, CHANNELS.flags))) {
    const value = `${item[2]}.${item[3]}`;
    if (KNOWN_CHANNELS.has(value)) channels.add(value);
  }
  for (const item of text.matchAll(new RegExp(CHANNEL_COUNT.source, "gi"))) {
    const value = SPEAKERS[item[2]];
    if (value) channels.add(value);
  }
  const facts = {
    resolution,
    quality,
    encode,
    visual,
    audio,
    channels,
    filterTags: {
      QUALITY: new Set([quality]),
      ENCODE: new Set([encode]),
      VISUAL: visual,
      AUDIO: audio,
      CHANNEL: channels
    },
    lowQuality: LOW_QUALITY.test(rawTitle),
    fullDisc: FULL_DISC.test(rawTitle) && !NOT_DISC.test(rawTitle),
    packSeasons: usenetPackSeasons(rawTitle),
    labels: parseUsenetLabels(rawTitle),
    title: rawTitle,
    lower
  };
  facts.blurayLabel =
    !facts.fullDisc || DVD.test(rawTitle)
      ? null
      : `${resolution >= 2160 || UHD.test(rawTitle) ? "UHD BLU-RAY" : "BLU-RAY"}${ISO.test(rawTitle) ? " ISO" : ""}`;
  facts.audioTags = releaseTags(facts, false);
  facts.subtitleTags = releaseTags(facts, true);
  return facts;
}

export function normalizeUsenetRelease(value = {}, indexer = {}) {
  const title = String(value.title || "").trim();
  const release = {
    title,
    nzbUrl: String(value.nzbUrl || "").trim(),
    size: Math.max(0, Number(value.size) || 0),
    publishedAt: Math.max(0, Number(value.publishedAt) || 0),
    indexerId: String(value.indexerId || indexer.id || ""),
    indexerName: String(value.indexerName || indexer.name || ""),
    passworded: Boolean(value.passworded),
    audioLanguages:
      value.audioLanguages instanceof Set
        ? value.audioLanguages
        : parseLanguageAttributes(value.audioLanguages),
    subtitleLanguages:
      value.subtitleLanguages instanceof Set
        ? value.subtitleLanguages
        : parseLanguageAttributes(value.subtitleLanguages),
    originalLanguage: value.originalLanguage || null,
    indexerMetadata: value.indexerMetadata || {
      name: indexer.name || null,
      aggregator: indexer.metadata?.aggregator || null,
      host: indexer.metadata?.host || null,
      url: indexer.metadata?.url || null,
      tagline: indexer.metadata?.tagline || null
    },
    imdbId: value.imdbId ?? null,
    tmdbId: value.tmdbId ?? null,
    tvdbId: value.tvdbId ?? null
  };
  Object.defineProperty(release, "_facts", {
    value: parseUsenetFacts(title),
    enumerable: false,
    configurable: true
  });
  return release;
}

export function releaseFacts(release = {}) {
  if (release._facts) return release._facts;
  const facts = parseUsenetFacts(release.title || "");
  Object.defineProperty(release, "_facts", {
    value: facts,
    enumerable: false,
    configurable: true
  });
  return facts;
}

export function usenetEpisodeSize(release, seasonEpisodes = null) {
  const facts = releaseFacts(release);
  if (!facts.packSeasons.length || !seasonEpisodes || release.size <= 0) return release.size;
  let episodes = 0;
  for (const season of facts.packSeasons) {
    const count = Number(seasonEpisodes[season]);
    if (!(count > 0)) return release.size;
    episodes += count;
  }
  return episodes > 0 ? Math.floor(release.size / episodes) : release.size;
}

function moreEpisodes(match, title) {
  const first = match[2];
  const rest = title.slice((match.index || 0) + match[0].length);
  if (/^[ ._-]*\d{1,2}[ ._:-]\d{2}[ ._-]*[AP]\.?M(?![A-Z])/i.test(rest)) return [];
  const firstNumber = Number(first);
  let previous = firstNumber;
  const result = [];
  const nextPattern =
    /(?:[ ._]*(?:(?:-|to|,|&|and|\+)[ ._]*(?:(?:Episodes?|Eps?|E)[ ._-]*)?|(?:Episodes?|Eps?|E)[ ._-]*))(\d{1,3})/gi;
  let next;
  while ((next = nextPattern.exec(rest))) {
    const number = Number(next[1]);
    const marked = /E/i.test(next[0]);
    if (number <= previous || (!marked && next[1].length < first.length)) break;
    const delimiter = next[0].trimStart().replace(/^[ ._]*/, "");
    result.push({ number, ranged: delimiter.startsWith("-") || /^to/i.test(delimiter) });
    previous = number;
  }
  return result;
}

function releaseNamesEpisode(episode, match, title) {
  let previous = Number(match[2]);
  if (episode === previous) return true;
  for (const entry of moreEpisodes(match, title)) {
    if (
      episode === entry.number ||
      (entry.ranged && episode >= previous && episode <= entry.number)
    )
      return true;
    previous = entry.number;
  }
  return false;
}

export function usenetMatchesRelease(
  release,
  request = {},
  idSearch = false,
  requireNumbering = false
) {
  const title = release.title || "";
  const facts = releaseFacts(release);
  const series = Boolean(request.series);
  const titles = titleVariants([request.title, request.originalTitle].filter(Boolean));
  if (!idSearch) {
    const name = releaseWords(title).split(" ");
    const matchedTitle = titles.find((titleWordsValue) => isNamedAs(name, titleWordsValue, series));
    if (!matchedTitle) return false;
    if (!series && request.year != null && contradictsYear(title, request.year, matchedTitle))
      return false;
  } else if (
    !series &&
    request.year != null &&
    contradictsYear(title, request.year, titles.flat())
  ) {
    return false;
  }
  if (series) {
    for (const pattern of EPISODES) {
      pattern.lastIndex = 0;
      const match = pattern.exec(title);
      pattern.lastIndex = 0;
      if (match) {
        return (
          Number(match[1]) === Number(request.season) &&
          request.episode != null &&
          releaseNamesEpisode(Number(request.episode), match, title)
        );
      }
    }
    if (facts.packSeasons.length) return facts.packSeasons.includes(Number(request.season));
    return Boolean(idSearch && !requireNumbering);
  }
  return true;
}

export function usenetFilterQueryResults(
  request = {},
  releases = [],
  rejectConflictingIds = true,
  strictTitleMatching = false
) {
  if (!releases.length || (!rejectConflictingIds && !strictTitleMatching)) return releases;
  const titles = strictTitleMatching
    ? titleVariants(
        [request.title, request.originalTitle, ...(request.otherTitles || [])].filter(Boolean)
      )
    : [];
  const imdb = request.imdbId ? Number(String(request.imdbId).replace(/^tt/, "")) : null;
  const tmdb = request.tmdbId ? Number(request.tmdbId) : null;
  const tvdb = request.tvdbId ? Number(request.tvdbId) : null;
  const agrees = (expected, actual) =>
    expected != null && actual != null ? expected === actual : null;
  return releases.filter((release) => {
    const agreements = [
      agrees(imdb, release.imdbId),
      agrees(tmdb, release.tmdbId),
      agrees(tvdb, release.tvdbId)
    ].filter((value) => value != null);
    const conflict = agreements.includes(false);
    if (rejectConflictingIds && conflict) return false;
    if (!strictTitleMatching || (!conflict && agreements.includes(true))) return true;
    const name = releaseWords(release.title).split(" ");
    return titles.some((title) => isNamedAs(name, title, Boolean(request.series), true));
  });
}

export function usenetSeriesResultsOf(show = {}, releases = []) {
  if (show.year == null) return releases;
  const titles = titleVariants([show.title, show.originalTitle].filter(Boolean));
  const ownWords = new Set(titles.flat());
  const fits = (year) => {
    if (show.seasonYear != null) {
      return [show.year, show.seasonYear].some((value) => Math.abs(year - value) <= 1);
    }
    return (
      year >= show.year - 1 &&
      (show.lastYear == null || year <= Math.max(show.lastYear, show.year) + 1)
    );
  };
  const countries = new Set(show.countries || []);
  const countryTags = { us: "US", uk: "GB", au: "AU", ca: "CA", nz: "NZ" };
  return releases.filter((release) => {
    const facts = releaseFacts(release);
    const name = releaseWords(release.title).split(" ").filter(Boolean);
    const head = (() => {
      const result = [];
      for (const word of name) {
        if (RELEASE_TAGS.has(word) || /^\d{3,4}[pi]$/i.test(word)) break;
        result.push(word);
      }
      return result;
    })();
    const marker = name.findIndex((word) => EPISODE_NUMBER.test(word) || word === "season");
    const headWords = marker >= 0 ? name.slice(0, marker) : head;
    const years = [];
    headWords.forEach((word, index) => {
      if (!/^(?:19|20)\d{2}$/.test(word) || ownWords.has(word)) return;
      if (index + 1 < headWords.length && /^(?:19|20)\d{2}$/.test(headWords[index + 1])) return;
      if (index > 0 && /^(?:19|20)\d{2}$/.test(headWords[index - 1])) return;
      years.push(Number(word));
    });
    if (marker >= 0) {
      let next = marker;
      while (next < name.length && EPISODE_NUMBER.test(name[next])) next += 1;
      const word = name[next];
      if (word && /^(?:19|20)\d{2}$/.test(word) && !ownWords.has(word)) years.push(Number(word));
    }
    const releaseCountries = headWords.map((word) => countryTags[word]).filter(Boolean);
    const anotherYear = years.length > 0 && !years.some(fits) && facts.packSeasons.length <= 1;
    const anotherCountry =
      releaseCountries.length > 0 &&
      !releaseCountries.some((country) => countries.has(country)) &&
      countries.size > 0 &&
      (show.namesakes || []).length > 0;
    if (anotherYear || anotherCountry) return false;
    if (!titles.some((title) => isNamedAs(name, title, true))) return true;
    return true;
  });
}

export function usenetIdResultsOf(movie = {}, releases = []) {
  const ofYear = releases.filter((release) => usenetMatchesRelease(release, movie, true));
  if (!movie.otherTitles) return ofYear;
  const own = nameWords([movie.title, movie.originalTitle].filter(Boolean));
  if (!own.length) return ofYear;
  const names = [...own, ...nameWords(movie.otherTitles)];
  const unique = [];
  const seen = new Set();
  names.forEach((set) => {
    const key = Array.from(set).sort().join(" ");
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(set);
    }
  });
  return ofYear.filter((release) => {
    const words = titleWords(release.title);
    if (!words.size) return true;
    const intersectCount = (a, b) => Array.from(a).filter((word) => b.has(word)).length;
    return (
      unique.some((name) => intersectCount(words, name) * 2 > name.size) ||
      own.some((name) => intersectCount(words, name) * 2 > words.size)
    );
  });
}

export function languageMatchesUsenet(actual, selected, originalLanguage = null) {
  const track = actual === "original" && originalLanguage ? originalLanguage : actual;
  const choice = selected === "original" && originalLanguage ? originalLanguage : selected;
  return (
    String(track).toLowerCase() === String(choice).toLowerCase() ||
    String(track)
      .toLowerCase()
      .startsWith(`${String(choice).toLowerCase()}-`)
  );
}

export function usenetFilterRuleNeedsOriginal(rules, sortActive = false) {
  const data = normalizeFilterRules(rules);
  return (
    ["required", "excluded", "included"].some((field) => data[field].includes("original")) ||
    (sortActive && data.preferred.includes("original"))
  );
}

function criterionTags(release, criterion) {
  const facts = releaseFacts(release);
  if (criterion === "AUDIO_LANGUAGE") return release.audioTags || facts.audioTags;
  if (criterion === "SUBTITLE_LANGUAGE") return release.subtitleTags || facts.subtitleTags;
  if (criterion === "INDEXER") return new Set([release.indexerId]);
  if (criterion === "RESOLUTION")
    return new Set([facts.resolution > 0 ? `${facts.resolution}p` : "Unknown"]);
  return facts.filterTags[criterion]?.size ? facts.filterTags[criterion] : new Set(["Unknown"]);
}

function ruleMatches(tags, choice, language, originalLanguage) {
  if (language) {
    return Array.from(tags).some((tag) => languageMatchesUsenet(tag, choice, originalLanguage));
  }
  return tags.has(choice);
}

export function usenetRulesIncludes(rules, tags, language, originalLanguage = null) {
  const data = normalizeFilterRules(rules);
  return data.included.some((choice) => ruleMatches(tags, choice, language, originalLanguage));
}

export function usenetRulesAllow(rules, tags, language, originalLanguage = null) {
  const data = normalizeFilterRules(rules);
  if (
    data.required.length &&
    !data.required.some((choice) => ruleMatches(tags, choice, language, originalLanguage))
  ) {
    return false;
  }
  if (language) {
    return Array.from(tags).some((tag) =>
      data.excluded.every((choice) => !languageMatchesUsenet(tag, choice, originalLanguage))
    );
  }
  return Array.from(tags).every((tag) => !data.excluded.includes(tag));
}

export function usenetRulesRank(rules, tags, language, originalLanguage = null) {
  const data = normalizeFilterRules(rules);
  const index = data.preferred.findIndex((choice) =>
    ruleMatches(tags, choice, language, originalLanguage)
  );
  return index < 0 ? data.preferred.length : index;
}

export function configRules(config, criterion) {
  if (criterion === "AUDIO_LANGUAGE") {
    return normalizeFilterRules(
      config.audioLanguageFilters || {
        preferred: config.preferredAudioLanguage ? [config.preferredAudioLanguage] : []
      }
    );
  }
  if (criterion === "SUBTITLE_LANGUAGE") {
    return normalizeFilterRules(
      config.subtitleLanguageFilters || {
        preferred: config.preferredSubtitleLanguage ? [config.preferredSubtitleLanguage] : []
      }
    );
  }
  if (criterion === "INDEXER" && config.categoryFilters?.INDEXER) {
    const ids = new Set((config.indexers || []).map((indexer) => indexer.id));
    const saved = normalizeFilterRules(config.categoryFilters.INDEXER);
    return normalizeFilterRules({
      ...saved,
      required: saved.required.filter((id) => ids.has(id)),
      excluded: saved.excluded.filter((id) => ids.has(id)),
      included: saved.included.filter((id) => ids.has(id)),
      preferred: saved.preferred.filter((id) => ids.has(id))
    });
  }
  return normalizeFilterRules(config.categoryFilters?.[criterion] || {});
}

export function effectivePriorityCriteria(config = {}) {
  const all = USENET_CRITERIA.filter((key) => !["SIZE", "AGE", "INDEXER_PRIORITY"].includes(key));
  if (Array.isArray(config.sortPriority) && config.sortPriority.length) {
    return config.sortPriority.filter(
      (key, index, list) => USENET_CRITERIA.includes(key) && list.indexOf(key) === index
    );
  }
  return all.filter((criterion) => {
    const rules = configRules(config, criterion);
    return rules.sortEnabled && rules.preferred.length > 0;
  });
}

export function criterionLanguage(criterion) {
  return criterion === "AUDIO_LANGUAGE" || criterion === "SUBTITLE_LANGUAGE";
}

export function usenetReleaseTags(release, criterion) {
  return criterionTags(release, criterion);
}

export function usenetSortComparator(config = {}, seasonEpisodes = null) {
  const priority = new Map(
    (config.indexers || []).map((indexer) => [indexer.id, indexer.priority])
  );
  const preferredCriteria = effectivePriorityCriteria(config);
  const comparators = [];
  for (const criterion of preferredCriteria) {
    if (criterion === "SIZE") {
      comparators.push((left, right) => {
        const a = usenetEpisodeSize(left, seasonEpisodes);
        const b = usenetEpisodeSize(right, seasonEpisodes);
        const av = a > 0 ? (config.smallestFirst ? a : -a) : Number.MAX_SAFE_INTEGER;
        const bv = b > 0 ? (config.smallestFirst ? b : -b) : Number.MAX_SAFE_INTEGER;
        return av - bv;
      });
    } else if (criterion === "AGE") {
      comparators.push((left, right) => {
        const a =
          left.publishedAt > 0
            ? config.oldestFirst
              ? left.publishedAt
              : -left.publishedAt
            : Number.MAX_SAFE_INTEGER;
        const b =
          right.publishedAt > 0
            ? config.oldestFirst
              ? right.publishedAt
              : -right.publishedAt
            : Number.MAX_SAFE_INTEGER;
        return a - b;
      });
    } else if (criterion === "INDEXER_PRIORITY") {
      comparators.push(
        (left, right) =>
          (priority.get(left.indexerId) ?? Number.MAX_SAFE_INTEGER) -
          (priority.get(right.indexerId) ?? Number.MAX_SAFE_INTEGER)
      );
    } else {
      const rules = configRules(config, criterion);
      if (!rules.preferred.length) continue;
      comparators.push(
        (left, right) =>
          usenetRulesRank(
            rules,
            criterionTags(left, criterion),
            criterionLanguage(criterion),
            left.originalLanguage
          ) -
          usenetRulesRank(
            rules,
            criterionTags(right, criterion),
            criterionLanguage(criterion),
            right.originalLanguage
          )
      );
    }
  }
  return comparators;
}

function compareByChain(comparators, left, right) {
  for (const compare of comparators) {
    const result = compare(left, right);
    if (result !== 0) return result;
  }
  return 0;
}

export function usenetConfigNeedsOriginal(config = {}) {
  const audioRules = configRules(config, "AUDIO_LANGUAGE");
  const subtitleRules = configRules(config, "SUBTITLE_LANGUAGE");
  const criteria = effectivePriorityCriteria(config);
  return (
    usenetFilterRuleNeedsOriginal(audioRules, criteria.includes("AUDIO_LANGUAGE")) ||
    usenetFilterRuleNeedsOriginal(subtitleRules, criteria.includes("SUBTITLE_LANGUAGE"))
  );
}

export function usenetWithoutDuplicates(releases = [], config = {}, seasonEpisodes = null) {
  const order = new Map((config.indexers || []).map((indexer, index) => [indexer.id, index]));
  const preferred = usenetSortComparator(config, seasonEpisodes);
  const byIndexer = (left, right) =>
    (order.get(left.indexerId) ?? Number.MAX_SAFE_INTEGER) -
    (order.get(right.indexerId) ?? Number.MAX_SAFE_INTEGER);
  const comparators = [...preferred, byIndexer];
  const groups = new Map();
  releases.forEach((release) => {
    const name = release.title
      .toLowerCase()
      .replace(
        /[^A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF\u0370-\u1FFF\u0590-\u06FF\u0900-\u097F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]+/g,
        " "
      )
      .trim();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(release);
  });
  const result = [];
  groups.forEach((copies) => {
    if (copies.length === 1) {
      result.push(copies[0]);
      return;
    }
    const allowed = copies.filter(
      (copy) => usenetArrange([copy], config, { seasonEpisodes }).length
    );
    const pool = allowed.length ? allowed : copies;
    pool.sort((left, right) => compareByChain(comparators, left, right));
    result.push(pool[0]);
  });
  return result;
}

export function usenetArrange(
  releases = [],
  config = {},
  { now = Date.now(), seasonEpisodes = null, rank = () => 0, series = false, onScored = null } = {}
) {
  const criteria = USENET_CRITERIA.filter((key) =>
    [
      "RESOLUTION",
      "QUALITY",
      "ENCODE",
      "VISUAL",
      "AUDIO",
      "CHANNEL",
      "AUDIO_LANGUAGE",
      "SUBTITLE_LANGUAGE",
      "INDEXER"
    ].includes(key)
  );
  const rules = Object.fromEntries(
    criteria.map((criterion) => [criterion, configRules(config, criterion)])
  );
  const include = criteria.filter((criterion) => rules[criterion].included.length > 0);
  const restrictions = criteria.filter(
    (criterion) => rules[criterion].required.length > 0 || rules[criterion].excluded.length > 0
  );
  const priority = new Map(
    (config.indexers || []).map((indexer) => [indexer.id, indexer.priority])
  );
  const limit =
    config.maxResults === 0
      ? Number.MAX_SAFE_INTEGER
      : Math.max(1, Number(config.maxResults) || 50);
  const filtered = releases.filter((release) => {
    if (release.passworded) return false;
    if (
      include.some((criterion) =>
        usenetRulesIncludes(
          rules[criterion],
          criterionTags(release, criterion),
          criterionLanguage(criterion),
          release.originalLanguage
        )
      )
    ) {
      return true;
    }
    for (const criterion of restrictions) {
      if (
        !usenetRulesAllow(
          rules[criterion],
          criterionTags(release, criterion),
          criterionLanguage(criterion),
          release.originalLanguage
        )
      ) {
        return false;
      }
    }
    const facts = releaseFacts(release);
    const size = usenetEpisodeSize(release, seasonEpisodes);
    if (config.excludeLowQuality && facts.lowQuality) return false;
    if (config.excludeFullDisc && facts.fullDisc) return false;
    if (config.minResolution && facts.resolution < config.minResolution) return false;
    if (config.maxSizeGb && !(size > 0 && size <= config.maxSizeGb * 1024 * 1024 * 1024))
      return false;
    if (
      config.maxAgeDays &&
      !(release.publishedAt > 0 && now - release.publishedAt <= config.maxAgeDays * 86400000)
    )
      return false;
    return true;
  });
  const rankingProfile = streamRankingProfileForSettings(config.ranking);
  if (rankingProfile) {
    const useLanguages =
      (rankingProfile.preferredLanguages || []).length > 0 ||
      (rankingProfile.rules || []).some(
        (rule) =>
          rule?.enabled !== false &&
          (rule?.conditions || []).some((condition) => condition.field === "LANGUAGE")
      );
    const distinct = [];
    const seenUrls = new Set();
    filtered.forEach((release) => {
      if (seenUrls.has(release.nzbUrl)) return;
      seenUrls.add(release.nzbUrl);
      distinct.push(release);
    });
    const candidates = distinct.map((release) => {
      const parsed = parseStreamRankingFacts(release.title);
      const titleLanguages = streamRankingLanguages(release.title);
      const audioLanguages = release.audioLanguages?.size ? release.audioLanguages : titleLanguages;
      const size = usenetEpisodeSize(release, seasonEpisodes);
      return {
        value: release,
        key: release.nzbUrl,
        facts: {
          ...parsed,
          knownLanguages: useLanguages ? audioLanguages : null,
          sizeBytes: size > 0 ? size : null,
          publishedAt: release.publishedAt > 0 ? release.publishedAt : null,
          indexer: release.indexerName || "",
          mediaType: series ? "series" : "movie"
        },
        reliability: rank(release),
        indexerOrder: priority.get(release.indexerId) ?? Number.MAX_SAFE_INTEGER
      };
    });
    const preference = (left, right) =>
      compareByChain(usenetSortComparator(config, seasonEpisodes), left, right);
    const rankedAll = streamRankingEngineFor(rankingProfile).rank(candidates, now, preference);
    if (onScored) rankedAll.forEach((result) => onScored(result));
    return rankedAll.slice(0, limit).map((result) => result.candidate.value);
  }
  const preferred = usenetSortComparator(config, seasonEpisodes);
  const primary = (() => {
    switch (String(config.sort || "QUALITY").toUpperCase()) {
      case "LARGEST":
        return (left, right) =>
          usenetEpisodeSize(right, seasonEpisodes) - usenetEpisodeSize(left, seasonEpisodes);
      case "SMALLEST":
        return (left, right) => {
          const a = usenetEpisodeSize(left, seasonEpisodes);
          const b = usenetEpisodeSize(right, seasonEpisodes);
          return (a > 0 ? a : Number.MAX_SAFE_INTEGER) - (b > 0 ? b : Number.MAX_SAFE_INTEGER);
        };
      case "NEWEST":
        return (left, right) => right.publishedAt - left.publishedAt;
      case "INDEXER":
        return (left, right) =>
          (priority.get(left.indexerId) ?? Number.MAX_SAFE_INTEGER) -
          (priority.get(right.indexerId) ?? Number.MAX_SAFE_INTEGER);
      case "QUALITY":
      default:
        return (left, right) => {
          const resolution = releaseFacts(right).resolution - releaseFacts(left).resolution;
          if (resolution) return resolution;
          return usenetEpisodeSize(right, seasonEpisodes) - usenetEpisodeSize(left, seasonEpisodes);
        };
    }
  })();
  const ranked = new Map(filtered.map((release) => [release, rank(release)]));
  const sorted = filtered.slice().sort((left, right) => {
    const a = ranked.get(left);
    const b = ranked.get(right);
    if (a !== b) return a - b;
    const preferredResult = compareByChain(preferred, left, right);
    if (preferredResult !== 0) return preferredResult;
    const primaryResult = primary(left, right);
    if (primaryResult !== 0) return primaryResult;
    const priorityResult =
      (priority.get(left.indexerId) ?? Number.MAX_SAFE_INTEGER) -
      (priority.get(right.indexerId) ?? Number.MAX_SAFE_INTEGER);
    if (priorityResult !== 0) return priorityResult;
    const resolutionResult = releaseFacts(right).resolution - releaseFacts(left).resolution;
    if (resolutionResult !== 0) return resolutionResult;
    const sizeResult =
      usenetEpisodeSize(right, seasonEpisodes) - usenetEpisodeSize(left, seasonEpisodes);
    if (sizeResult !== 0) return sizeResult;
    return left.title.localeCompare(right.title) || left.nzbUrl.localeCompare(right.nzbUrl);
  });
  const seen = new Set();
  return sorted
    .filter((release) => {
      if (seen.has(release.nzbUrl)) return false;
      seen.add(release.nzbUrl);
      return true;
    })
    .slice(0, limit);
}

export function usenetKeyReferencePattern() {
  return /\{indexer-key:([^}]+)\}/g;
}

export function usenetWithoutApiKeys(nzbUrl, config = {}) {
  const keys = (config.indexers || [])
    .filter((indexer) => String(indexer.apiKey || "").length >= 8)
    .sort((left, right) => right.apiKey.length - left.apiKey.length);
  return keys.reduce(
    (url, indexer) => String(url).split(indexer.apiKey).join(`{indexer-key:${indexer.id}}`),
    String(nzbUrl || "")
  );
}

export function usenetKeptLinkIndexer(stored = "", config = {}) {
  usenetKeyReferencePattern().lastIndex = 0;
  const match = usenetKeyReferencePattern().exec(String(stored || ""));
  return match ? (config.indexers || []).find((indexer) => indexer.id === match[1]) || null : null;
}

export function usenetWithApiKeys(stored = "", config = {}) {
  let missing = false;
  const pattern = usenetKeyReferencePattern();
  const url = String(stored || "").replace(pattern, (_match, id) => {
    const key = (config.indexers || []).find((indexer) => indexer.id === id)?.apiKey || "";
    if (!key) missing = true;
    return key;
  });
  return missing ? null : url;
}

export function formatUsenetStream(release, config = {}, options = {}) {
  const facts = releaseFacts(release);
  const {
    series = false,
    failed = false,
    played = false,
    pack = false,
    seasonEpisodes = null,
    searched = null,
    runtimeMinutes = null,
    sizeBadge = false,
    rank = 0
  } = options;
  const episodeShare =
    facts.packSeasons.length && pack ? usenetEpisodeSize(release, seasonEpisodes) : null;
  const share = episodeShare && episodeShare !== release.size ? episodeShare : null;
  const gb = (bytes) => `${(Number(bytes) / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  const season = facts.packSeasons.length === 1;
  const sizeLabel =
    release.size <= 0
      ? null
      : !pack
        ? sizeBadge
          ? null
          : gb(release.size)
        : share && season
          ? `${gb(release.size)} whole season (~${gb(share)} per episode)`
          : share
            ? `${gb(release.size)} whole pack (~${gb(share)} per episode)`
            : season
              ? `${gb(release.size)} (whole season)`
              : `${gb(release.size)} (whole pack)`;
  const age =
    release.publishedAt > 0
      ? `${Math.max(0, Math.floor((Date.now() - release.publishedAt) / 86400000))}d`
      : null;
  const bitrate = (() => {
    const bytes = pack ? share : release.size;
    const minutes = Number(runtimeMinutes);
    if (!(bytes > 0) || !(minutes > 0)) return null;
    const mbps = (bytes * 8) / (minutes * 60) / 1_000_000;
    if (mbps < 0.1 || mbps > 150) return null;
    return `${pack ? "~" : ""}${mbps < 10 ? mbps.toFixed(1) : Math.round(mbps)} Mbps`;
  })();
  const pixels = facts.resolution;
  const resolutionLabel = pixels >= 2160 ? "4K" : pixels > 0 ? `${pixels}p` : null;
  const qualityLabel =
    facts.quality === "Unknown" ? null : facts.quality.replace("BluRay REMUX", "Remux");
  const labels = facts.labels;
  const video = [resolutionLabel, labels.service, qualityLabel].filter(Boolean).join(" ") || null;
  const visual =
    [
      "DV" in facts.visual || facts.visual.has("DV") ? "DV" : null,
      facts.visual.has("HDR10+") ? "HDR10+" : facts.visual.has("HDR") ? "HDR" : null
    ]
      .filter(Boolean)
      .join(" ") || null;
  const codec = facts.encode === "Unknown" ? null : facts.encode;
  const name = [video, visual, codec].filter(Boolean).join(" • ") || "Usenet";
  const languageLabel = labels.languages.length
    ? labels.languages.length <= 2
      ? labels.languages.join("+")
      : `${labels.languages.slice(0, 2).join("+")} +${labels.languages.length - 2}`
    : null;
  const details = [
    labels.audio,
    languageLabel,
    sizeLabel,
    bitrate,
    age,
    release.indexerName || null,
    !config.showReleaseNames ? labels.group : null
  ]
    .filter(Boolean)
    .join(" • ");
  const indexer = (config.indexers || []).find((entry) => entry.id === release.indexerId);
  const downloadAgent = indexer
    ? usenetIndexerDownloadAgent(indexer, usenetDownloadAgent())
    : usenetDownloadAgent();
  const headers =
    downloadAgent && downloadAgent !== usenetDownloadAgent()
      ? { request: { "User-Agent": downloadAgent } }
      : null;
  const badges = [];
  if (failed)
    badges.push({
      name: "UNAVAILABLE",
      tagColor: "#6C757D",
      textColor: "#FFFFFF",
      tagStyle: "LABEL"
    });
  else if (played)
    badges.push({
      name: "AVAILABLE",
      tagColor: "#198754",
      textColor: "#FFFFFF",
      tagStyle: "LABEL"
    });
  if (pack)
    badges.push({
      name: "SEASON PACK",
      tagColor: "#6F42C1",
      textColor: "#FFFFFF",
      tagStyle: "LABEL"
    });
  if (facts.blurayLabel)
    badges.push({
      name: facts.blurayLabel,
      tagColor: "#0B5ED7",
      textColor: "#FFFFFF",
      tagStyle: "LABEL"
    });
  const behaviorHints = {};
  const bingeGroup = usenetBingeGroup(release.title, series);
  if (bingeGroup) behaviorHints.bingeGroup = bingeGroup;
  if ((share || release.size) > 0) behaviorHints.videoSize = share || release.size;
  if (headers) behaviorHints.proxyHeaders = headers;
  return {
    id: `usenet:${release.indexerId}:${release.nzbUrl}`,
    name,
    title: release.title,
    description: [config.showReleaseNames ? release.title : null, details || null]
      .filter(Boolean)
      .join("\n"),
    descriptionText: details,
    url: null,
    externalUrl: null,
    ytId: null,
    infoHash: null,
    fileIdx: null,
    nzbUrl: release.nzbUrl,
    servers: options.servers || [],
    publishedAt: release.publishedAt || undefined,
    usenetSeason: searched?.season ?? null,
    usenetEpisode: searched?.episode ?? null,
    quality: facts.resolution > 0 ? `${facts.resolution}p` : null,
    qualityValue: facts.resolution || -1,
    builtInUsenetRank: rank,
    builtInUsenet: true,
    addonGroupNameOverride: String(config.customAddonName || "").trim() || null,
    behaviorHints: Object.keys(behaviorHints).length ? behaviorHints : null,
    badges,
    indexerId: release.indexerId,
    indexerName: release.indexerName,
    releaseTitle: release.title,
    releaseSize: release.size,
    releasePublishedAt: release.publishedAt,
    releaseFacts: facts,
    streamOrigin: { kind: "usenet" }
  };
}

export function usenetOutcomeRank(failed, available, availableFirst) {
  if (failed) return 2;
  if (available && availableFirst) return 0;
  return 1;
}
