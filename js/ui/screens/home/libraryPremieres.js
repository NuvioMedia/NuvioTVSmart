// Android HomeLibraryPremieres: never-watched series in the library whose first
// episode is about to air (or just aired) reach Continue Watching as Premiere
// cards. The add-on metadata is cached per profile so a cold start shows them
// before the schedules are checked again.
import { LocalStore } from "../../../core/storage/localStore.js";
import { ProfileManager } from "../../../core/profile/profileManager.js";
import {
  watchedItemIdentityValues,
  watchedItemMediaType
} from "../../../data/repository/watchedIdentity.js";
import {
  isFollowedLibraryEntry,
  isSeriesLikeContentType,
  isServerContentId,
  isPausedOrDroppedEntry,
  releaseStartYear,
  videoSeriesId
} from "../../../core/tracking/libraryEntryFilters.js";
import { LIBRARY_PREMIERE_CACHE_KEY } from "./homeConstants.js";
export { videoSeriesId };
export const PREMIERE_LEAD_MS = 7 * 24 * 60 * 60 * 1000;
export const PREMIERE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const PREMIERE_MAX_CANDIDATES = 50;
export const PREMIERE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PREMIERE_CACHE_VERSION = 1;
const PREMIERE_CACHE_MAX_ENTRIES = 200;

function profileId(explicit = null) {
  return String(explicit ?? ProfileManager.getActiveProfileId() ?? "1");
}

export function readLibraryPremiereCache(profileIdValue = null) {
  const all = LocalStore.get(LIBRARY_PREMIERE_CACHE_KEY, {});
  const key = profileId(profileIdValue);
  const bucket = all && typeof all === "object" ? all[key] : null;
  return bucket?.version === PREMIERE_CACHE_VERSION && Array.isArray(bucket.entries)
    ? bucket.entries
    : [];
}

export function writeLibraryPremiereCache(entries = [], profileIdValue = null) {
  const key = profileId(profileIdValue);
  const all = LocalStore.get(LIBRARY_PREMIERE_CACHE_KEY, {});
  const next = all && typeof all === "object" ? { ...all } : {};
  next[key] = {
    version: PREMIERE_CACHE_VERSION,
    savedAt: Date.now(),
    entries: (Array.isArray(entries) ? entries : []).slice(0, PREMIERE_CACHE_MAX_ENTRIES)
  };
  const trimmed = Object.entries(next)
    .sort(([, left], [, right]) => Number(right?.savedAt || 0) - Number(left?.savedAt || 0))
    .slice(0, 40);
  LocalStore.set(LIBRARY_PREMIERE_CACHE_KEY, Object.fromEntries(trimmed));
}

function releaseTimeMs(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) {
    const exact = Date.parse(raw);
    if (Number.isFinite(exact)) {
      return exact;
    }
  }
  const date = raw.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const parsed = date ? Date.parse(date) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

// Android reads the history IDs once and checks every series against them. The
// returned check does the same for one pass, and reads nothing without entries.
export function createPremiereEligibilityCheck({ progress = [], watched = [] } = {}) {
  let progressIds = null;
  let watchedIdsByType = null;
  const readProgress = () => {
    progressIds = new Set();
    (Array.isArray(progress) ? progress : []).forEach((item) => {
      progressIds.add(String(item?.contentId || item?.id || "").trim());
      progressIds.add(videoSeriesId(item?.videoId));
    });
  };
  // Kept per media type: a movie and a series can carry the same numeric ID.
  const readWatched = () => {
    watchedIdsByType = new Map();
    (Array.isArray(watched) ? watched : []).forEach((item) => {
      const type = watchedItemMediaType(item);
      if (!watchedIdsByType.has(type)) {
        watchedIdsByType.set(type, new Set());
      }
      const ids = watchedIdsByType.get(type);
      watchedItemIdentityValues(item).forEach((id) => ids.add(id));
    });
  };
  return (entry) => {
    const id = String(entry?.id || "").trim();
    if (!id) {
      return false;
    }
    if (!progressIds) {
      readProgress();
    }
    if (progressIds.has(id)) {
      return false;
    }
    if (!watchedIdsByType) {
      readWatched();
    }
    const type = watchedItemMediaType({ ...entry, type: "series" });
    const entryIds = Array.from(watchedItemIdentityValues(entry));
    return !Array.from(watchedIdsByType).some(
      ([watchedType, ids]) =>
        (!type || !watchedType || watchedType === type) && entryIds.some((value) => ids.has(value))
    );
  };
}

