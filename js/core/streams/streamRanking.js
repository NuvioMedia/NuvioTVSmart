// Android StreamRanking.kt / StreamRankingPresets.kt, ported for built-in Usenet.
export const STREAM_RANKING_GIB = 1073741824;

export const STREAM_RANKING_PRESETS = Object.freeze({
  ORIGINAL: "ORIGINAL",
  BALANCED: "BALANCED",
  BEST_QUALITY: "BEST_QUALITY",
  SMALLER_FILES: "SMALLER_FILES",
  HD_SDR: "HD_SDR",
  CUSTOM: "CUSTOM"
});

export const STREAM_RANKING_LANGUAGES = Object.freeze([
  "en",
  "ja",
  "de",
  "fr",
  "nl",
  "es",
  "it",
  "pt",
  "ko",
  "zh",
  "hi",
  "ru",
  "uk",
  "ar",
  "he",
  "pl",
  "tr",
  "multi",
  "dual"
]);

export const DEFAULT_STREAM_RANKING_SETTINGS = Object.freeze({
  preset: "ORIGINAL",
  custom: null,
  preferredLanguage: ""
});

const RANKING_FIELD = {
  TITLE: "TITLE",
  GROUP: "GROUP",
  QUALITY: "QUALITY",
  RESOLUTION: "RESOLUTION",
  CODEC: "CODEC",
  VISUAL: "VISUAL",
  AUDIO: "AUDIO",
  LANGUAGE: "LANGUAGE",
  INDEXER: "INDEXER",
  SIZE_GB: "SIZE_GB",
  AGE_DAYS: "AGE_DAYS",
  MEDIA_TYPE: "MEDIA_TYPE"
};
const RANKING_OPERATOR = {
  IS: "IS",
  IS_NOT: "IS_NOT",
  CONTAINS: "CONTAINS",
  MATCHES: "MATCHES",
  AT_LEAST: "AT_LEAST",
  AT_MOST: "AT_MOST"
};
const RANKING_ACTION = { BOOST: "BOOST", EXCLUDE: "EXCLUDE", REQUIRE: "REQUIRE" };
const QUALITY_VALUES = { REMUX: 7, BLURAY: 6, WEB_DL: 5, WEBRIP: 4, HDTV: 3, DVD: 2, CAM: 1 };
const NUMERIC_FIELDS = new Set(["SIZE_GB", "AGE_DAYS", "RESOLUTION"]);

export function normalizeStreamRankingSettings(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const rawPreset = String(source.preset || "ORIGINAL")
    .trim()
    .toUpperCase();
  const preset = Object.values(STREAM_RANKING_PRESETS).includes(rawPreset) ? rawPreset : "ORIGINAL";
  const language = String(source.preferredLanguage || "")
    .trim()
    .toLowerCase();
  return {
    preset,
    custom: source.custom && typeof source.custom === "object" ? source.custom : null,
    preferredLanguage: STREAM_RANKING_LANGUAGES.includes(language) ? language : ""
  };
}

function condition(field, operator, value) {
  return { field, operator, value };
}
function isCondition(field, value) {
  return condition(field, RANKING_OPERATOR.IS, value);
}
function groupRule(name, qualities, names, score) {
  return {
    name,
    enabled: true,
    action: RANKING_ACTION.BOOST,
    score,
    matchAny: false,
    minimumRemaining: 0,
    conditions: [
      condition(RANKING_FIELD.QUALITY, RANKING_OPERATOR.IS, qualities),
      condition(RANKING_FIELD.GROUP, RANKING_OPERATOR.IS, names)
    ]
  };
}
function rule(name, score, conditions, extra = {}) {
  return {
    name,
    enabled: true,
    action: RANKING_ACTION.BOOST,
    score,
    matchAny: false,
    minimumRemaining: 0,
    conditions,
    ...extra
  };
}

