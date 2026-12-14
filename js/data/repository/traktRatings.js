// Android TraktRatings: the viewer's own Trakt ratings for movies, shows and episodes, read from
// /sync/ratings and written with /sync/ratings and /sync/ratings/remove.
import { ProfileManager } from "../../core/profile/profileManager.js";
import { TraktAuthService, requestJson } from "./traktAuthService.js";
import { TraktAuthStore } from "../local/traktAuthStore.js";
import { TraktEpisodeMappingService } from "./traktEpisodeMappingService.js";

const RATINGS_PAGE_LIMIT = 250;
const RATINGS_MAX_PAGES = 1000;
const RATINGS_TTL_MS = 15 * 60 * 1000;
const RATING_TYPES = ["movies", "shows", "episodes"];

let snapshot = null;
let inFlight = null;
const traktEpisodes = new Map();
const resolving = new Set();
const listeners = new Set();

function notify() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.warn("Trakt ratings listener failed", error);
    }
  });
}

function scopeKey() {
  const auth = TraktAuthStore.get();
  return `${ProfileManager.getActiveProfileId()}:${auth.userSlug || auth.username || ""}`;
}

function normalizeId(value) {
  return value == null || value === "" ? "" : String(value).trim().toLowerCase();
}

function idsMatch(left = {}, right = {}) {
  return (
    (left.imdb && normalizeId(left.imdb) === normalizeId(right.imdb)) ||
    (left.tmdb && normalizeId(left.tmdb) === normalizeId(right.tmdb)) ||
    (left.trakt && normalizeId(left.trakt) === normalizeId(right.trakt))
  );
}

function mediaIds(media = {}) {
  const imdb = /^tt\d+$/i.test(String(media.imdbId || "")) ? media.imdbId : null;
  const tmdb = Number(media.tmdbId) > 0 ? Number(media.tmdbId) : null;
  const trakt = Number(media.traktId) > 0 ? Number(media.traktId) : null;
  return imdb || tmdb || trakt
    ? { ...(trakt ? { trakt } : {}), ...(imdb ? { imdb } : {}), ...(tmdb ? { tmdb } : {}) }
    : null;
}

function ratingType(media = {}) {
  if (media.episode != null) return "episode";
  return media.itemType === "series" ? "show" : "movie";
}

async function fetchRatingPages(token, type) {
  const items = [];
  for (let page = 1; page <= RATINGS_MAX_PAGES; page += 1) {
    const { response, payload } = await requestJson(
      `/sync/ratings/${type}?page=${page}&limit=${RATINGS_PAGE_LIMIT}`,
      {
        authorization: `Bearer ${token}`
      }
    );
    if (!response.ok || !Array.isArray(payload)) {
      throw new Error(`Trakt ${type} ratings request failed (${response.status})`);
    }
    items.push(...payload);
    const pageCount = Number(response.headers?.get?.("X-Pagination-Page-Count") || 0);
    if (
      !payload.length ||
      (pageCount > 0 ? page >= pageCount : payload.length < RATINGS_PAGE_LIMIT)
    ) {
      break;
    }
  }
  return items;
}

function toRatings(payload = []) {
  return payload
    .map((entry) => {
      const rating = Number(entry?.rating);
      if (!Number.isFinite(rating)) return null;
      if (entry.type === "episode") {
        return {
          type: "episode",
          ids: entry.show?.ids || {},
          season: Number(entry.episode?.season),
          number: Number(entry.episode?.number),
          rating
        };
      }
      return { type: entry.type, ids: (entry.movie || entry.show)?.ids || {}, rating };
    })
    .filter(Boolean);
}

async function loadRatings({ force = false } = {}) {
  const key = scopeKey();
  if (!force && snapshot?.key === key && Date.now() - snapshot.fetchedAt < RATINGS_TTL_MS) {
    return snapshot;
  }
  if (inFlight?.key === key) {
    return inFlight.promise;
  }
  const promise = (async () => {
    const token = await TraktAuthService.getValidAccessToken();
    if (!token) return null;
    const pages = await Promise.all(RATING_TYPES.map((type) => fetchRatingPages(token, type)));
    if (scopeKey() !== key) return null;
    snapshot = { key, fetchedAt: Date.now(), ratings: toRatings(pages.flat()) };
    notify();
    return snapshot;
  })().finally(() => {
    if (inFlight?.promise === promise) inFlight = null;
  });
  inFlight = { key, promise };
  return promise;
}