export function libraryPremiereCandidates({
  libraryItems = [],
  progress = [],
  watched = [],
  now = Date.now()
} = {}) {
  const currentYear = new Date(now).getFullYear();
  const isEligible = createPremiereEligibilityCheck({ progress, watched });
  const seen = new Set();
  return (Array.isArray(libraryItems) ? libraryItems : [])
    .filter((entry) => {
      const id = String(entry?.id || "").trim();
      if (
        !id ||
        !isSeriesLikeContentType(entry?.type || entry?.apiType) ||
        isServerContentId(id) ||
        !isFollowedLibraryEntry(entry) ||
        isPausedOrDroppedEntry(entry)
      ) {
        return false;
      }
      const year = releaseStartYear(entry.releaseInfo);
      if (year != null && year < currentYear - 1) {
        return false;
      }
      if (!isEligible(entry)) {
        return false;
      }
      if (seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    })
    .sort((left, right) => Number(right.listedAt || 0) - Number(left.listedAt || 0))
    .slice(0, PREMIERE_MAX_CANDIDATES);
}

function firstPremiereVideo(meta = {}) {
  return (
    (Array.isArray(meta.videos) ? meta.videos : []).find(
      (video) => Number(video?.season) === 1 && Number(video?.episode) === 1
    ) || null
  );
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function buildLibraryPremiereCacheEntry(entry = {}, meta = null, now = Date.now()) {
  const id = String(entry.id || "").trim();
  if (!id) {
    return null;
  }
  const video = meta ? firstPremiereVideo(meta) : null;
  return {
    id,
    type: String(entry.type || "series").trim() || "series",
    fetchedAt: now,
    series: {
      name: String(meta?.name || entry.name || id),
      poster: entry.poster || meta?.poster || null,
      background: entry.background || meta?.background || meta?.backdrop || null,
      logo: entry.logo || meta?.logo || null,
      description: String(meta?.description || entry.description || ""),
      releaseInfo: String(meta?.releaseInfo || entry.releaseInfo || ""),
      genres: Array.isArray(meta?.genres) ? meta.genres.filter(Boolean) : [],
      imdbRating: numberOrNull(meta?.imdbRating ?? meta?.imdb_rating),
      language: String(meta?.language || ""),
      imdbId: entry.imdbId || meta?.imdbId || null,
      tmdbId: entry.tmdbId ?? meta?.tmdbId ?? null,
      traktId: entry.traktId ?? meta?.traktId ?? null
    },
    video: video
      ? {
          id: String(video.id || ""),
          title: String(video.title || meta?.episodeTitle || ""),
          overview: String(video.overview || meta?.episodeDescription || ""),
          thumbnail: video.thumbnail || null,
          released: String(video.released || ""),
          runtimeMinutes: numberOrNull(video.runtimeMinutes ?? video.runtime),
          imdbRating: numberOrNull(video.imdbRating)
        }
      : null
  };
}

export function premiereCardFromCache(entry = {}, { now = Date.now(), showUnaired = true } = {}) {
  const released = entry?.video?.released;
  const releaseMs = releaseTimeMs(released);
  if (!entry?.video || !releaseMs) {
    return null;
  }
  const hasAired = releaseMs <= now;
  const inWindow = hasAired
    ? now - releaseMs <= PREMIERE_WINDOW_MS
    : showUnaired && releaseMs - now <= PREMIERE_LEAD_MS;
  if (!inWindow) {
    return null;
  }
  const series = entry.series || {};
  return {
    contentId: entry.id,
    contentType: entry.type || "series",
    videoId: entry.video.id || null,
    season: 1,
    episode: 1,
    episodeTitle: entry.video.title || "",
    positionMs: 0,
    durationMs: 0,
    updatedAt: hasAired ? releaseMs : 0,
    seedUpdatedAt: 0,
    seedSeason: 1,
    seedEpisode: 0,
    isNextUp: true,
    isPremiere: true,
    hasAired,
    released,
    title: series.name || entry.id,
    poster: series.poster || null,
    background: series.background || null,
    backdrop: series.background || null,
    landscapePoster: series.background || series.poster || null,
    thumbnail: entry.video.thumbnail || null,
    episodeThumbnail: entry.video.thumbnail || null,
    logo: series.logo || null,
    description: series.description || "",
    episodeDescription: entry.video.overview || "",
    releaseInfo: series.releaseInfo || "",
    genres: series.genres || [],
    imdbRating: series.imdbRating || null,
    language: series.language || "",
    episodeImdbRating: entry.video.imdbRating || null,
    runtimeMinutes: entry.video.runtimeMinutes || 0,
    imdbId: series.imdbId || null,
    tmdbId: series.tmdbId ?? null,
    traktId: series.traktId ?? null
  };
}

function normalizedName(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e\u2010-\u2027\u3000-\u303f]+/g, " ")
    .trim();
}