const GROUP_RULES = [
  groupRule(
    "Remux • leading groups",
    "REMUX",
    "3L,ATELiER,BiZKiT,BLURANiUM,BMF,CiNEPHiLES,FraMeSToR,PiRAMiDHEAD,PmP,WiLDCAT,ZQ",
    300
  ),
  groupRule("Remux • established groups", "REMUX", "NCmt,playBD,SiCFoI,SURFINBIRD,TEPES", 200),
  groupRule(
    "Remux • other recommended groups",
    "REMUX",
    "12GaugeShotgun,decibeL,EPSiLON,HiFi,iFT,KRaLiMaRKo,NTb,PTP,SumVision,TOA,TRiToN",
    100
  ),
  groupRule(
    "WEB • leading groups",
    "WEB_DL,WEBRIP",
    "ABBIE,AJP69,APEX,PAXA,PEXA,XEPA,BLUTONiUM,BYNDR,CMRG,CRFW,CRUD,FLUX,GNOME,HONE,KiNGS,Kitsune,MADSKY,NOSiViD,NTb,NTG,RAWR,SiC,TEPES,TheFarm,ZoroSenpai",
    300
  ),
  groupRule(
    "WEB • established groups",
    "WEB_DL,WEBRIP",
    "dB,Flights,MiU,monkee,MZABI,PHOENiX,playWEB,SbR,SMURF,TOMMY,XEBEC,4KBEC,CEBEX",
    200
  ),
  groupRule(
    "WEB • other recommended groups",
    "WEB_DL,WEBRIP",
    "BLOOM,Dooky,GNOMiSSiON,NINJACENTRAL,NPMS,ROCCaT,SiGMA,SLiGNOME,SwAgLaNdEr",
    100
  ),
  groupRule(
    "Blu-ray • leading groups",
    "BLURAY",
    "ATELiER,BBQ,BMF,c0kE,Chotab,CRiSC,CtrlHD,D-Z0N3,Dariush,decibeL,DON,EbP,EDPH,Geek,LolHD,NCmt,PTer,TayTO,TDD,TnP,VietHD,ZQ,ZoroSenpai,MainFrame,W4NK3R",
    250
  )
];
const COMPRESSED_GROUPS = "aXXo,MeGusta,mSD,mHD,nHD,nSD,YIFY,YTS";
const UPSCALE_PATTERN = "(?:^|[ ._-])(?:upscaled?|ai[ ._-]?enhanced|ai[ ._-]?upscale)(?:$|[ ._-])";
const BASE_RULES = [
  ...GROUP_RULES,
  rule(
    "Avoid heavily compressed groups when alternatives exist",
    0,
    [isCondition(RANKING_FIELD.GROUP, COMPRESSED_GROUPS)],
    {
      action: RANKING_ACTION.EXCLUDE,
      minimumRemaining: 5
    }
  ),
  rule(
    "Avoid labelled upscales when alternatives exist",
    0,
    [condition(RANKING_FIELD.TITLE, RANKING_OPERATOR.MATCHES, UPSCALE_PATTERN)],
    { action: RANKING_ACTION.EXCLUDE, minimumRemaining: 5 }
  ),
  rule("Heavily compressed release group", -1000, [
    isCondition(RANKING_FIELD.GROUP, COMPRESSED_GROUPS)
  ]),
  rule("Repack / proper", 15, [
    condition(
      RANKING_FIELD.TITLE,
      RANKING_OPERATOR.MATCHES,
      "(?:^|[ ._-])(?:repack[0-9]*|proper[0-9]*)(?:$|[ ._-])"
    )
  ]),
  rule("Hybrid HDR / Dolby Vision", 10, [isCondition(RANKING_FIELD.VISUAL, "HDR_DV")]),
  rule("Lossless / immersive audio", 10, [isCondition(RANKING_FIELD.AUDIO, "ATMOS,TRUEHD,DTS_HD")]),
  rule("Upscale / AI label", -500, [
    condition(RANKING_FIELD.TITLE, RANKING_OPERATOR.MATCHES, UPSCALE_PATTERN)
  ])
];
function tier(name, resolution, qualities) {
  return {
    name,
    resolutions: [resolution],
    qualities: Array.isArray(qualities) ? qualities : [qualities]
  };
}
const QUALITY_TIERS = [
  tier("4K remux", 2160, ["REMUX"]),
  tier("4K Blu-ray encode", 2160, ["BLURAY"]),
  tier("1080p remux", 1080, ["REMUX"]),
  tier("4K WEB-DL", 2160, ["WEB_DL"]),
  tier("4K WEBRip", 2160, ["WEBRIP"]),
  tier("1080p Blu-ray encode", 1080, ["BLURAY"]),
  tier("1080p WEB-DL", 1080, ["WEB_DL"]),
  tier("1080p WEBRip", 1080, ["WEBRIP"]),
  tier("720p and HD", 720, ["REMUX", "BLURAY", "WEB_DL", "WEBRIP", "HDTV"]),
  tier("Other known HD", 2160, ["REMUX", "BLURAY", "WEB_DL", "WEBRIP", "HDTV"])
];
const BALANCED_PROFILE = {
  version: 1,
  name: "Balanced",
  tiers: QUALITY_TIERS,
  preferredMovieSizeGb: 30,
  preferredEpisodeSizeGb: 5,
  rules: BASE_RULES,
  topPerBucket: 3,
  sort: [
    { key: "SIZE_PREFERENCE", descending: true },
    { key: "TIER", descending: true },
    { key: "SCORE", descending: true },
    { key: "LANGUAGE", descending: true },
    { key: "SIZE", descending: false }
  ],
  preferredLanguages: []
};
const BEST_QUALITY_PROFILE = {
  ...BALANCED_PROFILE,
  name: "Best Quality",
  preferredMovieSizeGb: 0,
  preferredEpisodeSizeGb: 0,
  topPerBucket: 4,
  sort: [
    { key: "TIER", descending: true },
    { key: "SCORE", descending: true },
    { key: "LANGUAGE", descending: true },
    { key: "SIZE", descending: true }
  ]
};
const SMALLER_FILES_PROFILE = {
  ...BALANCED_PROFILE,
  name: "Smaller Files",
  preferredMovieSizeGb: 12,
  preferredEpisodeSizeGb: 2,
  topPerBucket: 2,
  tiers: [
    tier("1080p WEB-DL", 1080, ["WEB_DL"]),
    tier("1080p WEBRip", 1080, ["WEBRIP"]),
    tier("1080p Blu-ray encode", 1080, ["BLURAY"]),
    tier("4K WEB-DL", 2160, ["WEB_DL"]),
    tier("4K WEBRip", 2160, ["WEBRIP"]),
    tier("720p and HD", 720, ["REMUX", "BLURAY", "WEB_DL", "WEBRIP", "HDTV"]),
    tier("1080p remux", 1080, ["REMUX"]),
    tier("4K Blu-ray encode", 2160, ["BLURAY"]),
    tier("4K remux", 2160, ["REMUX"])
  ],
  rules: [
    ...BASE_RULES,
    rule("Efficient video codec", 30, [isCondition(RANKING_FIELD.CODEC, "HEVC,AV1")])
  ]
};
const HD_SDR_PROFILE = {
  ...SMALLER_FILES_PROFILE,
  name: "1080p / SDR",
  tiers: [
    tier("1080p WEB-DL", 1080, ["WEB_DL"]),
    tier("1080p Blu-ray encode", 1080, ["BLURAY"]),
    tier("1080p WEBRip", 1080, ["WEBRIP"]),
    tier("720p and HD", 720, ["WEB_DL", "BLURAY", "WEBRIP", "HDTV"]),
    ...QUALITY_TIERS
  ],
  sort: [
    { key: "SCORE", descending: true },
    ...SMALLER_FILES_PROFILE.sort.filter((item) => item.key !== "SCORE")
  ],
  rules: [
    ...BASE_RULES,
    rule("Prefer HD without HDR or Dolby Vision labels", 3000, [
      condition(RANKING_FIELD.RESOLUTION, RANKING_OPERATOR.AT_LEAST, "720"),
      condition(RANKING_FIELD.RESOLUTION, RANKING_OPERATOR.AT_MOST, "1080"),
      isCondition(RANKING_FIELD.VISUAL, "NO_HDR_LABEL")
    ]),
    rule("Prefer AVC video", 30, [isCondition(RANKING_FIELD.CODEC, "AVC")]),
    rule("Prefer AAC or Dolby Digital Plus audio", 20, [
      isCondition(RANKING_FIELD.AUDIO, "AAC,DDP")
    ])
  ]
};

