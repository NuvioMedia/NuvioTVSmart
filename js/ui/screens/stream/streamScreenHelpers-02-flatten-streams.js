import { canResolveMediaServerStream } from "../../../data/mediaserver/mediaServerRepository.js";













import { DirectDebridResolver } from "../../../core/debrid/directDebridResolver.js";
import { UsenetResolver } from "../../../core/usenet/usenetResolver.js";




import { WebOsEngineFsResolver } from "../../../core/p2p/webosEngineFsResolver.js";

import { TizenStreamingServerResolver } from "../../../core/p2p/tizenStreamingServerResolver.js";


import { StreamBadgeSettingsStore } from "../../../data/local/streamBadgeSettingsStore.js";

import { ensureWebOsImageProxyReady } from "../../../core/media/imageProxy.js";

import {
  normalizeAddonLogoUrl,
  preloadAddonLogoUrls,
  
} from "../../../core/media/addonLogoCache.js";

import { Environment } from "../../../platform/environment.js";





import { matchStreamBadges } from "../../../core/streams/streamBadgeRules.js";

import { normalizeMathematicalAlphanumericSymbols } from "../../../core/streams/streamDisplayText.js";




import { streamMergeKey, mergeStreamItem, STREAM_BADGE_LIMIT } from "./streamScreenHelpers-01-stream-badge-limit.js";

export function flattenStreams(streamResult) {
  if (!streamResult || streamResult.status !== "success") {
    return [];
  }
  const flattened = [];
  (streamResult.data || []).forEach((group) => {
    const groupName = group.addonName || "Addon";
    (group.streams || []).forEach((stream, index) => {
      const streamOrigin = {
        ...(group.streamOrigin || {}),
        ...(stream.streamOrigin || {}),
        kind:
          group.streamOrigin?.kind || stream.streamOrigin?.kind || (group.sourceProviderId || stream.sourceProviderId ? "plugin" : "addon"),
        addonId: stream.addonId || group.addonId || group.streamOrigin?.addonId || stream.streamOrigin?.addonId || null,
        addonBaseUrl:
          stream.addonBaseUrl || group.addonBaseUrl || group.streamOrigin?.addonBaseUrl || stream.streamOrigin?.addonBaseUrl || null,
        addonName: stream.addonName || group.addonName || group.streamOrigin?.addonName || stream.streamOrigin?.addonName || groupName,
        sourceProviderId:
          stream.sourceProviderId ||
          group.sourceProviderId ||
          stream.streamOrigin?.sourceProviderId ||
          group.streamOrigin?.sourceProviderId ||
          null
      };
      const entry = {
        id: stream.id || `${groupName}-${index}-${stream.url || stream.externalUrl || stream.ytId || ""}`,
        name: stream.name || null,
        title: stream.title || null,
        description: stream.description || null,
        url: stream.url || null,
        ytId: stream.ytId || null,
        infoHash: stream.infoHash || null,
        fileIdx: stream.fileIdx ?? null,
        engineFs: stream.engineFs || stream.raw?.engineFs || null,
        nzbUrl: stream.nzbUrl || stream.raw?.nzbUrl || null,
        servers: Array.isArray(stream.servers) ? stream.servers : (Array.isArray(stream.raw?.servers) ? stream.raw.servers : []),
        builtInUsenet: Boolean(stream.builtInUsenet || stream.raw?.builtInUsenet || stream.nzbUrl || stream.raw?.nzbUrl),
        usenetSeason: stream.usenetSeason ?? stream.raw?.usenetSeason ?? null,
        usenetEpisode: stream.usenetEpisode ?? stream.raw?.usenetEpisode ?? null,
        fileMustInclude: stream.fileMustInclude || stream.raw?.fileMustInclude || null,
        builtInUsenetRank: stream.builtInUsenetRank ?? stream.raw?.builtInUsenetRank ?? null,
        externalUrl: stream.externalUrl || null,
        behaviorHints: stream.behaviorHints || null,
        sources: Array.isArray(stream.sources) ? stream.sources : [],
        quality: stream.quality || null,
        qualityValue: Number.isFinite(Number(stream.qualityValue)) ? Number(stream.qualityValue) : -1,
        clientResolve: stream.clientResolve || null,
        debridCacheStatus: stream.debridCacheStatus || null,
        streamPresentation: stream.streamPresentation || null,
        subtitles: Array.isArray(stream.subtitles) ? stream.subtitles : [],
        addonId: stream.addonId || group.addonId || null,
        addonBaseUrl: stream.addonBaseUrl || group.addonBaseUrl || null,
        addonName: stream.addonName || groupName,
        addonLogo: stream.addonLogo || group.addonLogo || null,
        pluginSourceName: stream.pluginSourceName || stream.raw?.pluginSourceName || group.pluginSourceName || null,
        sourceProviderId:
          stream.sourceProviderId ||
          group.sourceProviderId ||
          stream.streamOrigin?.sourceProviderId ||
          group.streamOrigin?.sourceProviderId ||
          null,
        streamOrigin,
        addonOrderIndex: Number.isFinite(Number(stream.addonOrderIndex))
          ? Number(stream.addonOrderIndex)
          : Number(group.addonOrderIndex ?? Number.MAX_SAFE_INTEGER),
        mimeType: stream.mimeType || stream.raw?.mimeType || stream.type || stream.source || null,
        sourceType: stream.sourceType || stream.mimeType || stream.type || stream.source || "",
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
    if (!item) {
      return;
    }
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

export async function ensureAddonLogoImageProxyReady() {
  if (!Environment.isWebOS()) {
    return false;
  }
  try {
    return await ensureWebOsImageProxyReady();
  } catch (_) {
    return false;
  }
}

export async function preloadMatchedStreamBadgeImages(streams = [], settings = StreamBadgeSettingsStore.snapshot()) {
  const urls = new Set();
  (streams || []).forEach((stream) => {
    matchStreamBadges(stream, settings?.rules)
      .slice(0, STREAM_BADGE_LIMIT)
      .forEach((badge) => {
        const url = normalizeAddonLogoUrl(badge.imageURL);
        if (url) {
          urls.add(url);
        }
      });
  });
  await preloadAddonLogoUrls(urls);
}

export function getStreamHeadline(stream = {}) {
  const primary = [stream.name, stream.title, stream.description].find((value) => String(value || "").trim());
  if (!primary) {
    return stream.addonName || "Unknown source";
  }
  const name = String(primary).trim();
  return Environment.isWebOS() ? normalizeMathematicalAlphanumericSymbols(name) : name;
}

export function getStreamDescriptionLines(stream = {}) {
  const displayDescription = String(stream.description || stream.title || "").trim();
  const displayName = String(stream.name || stream.title || stream.description || "").trim();
  if (!displayDescription || displayDescription === displayName) {
    return [];
  }
  return displayDescription
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}
