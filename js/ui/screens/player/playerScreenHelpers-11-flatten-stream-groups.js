import { canResolveMediaServerStream } from "../../../data/mediaserver/mediaServerRepository.js";

import { DirectDebridResolver } from "../../../core/debrid/directDebridResolver.js";
import { UsenetResolver } from "../../../core/usenet/usenetResolver.js";

import { WebOsEngineFsResolver } from "../../../core/p2p/webosEngineFsResolver.js";

import { TizenStreamingServerResolver } from "../../../core/p2p/tizenStreamingServerResolver.js";

import { streamMergeKey, mergeStreamItem } from "./playerScreenHelpers-10-format-subtitle-track-display.js";
import { readableVidaaText } from "../../../platform/vidaa/vidaaText.js";
import { t } from "./playerScreenHelpers-02-language-code-aliases.js";

export function flattenStreamGroups(streamResult) {
  if (!streamResult || streamResult.status !== "success") {
    return [];
  }
  const flattened = [];
  (streamResult.data || []).forEach((group) => {
    const addonName = group.addonName || "Addon";
    (group.streams || []).forEach((stream, index) => {
      const resolve = stream.clientResolve || stream.raw?.clientResolve || {};
      const streamOrigin = {
        ...(group.streamOrigin || {}),
        ...(stream.streamOrigin || {}),
        kind:
          group.streamOrigin?.kind || stream.streamOrigin?.kind || (group.sourceProviderId || stream.sourceProviderId ? "plugin" : "addon"),
        addonId: stream.addonId || group.addonId || group.streamOrigin?.addonId || stream.streamOrigin?.addonId || null,
        addonBaseUrl:
          stream.addonBaseUrl || group.addonBaseUrl || group.streamOrigin?.addonBaseUrl || stream.streamOrigin?.addonBaseUrl || null,
        addonName: stream.addonName || group.addonName || group.streamOrigin?.addonName || stream.streamOrigin?.addonName || addonName,
        sourceProviderId:
          stream.sourceProviderId ||
          group.sourceProviderId ||
          stream.streamOrigin?.sourceProviderId ||
          group.streamOrigin?.sourceProviderId ||
          null
      };
      const entry = {
        id:
          stream.id ||
          `${addonName}-${index}-${stream.url || stream.externalUrl || stream.ytId || stream.infoHash || resolve.infoHash || resolve.magnetUri || ""}`,
        label: readableVidaaText(stream.name || stream.title || `${addonName} stream`),
        name: stream.name || null,
        title: stream.title || null,
        description: readableVidaaText(stream.description || stream.name || ""),
        addonId: stream.addonId || group.addonId || null,
        addonBaseUrl: stream.addonBaseUrl || group.addonBaseUrl || null,
        addonName,
        addonLogo: group.addonLogo || stream.addonLogo || null,
        sourceProviderId:
          stream.sourceProviderId ||
          group.sourceProviderId ||
          stream.streamOrigin?.sourceProviderId ||
          group.streamOrigin?.sourceProviderId ||
          null,
        streamOrigin,
        mimeType: stream.mimeType || stream.raw?.mimeType || stream.type || stream.source || null,
        sourceType: stream.sourceType || stream.mimeType || stream.type || stream.source || "",
        url: stream.url || stream.externalUrl || "",
        ytId: stream.ytId || null,
        infoHash: stream.infoHash || null,
        fileIdx: stream.fileIdx ?? null,
        engineFs: stream.engineFs || stream.raw?.engineFs || null,
        nzbUrl: stream.nzbUrl || stream.raw?.nzbUrl || null,
        servers: Array.isArray(stream.servers) ? stream.servers : Array.isArray(stream.raw?.servers) ? stream.raw.servers : [],
        builtInUsenet: Boolean(stream.builtInUsenet || stream.raw?.builtInUsenet || stream.nzbUrl || stream.raw?.nzbUrl),
        usenetSeason: stream.usenetSeason ?? stream.raw?.usenetSeason ?? null,
        usenetEpisode: stream.usenetEpisode ?? stream.raw?.usenetEpisode ?? null,
        fileMustInclude: stream.fileMustInclude || stream.raw?.fileMustInclude || null,
        tizenP2p: stream.tizenP2p || stream.raw?.tizenP2p || null,
        externalUrl: stream.externalUrl || null,
        behaviorHints: stream.behaviorHints || null,
        sources: Array.isArray(stream.sources) ? stream.sources : [],
        quality: stream.quality || null,
        qualityValue: Number.isFinite(Number(stream.qualityValue)) ? Number(stream.qualityValue) : -1,
        clientResolve: stream.clientResolve || null,
        debridCacheStatus: stream.debridCacheStatus || null,
        subtitles: Array.isArray(stream.subtitles) ? stream.subtitles : [],
        addonOrderIndex: Number.isFinite(Number(stream.addonOrderIndex))
          ? Number(stream.addonOrderIndex)
          : Number(group.addonOrderIndex ?? Number.MAX_SAFE_INTEGER),
        raw: stream
      };
      if (
        canResolveMediaServerStream(entry) ||
        DirectDebridResolver.shouldListStream(entry) ||
        UsenetResolver.canResolveStream(entry) ||
        WebOsEngineFsResolver.canResolveStream(entry) ||
        TizenStreamingServerResolver.canResolveStream(entry)
      ) {
        flattened.push(entry);
      }
    });
  });
  return flattened;
}