export function originalStreamRankingProfile(sort = "QUALITY") {
  const primary =
    String(sort || "QUALITY").toUpperCase() === "LARGEST"
      ? [{ key: "SIZE", descending: true }]
      : String(sort || "QUALITY").toUpperCase() === "SMALLEST"
        ? [{ key: "SIZE", descending: false }]
        : String(sort || "QUALITY").toUpperCase() === "NEWEST"
          ? [{ key: "AGE", descending: true }]
          : String(sort || "QUALITY").toUpperCase() === "INDEXER"
            ? [{ key: "INDEXER", descending: true }]
            : [
                { key: "RESOLUTION", descending: true },
                { key: "SIZE", descending: true }
              ];
  const seen = new Set();
  const sortKeys = [
    ...primary,
    { key: "INDEXER", descending: true },
    { key: "RESOLUTION", descending: true },
    { key: "SIZE", descending: true }
  ].filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
  return {
    version: 1,
    name: "Current sorting",
    tiers: [],
    sort: sortKeys,
    preferredLanguages: [],
    preferredMovieSizeGb: 0,
    preferredEpisodeSizeGb: 0,
    topPerBucket: 0,
    rules: []
  };
}

export function streamRankingProfilePreset(preset) {
  switch (String(preset || "").toUpperCase()) {
    case "BEST_QUALITY":
      return BEST_QUALITY_PROFILE;
    case "SMALLER_FILES":
      return SMALLER_FILES_PROFILE;
    case "HD_SDR":
      return HD_SDR_PROFILE;
    case "BALANCED":
      return BALANCED_PROFILE;
    default:
      return BALANCED_PROFILE;
  }
}

