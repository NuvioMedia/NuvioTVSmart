import { LocalStore } from "../../core/storage/localStore.js";

const KEY = "calendarSnapshots";
const VERSION = 1;
// A TV only needs the current profile and the last few account scopes. Keeping
// every scope forever would compete with playback data for Web Storage.
const MAX_SCOPES = 20;

function normalizeEpisode(episode = {}) {
  const videoId = String(episode.videoId || episode.video_id || "").trim();
  const season = Number(episode.season);
  const number = Number(episode.episode);
  const released = String(episode.released || "").trim();
  if (!videoId || !Number.isFinite(season) || !Number.isFinite(number) || !released) {
    return null;
  }
  return {
    videoId,
    season,
    episode: number,
    title: episode.title == null ? null : String(episode.title),
    released,
    thumbnail: episode.thumbnail || null
  };
}

export function normalizeCalendarSnapshot(raw = {}) {
  const series = (Array.isArray(raw?.series) ? raw.series : [])
    .map((entry) => {
      const contentId = String(entry?.contentId || entry?.content_id || "").trim();
      if (!contentId) {
        return null;
      }
      return {
        contentId,
        contentType: String(entry?.contentType || entry?.content_type || "series"),
        name: String(entry?.name || contentId),
        poster: entry?.poster || null,
        background: entry?.background || null,
        logo: entry?.logo || null,
        episodes: (Array.isArray(entry?.episodes) ? entry.episodes : [])
          .map(normalizeEpisode)
          .filter(Boolean),
        fetchedAt: Number(entry?.fetchedAt ?? entry?.fetched_at ?? 0) || 0,
        nextRefreshAt: Number(entry?.nextRefreshAt ?? entry?.next_refresh_at ?? 0) || 0
      };
    })
    .filter(Boolean);
  const pending = Array.from(
    new Set((Array.isArray(raw?.pending) ? raw.pending : []).map(String).filter(Boolean))
  );
  const retries = {};
  Object.entries(raw?.retries && typeof raw.retries === "object" ? raw.retries : {}).forEach(
    ([id, retry]) => {
      const failures = Number(retry?.failures || 0);
      const retryAt = Number(retry?.retryAt ?? retry?.retry_at ?? 0);
      if (id && Number.isFinite(failures) && Number.isFinite(retryAt)) {
        retries[id] = { failures, retryAt };
      }
    }
  );
  return {
    series,
    cursor: raw?.cursor ? String(raw.cursor) : null,
    pending,
    retries
  };
}

function readEnvelope() {
  const stored = LocalStore.get(KEY, null);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    return { version: VERSION, scopes: {} };
  }
  const scopes =
    stored.scopes && typeof stored.scopes === "object" && !Array.isArray(stored.scopes)
      ? stored.scopes
      : {};
  return { version: VERSION, scopes: { ...scopes } };
}

function writeEnvelope(envelope) {
  const scopes = Object.fromEntries(
    Object.entries(envelope.scopes || {})
      .sort(([, left], [, right]) => Number(right?.savedAt || 0) - Number(left?.savedAt || 0))
      .slice(0, MAX_SCOPES)
  );
  LocalStore.set(KEY, { version: VERSION, scopes });
}

export const CalendarStore = {
  read(scope) {
    const key = String(scope || "").trim();
    if (!key) {
      return normalizeCalendarSnapshot();
    }
    const entry = readEnvelope().scopes[key];
    if (!entry) {
      return normalizeCalendarSnapshot();
    }
    return normalizeCalendarSnapshot(entry.snapshot || entry);
  },

  write(scope, snapshot) {
    const key = String(scope || "").trim();
    if (!key) {
      return;
    }
    const envelope = readEnvelope();
    envelope.scopes[key] = {
      savedAt: Date.now(),
      snapshot: normalizeCalendarSnapshot(snapshot)
    };
    writeEnvelope(envelope);
  },

  remove(scope) {
    const key = String(scope || "").trim();
    if (!key) {
      return;
    }
    const envelope = readEnvelope();
    if (!Object.prototype.hasOwnProperty.call(envelope.scopes, key)) {
      return;
    }
    delete envelope.scopes[key];
    writeEnvelope(envelope);
  },

  removeProfile(profileId) {
    const suffix = `_p${String(profileId || "").trim()}`;
    if (suffix === "_p") {
      return;
    }
    const envelope = readEnvelope();
    let changed = false;
    Object.keys(envelope.scopes).forEach((scope) => {
      if (scope.endsWith(suffix)) {
        delete envelope.scopes[scope];
        changed = true;
      }
    });
    if (changed) {
      writeEnvelope(envelope);
    }
  },

  expireAll(scope) {
    const key = String(scope || "").trim();
    if (!key) {
      return;
    }
    const snapshot = this.read(key);
    snapshot.series = snapshot.series.map((entry) => ({ ...entry, nextRefreshAt: 0 }));
    snapshot.retries = {};
    this.write(key, snapshot);
  },

  clearAll() {
    LocalStore.remove(KEY);
  }
};

export { KEY as CALENDAR_STORE_KEY, MAX_SCOPES as CALENDAR_STORE_MAX_SCOPES };