function episodeKey(media) {
  return [
    scopeKey(),
    media.itemId || media.imdbId,
    media.videoId || "",
    media.season,
    media.episode
  ].join("|");
}

async function resolveTraktEpisode(media) {
  const key = episodeKey(media);
  if (traktEpisodes.has(key)) return traktEpisodes.get(key);
  let mapped = null;
  try {
    mapped = await TraktEpisodeMappingService.resolveAddonToTrakt({
      contentId: media.itemId || media.imdbId,
      contentType: "series",
      videoId: media.videoId,
      season: media.season,
      episode: media.episode,
      title: media.episodeTitle,
      imdbId: media.imdbId
    });
  } catch (_) {
    mapped = null;
  }
  const resolved =
    Number.isFinite(Number(mapped?.season)) && Number(mapped?.episode) > 0
      ? { season: Number(mapped.season), number: Number(mapped.episode) }
      : { season: Number(media.season), number: Number(media.episode) };
  traktEpisodes.set(key, resolved);
  return resolved;
}

function knownTraktEpisode(media) {
  const key = episodeKey(media);
  if (traktEpisodes.has(key)) return traktEpisodes.get(key);
  if (!resolving.has(key)) {
    resolving.add(key);
    void resolveTraktEpisode(media)
      .then(() => notify())
      .finally(() => resolving.delete(key));
  }
  return null;
}

function ratingRequest(type, ids, rating, episode) {
  const value = rating == null ? {} : { rating };
  if (type === "movie") return { movies: [{ ids, ...value }] };
  if (type === "show") return { shows: [{ ids, ...value }] };
  return {
    shows: [
      {
        ids,
        seasons: [{ number: episode.season, episodes: [{ number: episode.number, ...value }] }]
      }
    ]
  };
}

function hasNotFound(payload) {
  const notFound = payload?.not_found || {};
  return ["movies", "shows", "seasons", "episodes"].some(
    (key) => Array.isArray(notFound[key]) && notFound[key].length
  );
}

export const TraktRatings = {
  supportsRating(media = {}) {
    return (
      Boolean(mediaIds(media)) && (media.episode == null || Number.isFinite(Number(media.season)))
    );
  },

  userRating(media = {}) {
    if (snapshot?.key !== scopeKey()) {
      void loadRatings().catch(() => null);
      return null;
    }
    if (Date.now() - snapshot.fetchedAt >= RATINGS_TTL_MS) void loadRatings().catch(() => null);
    const ids = mediaIds(media);
    if (!ids) return null;
    const type = ratingType(media);
    const episode = type === "episode" ? knownTraktEpisode(media) : null;
    if (type === "episode" && !episode) return null;
    const match = snapshot.ratings.find(
      (entry) =>
        entry.type === type &&
        idsMatch(entry.ids, ids) &&
        (type !== "episode" || (entry.season === episode.season && entry.number === episode.number))
    );
    return match ? match.rating : null;
  },

  async rate(media = {}, rating = null) {
    const ids = mediaIds(media);
    if (!ids) return false;
    const token = await TraktAuthService.getValidAccessToken();
    if (!token) return false;
    const type = ratingType(media);
    const episode = type === "episode" ? await resolveTraktEpisode(media) : null;
    const { response, payload } = await requestJson(
      rating == null ? "/sync/ratings/remove" : "/sync/ratings",
      {
        method: "POST",
        authorization: `Bearer ${token}`,
        body: ratingRequest(type, ids, rating, episode)
      }
    );
    const added = payload?.added || {};
    const saved =
      response.ok &&
      !hasNotFound(payload) &&
      (rating == null ||
        Number(added.movies || 0) + Number(added.shows || 0) + Number(added.episodes || 0) > 0);
    if (saved) {
      void loadRatings({ force: true }).catch(() => null);
    }
    return saved;
  },

  /** Android onEnabled(): read the ratings as soon as Trakt is picked. */
  refresh() {
    return loadRatings({ force: true }).catch(() => null);
  },

  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  __resetForTests() {
    snapshot = null;
    inFlight = null;
    traktEpisodes.clear();
    resolving.clear();
  }
};