/** Android StreamRankingSettings.profile. Null means the original Usenet sorter. */
export function streamRankingProfileForSettings(settings = {}) {
  const normalized = normalizeStreamRankingSettings(settings);
  if (normalized.preset === "ORIGINAL") return null;
  if (normalized.preset === "CUSTOM") {
    return normalized.custom && typeof normalized.custom === "object" ? normalized.custom : null;
  }
  const base = streamRankingProfilePreset(normalized.preset);
  if (!normalized.preferredLanguage) return base;
  return {
    ...base,
    preferredLanguages: [normalized.preferredLanguage],
    sort: [
      { key: "LANGUAGE", descending: true },
      ...(base.sort || []).filter((item) => item.key !== "LANGUAGE")
    ]
  };
}

const ITUNES_SOURCE_TAG = /(^|[^A-Za-z0-9])iT(?![A-Za-z0-9])/g;
function tokenPattern(value) {
  return new RegExp(`(?:^|[^a-z0-9])(?:${value})(?:$|[^a-z0-9])`, "i");
}
const LANGUAGE_PATTERNS = [
  ["en", tokenPattern("english|eng|en")],
  ["ja", tokenPattern("japanese|jpn|ja")],
  ["de", tokenPattern("german|ger|deu|de")],
  ["fr", tokenPattern("french|fre|fra|vff|vfq|truefrench|fr")],
  ["nl", tokenPattern("dutch|nld|nederlands|nl")],
  ["es", tokenPattern("spanish|spa|castellano|es")],
  ["it", tokenPattern("italian|ita|it")],
  ["pt", tokenPattern("portuguese|por|ptbr|pt")],
  ["ko", tokenPattern("korean|kor|ko")],
  ["zh", tokenPattern("chinese|chi|zho|mandarin|zh")],
  ["hi", tokenPattern("hindi|hin|hi")],
  ["ru", tokenPattern("russian|rus|ru")],
  ["uk", tokenPattern("ukrainian|ukr")],
  ["ar", tokenPattern("arabic|ara")],
  ["he", tokenPattern("hebrew|heb")],
  ["pl", tokenPattern("polish|pol")],
  ["tr", tokenPattern("turkish|tur")],
  ["multi", tokenPattern("multi|multi[ ._-]?audio")],
  ["dual", tokenPattern("dual|dual[ ._-]?audio")]
];
const RANKING_RESOLUTION = /(?:^|[^0-9])(2160|1440|1080|720|576|480|360|240|144)p?(?:$|[^0-9])/i;
const RANKING_EXTENSION = /\.(?:mkv|mp4|m2ts|ts|nzb)$/i;
const RANKING_PATTERNS = {
  uhd: tokenPattern("4k|uhd"),
  remux: tokenPattern("remux"),
  bluray: tokenPattern("blu[ ._-]?ray|b[dr]rip|bdremux|b[dr]mv"),
  webDl: tokenPattern("web[ ._-]?dl|webdl"),
  web: tokenPattern("web"),
  webRip: tokenPattern("web[ ._-]?rip"),
  hdtv: tokenPattern("hdtv"),
  dvd: tokenPattern("dvd|dvdrip|dvdremux"),
  cam: tokenPattern("cam|hdcam|telesync|telecine|hdts|ts|tc|scr|dvdscr"),
  hevc: tokenPattern("hevc|[xh][ ._-]?265|h265"),
  avc: tokenPattern("avc|[xh][ ._-]?264|h264"),
  av1: tokenPattern("av1"),
  dv: tokenPattern("dv|dovi|dolby[ ._-]?vision"),
  hdr: tokenPattern("hdr|hdr10|hdr10plus|hdr10\\+|hlg"),
  hdrPlus: tokenPattern("hdr10plus|hdr10\\+"),
  sdr: tokenPattern("sdr"),
  atmos: tokenPattern("atmos"),
  trueHd: tokenPattern("true[ ._-]?hd"),
  dtsHd: tokenPattern("dts[ ._-]?(?:hd|x)"),
  ddp: tokenPattern("ddp|e[ ._-]?ac3|dd\\+"),
  aac: tokenPattern("aac"),
  group: /-((?:D-Z0N3)|[a-z0-9][a-z0-9._]{1,31})$/i,
  animeGroup: /^\[([a-z][a-z0-9 _-]{1,30})\]/i
};

