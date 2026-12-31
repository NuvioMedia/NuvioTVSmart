import { toTraktImageUrl } from "../../../core/trakt/traktImageUrl.js";

import { Environment } from "../../../platform/environment.js";

import {
  resolveMetaImdbId,
  resolveMetaTmdbId,
  resolveMetaTraktId
} from "./metaDetailsScreenHelpers-02-has-in-progress-simkl-movie-progress.js";

export function metaWithRouteExternalIds(meta = {}, params = {}) {
  const imdbId = resolveMetaImdbId(meta, params);
  const tmdbId = resolveMetaTmdbId(meta, params);
  const traktId = resolveMetaTraktId(meta, params);
  const ids = {
    ...(meta?.ids && typeof meta.ids === "object" ? meta.ids : {})
  };
  if (imdbId && !ids.imdb) {
    ids.imdb = imdbId;
  }
  if (tmdbId && !ids.tmdb) {
    ids.tmdb = tmdbId;
  }
  if (traktId && !ids.trakt) {
    ids.trakt = traktId;
  }
  return {
    ...(meta || {}),
    ids,
    imdbId: meta?.imdbId || imdbId || null,
    tmdbId: meta?.tmdbId || tmdbId || null,
    traktId: meta?.traktId || traktId || null
  };
}

export function extractCast(meta = {}) {
  const toPhoto = (value) => {
    const raw = String(value || "").trim();
    if (!raw) {
      return "";
    }
    if (raw.startsWith("//")) {
      return `https:${raw}`;
    }
    if (raw.startsWith("http://")) {
      return `https://${raw.slice("http://".length)}`;
    }
    if (raw.startsWith("http://") || raw.startsWith("https://")) {
      return raw;
    }
    if (raw.startsWith("/")) {
      return `https://image.tmdb.org/t/p/w300${raw}`;
    }
    return toTraktImageUrl(raw);
  };
  const normalizeCastValue = (value) =>
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  const selectBetterCastEntry = (current, candidate) => {
    if (!candidate) {
      return current;
    }
    if (!current) {
      return candidate;
    }
    const currentScore = Number(Boolean(current.photo)) + Number(Boolean(current.tmdbId));
    const candidateScore = Number(Boolean(candidate.photo)) + Number(Boolean(candidate.tmdbId));
    return candidateScore > currentScore ? candidate : current;
  };
  const mergeCastEntries = (primary = [], supplemental = []) => {
    if (!primary.length) {
      return supplemental;
    }
    if (!supplemental.length) {
      return primary;
    }

    const exactMatches = new Map();
    const nameMatches = new Map();
    supplemental.forEach((entry) => {
      const normalizedName = normalizeCastValue(entry?.name);
      if (!normalizedName) {
        return;
      }
      const normalizedCharacter = normalizeCastValue(entry?.character);
      if (normalizedCharacter) {
        const exactKey = `${normalizedName}|${normalizedCharacter}`;
        exactMatches.set(exactKey, selectBetterCastEntry(exactMatches.get(exactKey), entry));
      }
      nameMatches.set(normalizedName, selectBetterCastEntry(nameMatches.get(normalizedName), entry));
    });

    const seenNames = new Set();
    const merged = primary.map((entry) => {
      const normalizedName = normalizeCastValue(entry?.name);
      if (normalizedName) seenNames.add(normalizedName);
      const normalizedCharacter = normalizeCastValue(entry?.character);
      const exactKey = normalizedName && normalizedCharacter ? `${normalizedName}|${normalizedCharacter}` : "";
      const match = (exactKey ? exactMatches.get(exactKey) : null) || (normalizedName ? nameMatches.get(normalizedName) : null);
      return {
        ...entry,
        character: entry?.character || match?.character || "",
        photo: entry?.photo || match?.photo || "",
        tmdbId: entry?.tmdbId || match?.tmdbId || null
      };
    });
    supplemental.forEach((entry) => {
      const normalizedName = normalizeCastValue(entry?.name);
      if (!normalizedName || seenNames.has(normalizedName)) {
        return;
      }
      seenNames.add(normalizedName);
      merged.push(entry);
    });
    return merged;
  };
  const mapCastEntries = (items = [], mapper) => (Array.isArray(items) ? items : []).map(mapper).filter((entry) => Boolean(entry?.name));

  const members = Array.isArray(meta.castMembers) ? meta.castMembers : [];
  const memberEntries = mapCastEntries(members, (entry) => ({
    name: entry?.name || "",
    character: entry?.character || entry?.role || "",
    photo: toPhoto(entry?.photo || entry?.profilePath || entry?.profile_path || entry?.avatar || entry?.image || entry?.poster || ""),
    tmdbId: entry?.tmdbId || entry?.id || null
  }));

  const direct = Array.isArray(meta.cast) ? meta.cast : [];
  const directEntries = mapCastEntries(direct, (entry) => {
    if (typeof entry === "string") {
      return { name: entry, character: "", photo: "", tmdbId: null };
    }
    return {
      name: entry?.name || "",
      character: entry?.character || "",
      photo: toPhoto(entry?.photo || entry?.profilePath || entry?.profile_path || entry?.avatar || entry?.image || entry?.poster || ""),
      tmdbId: entry?.tmdbId || entry?.id || null
    };
  });

  const credits = meta.credits?.cast;
  const creditEntries = mapCastEntries(credits, (entry) => ({
    name: entry?.name || entry?.character || "",
    character: entry?.character || "",
    photo: toPhoto(entry?.profile_path || entry?.photo || entry?.profilePath || entry?.avatar_path || entry?.avatar || entry?.image || ""),
    tmdbId: entry?.id || null
  }));

  const cast = memberEntries.length
    ? mergeCastEntries(memberEntries, [...directEntries, ...creditEntries]).slice(0, 18)
    : directEntries.length
      ? mergeCastEntries(directEntries, creditEntries).slice(0, 12)
      : creditEntries.slice(0, 12);

  if (Array.isArray(meta.leadPeople)) {
    // Android replaces the add-on cast with the TMDB one and keeps one card per person:
    // a director who also acts stays with the directors.
    const seenIds = new Set(meta.leadPeople.map((person) => String(person.tmdbId)));
    const tmdbCast = creditEntries.filter((person) => {
      const id = String(person.tmdbId || person.name);
      return !seenIds.has(id) && seenIds.add(id);
    });
    return [
      ...meta.leadPeople.map((person) => ({ ...person, photo: toPhoto(person.photo) })),
      ...(creditEntries.length ? tmdbCast.slice(0, 18) : cast)
    ];
  }
  const extras = meta.app_extras || meta.appExtras;
  const extrasPeople = (people, character) =>
    mapCastEntries(people, (person) => ({
      name: String(person?.name || "").trim(),
      character,
      photo: toPhoto(person?.photo),
      tmdbId: person?.tmdbId || null
    })).slice(0, 12);
  return [...extrasPeople(extras?.directors, "Director"), ...extrasPeople(extras?.writers, "Writer"), ...cast];
}