export function mergeStreamItems(existing = [], incoming = []) {
  const order = [];
  const byKey = new Map();
  const push = (item) => {
    const key = streamMergeKey(item);
    if (!key) {
      return;
    }
    if (!byKey.has(key)) {
      order.push(key);
      byKey.set(key, item);
      return;
    }
    byKey.set(key, mergeStreamItem(byKey.get(key), item));
  };
  (existing || []).forEach(push);
  (incoming || []).forEach(push);
  return order.map((key) => byKey.get(key));
}

export function normalizeParentalWarnings(source) {
  const severityRank = {
    severe: 0,
    moderate: 1,
    mild: 2,
    none: 99
  };

  if (Array.isArray(source)) {
    return source
      .map((entry) => ({
        label: String(entry?.label || "").trim(),
        severity: String(entry?.severity || "").trim()
      }))
      .filter((entry) => entry.label && entry.severity)
      .filter((entry) => entry.severity.toLowerCase() !== "none")
      .sort((left, right) => {
        const leftRank = severityRank[left.severity.toLowerCase()] ?? 50;
        const rightRank = severityRank[right.severity.toLowerCase()] ?? 50;
        return leftRank - rightRank;
      })
      .slice(0, 5);
  }

  const guide = source && typeof source === "object" ? source : null;
  if (!guide) {
    return [];
  }

  const labels = {
    nudity: "Nudity",
    violence: "Violence",
    profanity: "Profanity",
    alcohol: "Alcohol/Drugs",
    frightening: "Frightening"
  };

  return Object.entries(labels)
    .map(([key, label]) => {
      const severity = String(guide[key] || "").trim();
      if (!severity || severity.toLowerCase() === "none") {
        return null;
      }
      return { label, severity };
    })
    .filter(Boolean)
    .sort((left, right) => {
      const leftRank = severityRank[left.severity.toLowerCase()] ?? 50;
      const rightRank = severityRank[right.severity.toLowerCase()] ?? 50;
      return leftRank - rightRank;
    })
    .slice(0, 5);
}

export function buildLocalizedParentalWarnings(guide = {}) {
  const labels = {
    nudity: t("parental_nudity", {}, "Nudity"),
    violence: t("parental_violence", {}, "Violence"),
    profanity: t("parental_profanity", {}, "Profanity"),
    alcohol: t("parental_alcohol", {}, "Alcohol/Drugs"),
    frightening: t("parental_frightening", {}, "Frightening")
  };
  const severityLabels = {
    severe: t("parental_severity_severe", {}, "Severe"),
    moderate: t("parental_severity_moderate", {}, "Moderate"),
    mild: t("parental_severity_mild", {}, "Mild")
  };
  const severityRank = {
    severe: 0,
    moderate: 1,
    mild: 2
  };
  return Object.entries(labels)
    .map(([key, label]) => ({
      label,
      severityKey: String(guide?.[key] || "")
        .trim()
        .toLowerCase()
    }))
    .filter((entry) => entry.severityKey && entry.severityKey !== "none")
    .sort((left, right) => (severityRank[left.severityKey] ?? 50) - (severityRank[right.severityKey] ?? 50))
    .map((entry) => ({
      label: entry.label,
      severity: severityLabels[entry.severityKey] || entry.severityKey
    }))
    .slice(0, 5);
}

export function normalizePlayableImdbId(value = "") {
  const candidate = String(value || "")
    .trim()
    .split(":")[0];
  return /^tt\d+$/i.test(candidate) ? candidate : "";
}

export function normalizePlayableTmdbId(value = "") {
  const raw = String(value || "").trim();
  if (!raw || /^tt\d+$/i.test(raw)) {
    return 0;
  }
  const numeric = raw.replace(/^tmdb:/i, "").split(":")[0];
  return /^\d+$/.test(numeric) ? Number(numeric) : 0;
}

export function normalizePlayableTraktId(value = "") {
  const raw = String(value || "").trim();
  const numeric = raw.replace(/^trakt:/i, "").split(":")[0];
  return /^\d+$/.test(numeric) ? Number(numeric) : 0;
}