export function streamRankingLanguages(title = "") {
  const languageTitle = String(title || "").replace(ITUNES_SOURCE_TAG, "$1 ");
  return new Set(
    LANGUAGE_PATTERNS.filter(([, pattern]) => pattern.test(languageTitle)).map(([code]) => code)
  );
}

export function parseStreamRankingFacts(title = "") {
  const raw = String(title || "");
  const text = raw.slice(0, 2048).replace(RANKING_EXTENSION, "");
  const resolutionMatch = text.match(RANKING_RESOLUTION);
  const resolution = resolutionMatch
    ? Number(resolutionMatch[1])
    : RANKING_PATTERNS.uhd.test(text)
      ? 2160
      : 0;
  let quality = "UNKNOWN";
  if (RANKING_PATTERNS.cam.test(text)) quality = "CAM";
  else if (RANKING_PATTERNS.remux.test(text)) quality = "REMUX";
  else if (RANKING_PATTERNS.bluray.test(text)) quality = "BLURAY";
  else if (RANKING_PATTERNS.webRip.test(text)) quality = "WEBRIP";
  else if (RANKING_PATTERNS.webDl.test(text)) quality = "WEB_DL";
  else if (RANKING_PATTERNS.hdtv.test(text)) quality = "HDTV";
  else if (RANKING_PATTERNS.dvd.test(text)) quality = "DVD";
  else if (RANKING_PATTERNS.web.test(text)) quality = "WEB_DL";
  const hasDv = RANKING_PATTERNS.dv.test(text);
  const hasHdr = RANKING_PATTERNS.hdr.test(text);
  const visual = new Set();
  if (hasDv) {
    visual.add(hasHdr ? "HDR_DV" : "DV_ONLY");
    visual.add("DV");
  }
  if (hasHdr) visual.add("HDR");
  if (RANKING_PATTERNS.hdrPlus.test(text)) visual.add("HDR10_PLUS");
  if (RANKING_PATTERNS.sdr.test(text)) visual.add("SDR");
  if (!hasDv && !hasHdr) visual.add("NO_HDR_LABEL");
  const audio = new Set();
  if (RANKING_PATTERNS.atmos.test(text)) audio.add("ATMOS");
  if (RANKING_PATTERNS.trueHd.test(text)) audio.add("TRUEHD");
  if (RANKING_PATTERNS.dtsHd.test(text)) audio.add("DTS_HD");
  if (RANKING_PATTERNS.ddp.test(text)) audio.add("DDP");
  if (RANKING_PATTERNS.aac.test(text)) audio.add("AAC");
  const suffix = text.match(RANKING_PATTERNS.group);
  const prefix = text.match(RANKING_PATTERNS.animeGroup);
  const group = suffix ? suffix[1] : prefix ? prefix[1] : "";
  return {
    title: raw.slice(0, 2048),
    resolution,
    quality,
    codec: RANKING_PATTERNS.hevc.test(text)
      ? "HEVC"
      : RANKING_PATTERNS.av1.test(text)
        ? "AV1"
        : RANKING_PATTERNS.avc.test(text)
          ? "AVC"
          : "UNKNOWN",
    visual,
    audio,
    knownLanguages: null,
    group,
    sizeBytes: null,
    publishedAt: null,
    indexer: "",
    mediaType: "movie"
  };
}

