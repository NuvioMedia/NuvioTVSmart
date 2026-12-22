export const MDBLIST_RATING_STATUS = Object.freeze({
  CERTIFIED_FRESH: "certified-fresh",
  FRESH: "fresh",
  ROTTEN: "rotten",
  VERIFIED_HOT: "verified-hot",
  HOT: "hot",
  STALE: "stale"
});

function normalizeKeywordName(keyword) {
  const rawName =
    typeof keyword === "string"
      ? keyword
      : keyword && typeof keyword === "object"
        ? keyword.name
        : "";
  return String(rawName || "")
    .trim()
    .toLowerCase()
    .split(".")
    .pop();
}

function validRatingValue(value) {
  if (value == null || String(value).trim() === "") {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 && numeric <= 100 ? numeric : null;
}

/** Same provider aliases, bounds and Letterboxd score conversion as Android's DTO. */
export function parseMdbListMediaRatings(payload = {}) {
  const values = {};
  const aliases = {
    popcorn: "audience",
    audience: "audience",
    tomatoesaudience: "audience",
    myanimelist: "mal",
    mal: "mal"
  };
  const supported = [
    "imdb",
    "trakt",
    "tmdb",
    "letterboxd",
    "tomatoes",
    "audience",
    "metacritic",
    "mal"
  ];
  for (const rating of Array.isArray(payload.ratings) ? payload.ratings : []) {
    const source = aliases[rating?.source] || rating?.source;
    if (
      !supported.includes(source) ||
      Object.prototype.hasOwnProperty.call(values, source) ||
      rating?.value == null ||
      String(rating.value).trim() === ""
    )
      continue;
    const raw = Number(rating.value);
    if (!Number.isFinite(raw) || raw < 0) continue;
    const value = source === "letterboxd" && rating.score != null ? Number(rating.score) / 20 : raw;
    const maximum = ["imdb", "mal"].includes(source) ? 10 : source === "letterboxd" ? 5 : 100;
    if (Number.isFinite(value) && value >= 0 && value <= maximum) values[source] = value;
  }
  const keywords = new Set(
    (Array.isArray(payload.keywords) ? payload.keywords : []).map(normalizeKeywordName)
  );
  return {
    ...Object.fromEntries(supported.map((provider) => [provider, values[provider] ?? null])),
    tomatoesCertified: values.tomatoes != null && keywords.has("certified-fresh"),
    audienceCertified: values.audience != null && keywords.has("certified-hot")
  };
}

export function getMdbListRatingStatus(provider, rating, certified = false) {
  const value = validRatingValue(rating);
  if (value == null) {
    return null;
  }
  const normalizedProvider = String(provider || "")
    .trim()
    .toLowerCase();
  if (normalizedProvider === "tomatoes") {
    if (certified && value >= 70) {
      return MDBLIST_RATING_STATUS.CERTIFIED_FRESH;
    }
    return value >= 60 ? MDBLIST_RATING_STATUS.FRESH : MDBLIST_RATING_STATUS.ROTTEN;
  }
  if (normalizedProvider === "audience") {
    if (certified && value >= 80) {
      return MDBLIST_RATING_STATUS.VERIFIED_HOT;
    }
    return value >= 60 ? MDBLIST_RATING_STATUS.HOT : MDBLIST_RATING_STATUS.STALE;
  }
  return null;
}

export function mdbListRatingIcon(provider, rating, ratings = {}) {
  const normalizedProvider = String(provider || "")
    .trim()
    .toLowerCase();
  const certified =
    normalizedProvider === "tomatoes"
      ? ratings?.tomatoesCertified === true
      : normalizedProvider === "audience"
        ? ratings?.audienceCertified === true
        : false;
  const status = getMdbListRatingStatus(normalizedProvider, rating, certified);

  if (normalizedProvider === "tomatoes") {
    if (status === MDBLIST_RATING_STATUS.CERTIFIED_FRESH) {
      return "assets/icons/mdblist_tomatoes_certified.svg";
    }
    if (status === MDBLIST_RATING_STATUS.ROTTEN) {
      return "assets/icons/mdblist_tomatoes_rotten.svg";
    }
    return "assets/icons/mdblist_tomatoes.svg";
  }
  if (normalizedProvider === "audience") {
    if (status === MDBLIST_RATING_STATUS.VERIFIED_HOT) {
      return "assets/icons/mdblist_audience_verified_hot.svg";
    }
    if (status === MDBLIST_RATING_STATUS.STALE) {
      return "assets/icons/mdblist_audience_stale.svg";
    }
    return "assets/icons/mdblist_audience.png";
  }
  return "";
}