export function hasLibraryPremiereCache({ now = Date.now(), showUnaired = true, profileId: profileIdValue = null } = {}) {
  return readLibraryPremiereCache(profileIdValue).some((entry) =>
    Boolean(premiereCardFromCache(entry, { now, showUnaired }))
  );
}

export function buildLibraryPremiereCards(
  entries = [],
  { now = Date.now(), showUnaired = true, dismissedKeys = new Set(), shownItems = [] } = {}
) {
  const dismissed = dismissedKeys instanceof Set ? dismissedKeys : new Set(dismissedKeys || []);
  const shownIds = new Set();
  const shownNames = new Set();
  (Array.isArray(shownItems) ? shownItems : []).forEach((item) => {
    const id = String(item?.contentId || item?.id || "").trim();
    if (id) {
      shownIds.add(id);
    }
    const name = normalizedName(item?.title || item?.name);
    if (name) {
      shownNames.add(name);
    }
  });
  return (Array.isArray(entries) ? entries : [])
    .map((entry) => premiereCardFromCache(entry, { now, showUnaired }))
    .filter(Boolean)
    .filter((card) => {
      if (dismissed.has(card.contentId)) {
        return false;
      }
      const name = normalizedName(card.title);
      return !shownIds.has(card.contentId) && (!name || !shownNames.has(name));
    });
}

const refreshedThisLaunch = new Set();

export function __resetLibraryPremiereLaunchRefreshForTests() {
  refreshedThisLaunch.clear();
}

export async function refreshLibraryPremiereEntries({
  candidates = [],
  entries = [],
  now = Date.now(),
  mapWithConcurrency,
  fetchMeta,
  shouldContinue
} = {}) {
  const byId = new Map(
    (Array.isArray(entries) ? entries : []).map((entry) => [String(entry.id), entry])
  );
  // Android d9cd4d40: the card's enrichment is fetched again once per app start and after a day.
  const stale = candidates.filter((entry) => {
    const cached = byId.get(String(entry.id));
    return (
      !cached ||
      !cached.video ||
      !refreshedThisLaunch.has(String(entry.id)) ||
      now - Number(cached.fetchedAt || 0) > PREMIERE_CACHE_TTL_MS
    );
  });
  if (stale.length && typeof fetchMeta === "function") {
    await mapWithConcurrency(stale, 3, async (entry) => {
      if (shouldContinue && !shouldContinue()) {
        return;
      }
      const meta = await fetchMeta(entry).catch(() => null);
      if (!meta) {
        return;
      }
      const cached = buildLibraryPremiereCacheEntry(entry, meta, now);
      if (cached) {
        byId.set(String(entry.id), cached);
        refreshedThisLaunch.add(String(entry.id));
      }
    });
  }
  // Android prunes the calendar snapshot to its current targets: a title that
  // left the library must not keep a premiere card.
  const candidateIds = new Set(candidates.map((entry) => String(entry.id)));
  return Array.from(byId.values())
    .filter((entry) => candidateIds.has(String(entry.id)))
    .slice(0, PREMIERE_CACHE_MAX_ENTRIES);
}

export function mergeLibraryPremiereCards(items = [], premieres = []) {
  const base = Array.isArray(items) ? items : [];
  const shownIds = new Set();
  const shownNames = new Set();
  base.forEach((item) => {
    const id = String(item?.contentId || item?.id || "").trim();
    if (id) {
      shownIds.add(id);
    }
    const name = normalizedName(item?.title || item?.name);
    if (name) {
      shownNames.add(name);
    }
  });
  const added = (Array.isArray(premieres) ? premieres : []).filter((card) => {
    if (shownIds.has(card.contentId)) {
      return false;
    }
    const identities = watchedItemIdentityValues(card);
    const collision = base.some((item) =>
      Array.from(watchedItemIdentityValues(item)).some((id) => identities.has(id))
    );
    if (collision) {
      return false;
    }
    const name = normalizedName(card.title);
    return !name || !shownNames.has(name);
  });
  return [...base, ...added];
}
