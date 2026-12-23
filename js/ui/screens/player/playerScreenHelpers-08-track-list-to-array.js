import { I18n } from "../../../i18n/index.js";

import { t, cleanDisplayText } from "./playerScreenHelpers-02-language-code-aliases.js";

export function trackListToArray(trackList) {
  if (!trackList) {
    return [];
  }

  try {
    const iterableTracks = Array.from(trackList).filter(Boolean);
    if (iterableTracks.length) {
      return iterableTracks;
    }
  } catch (_) {
    // Some WebOS track lists are not iterable.
  }

  const length = Number(trackList.length || 0);
  if (Number.isFinite(length) && length > 0) {
    const indexedTracks = [];
    for (let index = 0; index < length; index += 1) {
      const track = trackList[index] || (typeof trackList.item === "function" ? trackList.item(index) : null);
      if (track) {
        indexedTracks.push(track);
      }
    }
    if (indexedTracks.length) {
      return indexedTracks;
    }
  }

  if (typeof trackList.item === "function") {
    const probedTracks = [];
    for (let index = 0; index < 32; index += 1) {
      const track = trackList.item(index);
      if (!track) {
        if (probedTracks.length) {
          break;
        }
        continue;
      }
      probedTracks.push(track);
    }
    if (probedTracks.length) {
      return probedTracks;
    }
  }

  const objectTracks = Object.keys(trackList)
    .filter((key) => /^\d+$/.test(key))
    .map((key) => trackList[key])
    .filter(Boolean);
  return objectTracks;
}

export function normalizeItemType(value) {
  const normalized = String(value || "movie")
    .trim()
    .toLowerCase();
  return normalized || "movie";
}

export function isSeriesItemType(value) {
  return ["series", "tv", "show", "tvshow"].includes(normalizeItemType(value));
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function isPlayerDomNodeAttached(node) {
  if (!node) {
    return false;
  }
  const documentRef = globalThis.document;
  if (typeof documentRef?.contains === "function") {
    try {
      // Some webOS DOM transitions can report isConnected=false for a node
      // that is still reachable from the live document. The document itself
      // is the more reliable attachment check for focus routing.
      return documentRef.contains(node);
    } catch (_) {
      // Fall through to the node-level check on runtimes with partial DOM APIs.
    }
  }
  return node.isConnected !== false;
}

export function escapeAttribute(value) {
  return escapeHtml(value);
}

export function postPlayFastOutSlowIn(progress) {
  const target = Math.max(0, Math.min(1, Number(progress) || 0));
  let low = 0;
  let high = 1;
  // Android's default tween easing is FastOutSlowIn (0.4, 0, 0.2, 1).
  // Solve the cubic-bezier x component so the native AVPlay rectangle follows
  // the same curve as the CSS/Compose player-surface transition.
  for (let index = 0; index < 12; index += 1) {
    const time = (low + high) / 2;
    const x = 3 * (1 - time) ** 2 * time * 0.4 + 3 * (1 - time) * time ** 2 * 0.2 + time ** 3;
    if (x < target) {
      low = time;
    } else {
      high = time;
    }
  }
  const time = (low + high) / 2;
  return 3 * (1 - time) * time ** 2 + time ** 3;
}

export function interpolatePostPlayRect(from = {}, to = {}, progress = 1) {
  const eased = postPlayFastOutSlowIn(progress);
  return {
    x: Math.round(Number(from.x || 0) + (Number(to.x || 0) - Number(from.x || 0)) * eased),
    y: Math.round(Number(from.y || 0) + (Number(to.y || 0) - Number(from.y || 0)) * eased),
    width: Math.max(1, Math.round(Number(from.width || 1) + (Number(to.width || 1) - Number(from.width || 1)) * eased)),
    height: Math.max(1, Math.round(Number(from.height || 1) + (Number(to.height || 1) - Number(from.height || 1)) * eased))
  };
}

export const POST_PLAY_LONG_PRESS_DELAY_MS = 500;

export function cleanPlaybackDiagnosticValue(value, maxLength = 320) {
  // Links can carry tokens and end up in photos of the screen: keep only the host.
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/\b(data|magnet):[^\s"'<>]+/gi, "$1:…")
    .replace(/([a-z][a-z0-9+.-]{0,20}:\/\/)(?:[^\s/?#@"'<>]*@)?([^\s/?#"'<>]*)[^\s"'<>]*/gi, "$1$2/…")
    .trim();
  if (!text) {
    return "";
  }
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export function pushPlaybackDiagnosticLine(lines, label, value, maxLength = 320) {
  const text = cleanPlaybackDiagnosticValue(value, maxLength);
  if (!text) {
    return;
  }
  const line = `${label}: ${text}`;
  if (!lines.includes(line)) {
    lines.push(line);
  }
}

export function extractPlaybackHttpStatus(value = "") {
  const text = String(value || "");
  if (!text) {
    return 0;
  }
  const patterns = [
    /\bhttp(?:\s+status|\s+code)?\s*[:=]?\s*([45]\d{2})\b/i,
    /\bstatus(?:\s+code)?\s*[:=]?\s*([45]\d{2})\b/i,
    /\bresponse(?:\s+code)?\s*[:=]?\s*([45]\d{2})\b/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const status = Number(match?.[1] || 0);
    if (status >= 400 && status <= 599) {
      return status;
    }
  }
  if (/\bhttp\b/i.test(text)) {
    const match = text.match(/\b([45]\d{2})\b/);
    const status = Number(match?.[1] || 0);
    if (status >= 400 && status <= 599) {
      return status;
    }
  }
  return 0;
}

export function formatEpisodePanelDate(value = "") {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  const localDateMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  const parsed =
    localDateMatch && !raw.includes("T")
      ? new Date(Number(localDateMatch[1]), Number(localDateMatch[2]) - 1, Number(localDateMatch[3]))
      : new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  try {
    return parsed.toLocaleDateString(I18n.getLocale(), {
      month: "long",
      day: "numeric",
      year: "numeric"
    });
  } catch (_) {
    return localDateMatch ? `${localDateMatch[1]}-${localDateMatch[2]}-${localDateMatch[3]}` : raw;
  }
}

export function formatNextEpisodeAirDate(value = "") {
  const raw = String(value || "").trim();
  const datePortion = raw.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] || "";
  const dateLabel = formatEpisodePanelDate(raw) || formatEpisodePanelDate(datePortion);
  return dateLabel ? t("cw_airs_date", [dateLabel], "Airs %1$s") : t("next_episode_not_aired_yet", {}, "Next episode hasn't aired yet");
}

export function episodeDisplayCode(episode = {}) {
  const season = Number(episode?.season);
  const episodeNumber = Number(episode?.episode);
  if (!Number.isFinite(season) || !Number.isFinite(episodeNumber)) {
    return "";
  }
  return `S${season} E${episodeNumber}`;
}

export function episodeThumbnailUrl(episode = {}) {
  return cleanDisplayText(
    episode?.thumbnail || episode?.thumbnailUrl || episode?.still || episode?.stillUrl || episode?.poster || episode?.image || ""
  );
}