function factsLanguages(facts) {
  return facts.knownLanguages || streamRankingLanguages(facts.title);
}

function conditionMatches(source, facts, now) {
  const numericValue =
    source.field === "RESOLUTION"
      ? Number(facts.resolution)
      : source.field === "SIZE_GB"
        ? facts.sizeBytes == null
          ? null
          : facts.sizeBytes / STREAM_RANKING_GIB
        : source.field === "AGE_DAYS"
          ? facts.publishedAt == null
            ? null
            : Math.max(0, now - facts.publishedAt) / 86400000
          : null;
  if (NUMERIC_FIELDS.has(source.field)) {
    if (numericValue == null) return false;
    const requested = Number(source.value);
    if (!Number.isFinite(requested)) return false;
    switch (source.operator) {
      case "IS":
        return numericValue === requested;
      case "IS_NOT":
        return numericValue !== requested;
      case "AT_LEAST":
        return numericValue >= requested;
      case "AT_MOST":
        return numericValue <= requested;
      default:
        return false;
    }
  }
  const values = String(source.value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  let actual;
  switch (source.field) {
    case "TITLE":
      actual = [facts.title];
      break;
    case "GROUP":
      actual = facts.group ? [facts.group] : [];
      break;
    case "QUALITY":
      actual = [facts.quality];
      break;
    case "CODEC":
      actual = [facts.codec];
      break;
    case "VISUAL":
      actual = Array.from(facts.visual || []);
      break;
    case "AUDIO":
      actual = Array.from(facts.audio || []);
      break;
    case "LANGUAGE":
      actual = Array.from(factsLanguages(facts));
      break;
    case "INDEXER":
      actual = facts.indexer ? [facts.indexer] : [];
      break;
    case "MEDIA_TYPE":
      actual = [facts.mediaType || "movie"];
      break;
    default:
      actual = [];
  }
  if (!actual.length) return false;
  switch (source.operator) {
    case "IS":
      return actual.some((item) => values.includes(String(item).toLowerCase()));
    case "IS_NOT":
      return actual.every((item) => !values.includes(String(item).toLowerCase()));
    case "CONTAINS":
      return actual.some((item) =>
        String(item)
          .toLowerCase()
          .includes(String(source.value || "").toLowerCase())
      );
    case "MATCHES": {
      try {
        const regex = new RegExp(String(source.value || ""), "i");
        return actual.some((item) => regex.test(String(item)));
      } catch (_) {
        return false;
      }
    }
    default:
      return false;
  }
}

function ruleMatches(source, facts, now) {
  const conditions = Array.isArray(source.conditions) ? source.conditions : [];
  if (!conditions.length) return false;
  return source.matchAny
    ? conditions.some((item) => conditionMatches(item, facts, now))
    : conditions.every((item) => conditionMatches(item, facts, now));
}

export function streamRankingSizeAsShown(bytes) {
  return Math.round(Number(bytes || 0) / (STREAM_RANKING_GIB / 100));
}

export class StreamRankingEngine {
  constructor(profile = {}) {
    this.profile = profile;
    const rules = (Array.isArray(profile.rules) ? profile.rules : []).filter(
      (item) => item?.enabled !== false
    );
    this.scoring = rules.filter((item) => String(item.action || "BOOST").toUpperCase() === "BOOST");
    this.filtering = rules.filter(
      (item) => String(item.action || "BOOST").toUpperCase() !== "BOOST"
    );
  }

  rank(candidates = [], now = Date.now(), preference = null) {
    let accepted = candidates;
    for (const source of this.filtering) {
      const action = String(source.action || "BOOST").toUpperCase();
      const filtered = accepted.filter(
        (candidate) => ruleMatches(source, candidate.facts, now) === (action === "REQUIRE")
      );
      const minimum = Number(source.minimumRemaining || 0);
      if (
        minimum === 0 ||
        filtered.filter((candidate) => Number(candidate.reliability || 1) < 2).length >= minimum
      ) {
        accepted = filtered;
      }
    }
    const priorityCompare = (left, right) => {
      const reliability = Number(left.reliability || 1) - Number(right.reliability || 1);
      if (reliability !== 0) return reliability;
      return preference ? preference(left.value, right.value) : 0;
    };
    const tiers = Array.isArray(this.profile.tiers) ? this.profile.tiers : [];
    const preferredLanguages = Array.isArray(this.profile.preferredLanguages)
      ? this.profile.preferredLanguages
      : [];
    const profileSort = Array.isArray(this.profile.sort) ? this.profile.sort : [];
    const ranked = accepted
      .map((candidate) => {
        const facts = candidate.facts;
        const matching = this.scoring.filter((source) => ruleMatches(source, facts, now));
        const score = matching.reduce((sum, item) => sum + Number(item.score || 0), 0);
        const tierIndex = tiers.findIndex(
          (item) =>
            (!item.resolutions?.length || item.resolutions.includes(Number(facts.resolution))) &&
            (!item.qualities?.length || item.qualities.includes(facts.quality))
        );
        const languageIndex = preferredLanguages.findIndex((code) =>
          factsLanguages(facts).has(String(code).toLowerCase())
        );
        const preferredSize =
          facts.mediaType === "series"
            ? Number(this.profile.preferredEpisodeSizeGb || 0)
            : Number(this.profile.preferredMovieSizeGb || 0);
        const keys = {
          TIER: tierIndex < 0 ? 0 : tiers.length - tierIndex,
          SCORE: score,
          LANGUAGE: languageIndex < 0 ? 0 : preferredLanguages.length - languageIndex,
          SIZE_PREFERENCE:
            preferredSize > 0 &&
            facts.sizeBytes != null &&
            facts.sizeBytes > preferredSize * STREAM_RANKING_GIB
              ? 0
              : 1,
          RESOLUTION: facts.resolution > 0 ? Number(facts.resolution) : undefined,
          QUALITY: QUALITY_VALUES[facts.quality],
          SIZE: facts.sizeBytes == null ? undefined : streamRankingSizeAsShown(facts.sizeBytes),
          AGE: facts.publishedAt == null ? undefined : Number(facts.publishedAt),
          INDEXER: -Number(candidate.indexerOrder || 0)
        };
        return {
          candidate,
          score,
          tier: tiers[tierIndex]?.name || null,
          matches: matching.map((item) => item.name),
          overflow: false,
          keys
        };
      })
      .sort((left, right) => {
        let compared = priorityCompare(left.candidate, right.candidate);
        for (const sort of profileSort) {
          if (compared !== 0) break;
          const a = left.keys[sort.key];
          const b = right.keys[sort.key];
          if (a === undefined && b === undefined) compared = 0;
          else if (a === undefined) compared = 1;
          else if (b === undefined) compared = -1;
          else compared = (a - b) * (sort.descending === false ? 1 : -1);
        }
        if (compared === 0) {
          compared = String(left.candidate.facts.title).localeCompare(
            String(right.candidate.facts.title),
            undefined,
            { sensitivity: "base" }
          );
        }
        if (compared === 0) {
          compared = String(left.candidate.key || "").localeCompare(
            String(right.candidate.key || "")
          );
        }
        return compared;
      });
    const topPerBucket = Number(this.profile.topPerBucket || 0);
    if (!topPerBucket) {
      return ranked.map((item) => ({
        candidate: item.candidate,
        score: item.score,
        tier: item.tier,
        matches: item.matches,
        overflow: false
      }));
    }
    const counts = new Map();
    const leaders = [];
    const overflow = [];
    ranked.forEach((item) => {
      const bucket = `${item.candidate.reliability || 1}:${item.candidate.facts.resolution}:${item.candidate.facts.quality}`;
      const count = counts.get(bucket) || 0;
      counts.set(bucket, count + 1);
      if (count < topPerBucket) leaders.push(item);
      else overflow.push({ ...item, overflow: true });
    });
    return [...leaders, ...overflow]
      .sort((left, right) => priorityCompare(left.candidate, right.candidate))
      .map((item) => ({
        candidate: item.candidate,
        score: item.score,
        tier: item.tier,
        matches: item.matches,
        overflow: item.overflow
      }));
  }
}

const rankingEngines = new Map();
export function streamRankingEngineFor(profile) {
  const key = JSON.stringify(profile);
  let engine = rankingEngines.get(key);
  if (!engine) {
    engine = new StreamRankingEngine(profile);
    if (rankingEngines.size >= 8) {
      const first = rankingEngines.keys().next().value;
      rankingEngines.delete(first);
    }
    rankingEngines.set(key, engine);
  }
  return engine;
}