export function isBackEvent(event) {
  return Environment.isBackEvent(event);
}

export function getDpadDirection(event) {
  const keyCode = Number(event?.keyCode || 0);
  const key = String(event?.key || "").toLowerCase();
  if (keyCode === 37 || key === "arrowleft" || key === "left") return "left";
  if (keyCode === 39 || key === "arrowright" || key === "right") return "right";
  if (keyCode === 38 || key === "arrowup" || key === "up") return "up";
  if (keyCode === 40 || key === "arrowdown" || key === "down") return "down";
  return null;
}

export function getTrailerSeekStepSeconds(event) {
  const repeatCount = Number(event?.repeatCount || event?.detail?.repeatCount || 0);
  if (repeatCount >= 12) return 12;
  if (repeatCount >= 6) return 8;
  if (repeatCount >= 2) return 5;
  return 3;
}

export function getTrailerMediaAction(event) {
  const keyCode = Number(event?.keyCode || event?.which || event?.originalKeyCode || 0);
  const key = String(event?.key || "").toLowerCase();
  const keyName = String(event?.keyName || event?.detail?.keyName || "").toLowerCase();
  const code = String(event?.code || "").toLowerCase();
  const names = [key, keyName, code];
  if (names.some((name) => name === "mediaplaypause" || name === "playpause")) {
    return "toggle";
  }
  if (names.some((name) => name === "mediaplay" || name === "play")) {
    return "play";
  }
  if (names.some((name) => name === "mediapause" || name === "pause")) {
    return "pause";
  }
  if (keyCode === 179 || keyCode === 10252) return "toggle";
  if (keyCode === 415) return "play";
  if (keyCode === 19) return "pause";
  return "";
}

export async function withTimeout(promise, ms, fallbackValue) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), ms);
      })
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
