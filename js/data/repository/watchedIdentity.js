const SERIES_CONTENT_TYPES = new Set(["series", "tv", "show", "tvshow", "anime"]);

/**
 * The media kind an identity belongs to, or "" when the item does not say.
 * TMDB and Trakt keep separate numeric id spaces per kind, so a bare
 * `tmdb:<n>` from a movie must never match the same number on a series.
 */
export function watchedItemMediaType(item = {}) {
  if (item?.season != null || item?.episode != null) {
    return "series";
  }
  const type = String(item?.contentType ?? item?.apiType ?? item?.itemType ?? item?.type ?? "")
    .trim()
    .toLowerCase();
  if (SERIES_CONTENT_TYPES.has(type)) {
    return "series";
  }
  if (type === "movie") {
    return "movie";
  }
  return "";
}

function addIdentityValue(set, value) {
  const normalized = String(value ?? "").trim();
  if (!normalized) {
    return;
  }
  set.add(normalized);
  set.add(normalized.toLowerCase());
}

// Built once: this runs for every watch-progress item each time a title opens, and
// a RegExp per call cost ~700 ms per open on an LG webOS 3 TV (Chromium 38).
const PREFIX_PATTERNS = {
  tmdb: /^tmdb:/i,
  trakt: /^trakt:/i,
  tvdb: /^tvdb:/i,
  mdblist: /^mdblist:/i,
  mal: /^mal:/i,
  kitsu: /^kitsu:/i,
  anilist: /^anilist:/i,
  anidb: /^anidb:/i,
  simkl: /^simkl:/i
};

function addPrefixedIdentityValue(set, prefix, value) {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return;
  }
  const pattern = PREFIX_PATTERNS[prefix];
  const normalized = pattern ? raw.replace(pattern, "") : raw;
  if (!normalized) {
    return;
  }
  addIdentityValue(set, `${prefix}:${normalized}`);
}

/**
 * Returns every stable catalog identity carried by a watched item or a catalog item.
 * The tracker payload and the catalog are allowed to choose different primary IDs;
 * callers must therefore compare this set instead of comparing only contentId.
 */
export function watchedItemIdentityValues(item = {}) {
  const values = new Set();
  const ids = item.ids || item.externalIds || item.external_ids || {};
  addIdentityValue(values, item.contentId);
  addIdentityValue(values, item.id);

  const imdbId = String(item.imdbId ?? "")
    .trim()
    .replace(/^imdb:/i, "");
  addIdentityValue(values, imdbId || item.imdb_id || ids.imdb);
  addPrefixedIdentityValue(values, "tmdb", item.tmdbId ?? item.tmdb_id ?? ids.tmdb);
  addPrefixedIdentityValue(values, "trakt", item.traktId ?? item.trakt_id ?? ids.trakt);
  for (const prefix of ["tvdb", "mdblist", "mal", "kitsu", "anilist", "anidb", "simkl"]) {
    addPrefixedIdentityValue(
      values,
      prefix,
      item[`${prefix}Id`] ?? item[`${prefix}_id`] ?? ids[prefix]
    );
  }
  addIdentityValue(values, item.slug || item.ids?.slug || ids.slug);
  return values;
}

export function watchedItemsShareIdentity(left = {}, right = {}) {
  const leftType = watchedItemMediaType(left);
  const rightType = watchedItemMediaType(right);
  if (leftType && rightType && leftType !== rightType) {
    return false;
  }
  const rightIds = watchedItemIdentityValues(right);
  return Array.from(watchedItemIdentityValues(left)).some((id) => rightIds.has(id));
}
