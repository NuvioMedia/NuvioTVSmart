import { PlayerSettingsStore } from "../../../data/local/playerSettingsStore.js";

import { applyTrailerCaptionParams, trailerCaptionOptions } from "../../../core/detail/trailerCaptions.js";

import { buildCollectionHomeKey } from "../../../data/local/collectionsStore.js";

import { YOUTUBE_PROXY_URL } from "../../../config.js";

import { firstNonEmpty } from "./homeUtils.js";

import { normalizeAnimatedCollectionAssetUrl, normalizeCollectionPosterShape } from "./homeScreenHelpers-04-animate-hero-logo-swap.js";
import { normalizeCatalogItem } from "./homeScreenHelpers-08-partition-continue-watching-rows.js";

export function normalizeCollectionFolderItem(item, collectionMeta = null) {
  if (!item) {
    return null;
  }
  const collectionId = firstNonEmpty(item.collectionId, collectionMeta?.id);
  const folderId = firstNonEmpty(item.folderId, item.id);
  const title = firstNonEmpty(item.rawTitle, item.folderTitle, item.title, item.name, item.heroTitle);
  if (!collectionId || !folderId || !title) {
    return null;
  }
  const collectionTitle = firstNonEmpty(item.collectionTitle, collectionMeta?.title);
  const coverImageUrl = firstNonEmpty(item.coverImageUrl, item.coverImage);
  const focusGifUrl = normalizeAnimatedCollectionAssetUrl(firstNonEmpty(item.focusGifUrl));
  const focusGifEnabled = item.focusGifEnabled !== false;
  const hideTitle = Boolean(item.hideTitle);
  const tileShape = normalizeCollectionPosterShape(item.tileShape || item.posterShape);
  const coverEmoji = firstNonEmpty(item.coverEmoji);
  const cardImage = firstNonEmpty(coverImageUrl, collectionMeta?.backdropImageUrl);
  const heroBackdrop = firstNonEmpty(item.heroBackdropUrl, coverImageUrl, collectionMeta?.backdropImageUrl);
  return {
    ...item,
    id: `collection:${collectionId}:${folderId}`,
    type: "collection_folder",
    apiType: "collection_folder",
    heroSource: "collection",
    rawTitle: title,
    name: hideTitle ? "" : title,
    title: hideTitle ? "" : title,
    heroTitle: hideTitle ? "" : coverEmoji ? `${coverEmoji}  ${title}` : title,
    subtitle: hideTitle ? "" : collectionTitle,
    poster: cardImage,
    background: heroBackdrop,
    backdrop: heroBackdrop,
    landscapePoster: heroBackdrop,
    logo: firstNonEmpty(item.titleLogoUrl),
    description: "",
    genres: [],
    collectionId,
    collectionTitle,
    folderId,
    coverImageUrl,
    focusGifUrl,
    focusGifEnabled,
    coverEmoji,
    tileShape,
    hideTitle,
    heroBackdropUrl: firstNonEmpty(item.heroBackdropUrl),
    heroVideoUrl: firstNonEmpty(item.heroVideoUrl),
    titleLogoUrl: firstNonEmpty(item.titleLogoUrl)
  };
}

export function buildCollectionHomeRow(collection = {}) {
  const rowKey = buildCollectionHomeKey(collection);
  return {
    rowKind: "collection",
    collectionId: collection.id,
    collectionTitle: collection.title,
    collection,
    type: "collection_folder",
    homeCatalogKey: rowKey,
    homeCatalogDisableKey: rowKey,
    pinToTop: Boolean(collection.pinToTop),
    focusGlowEnabled: collection.focusGlowEnabled !== false,
    viewMode: String(collection.viewMode || "TABBED_GRID"),
    showAllTab: collection.showAllTab !== false,
    result: {
      status: "success",
      data: {
        items: (Array.isArray(collection.folders) ? collection.folders : [])
          .map((folder) =>
            normalizeCollectionFolderItem(
              {
                ...folder,
                collectionId: collection.id,
                collectionTitle: collection.title
              },
              collection
            )
          )
          .filter(Boolean)
      }
    }
  };
}

export function normalizeHomeRowItem(row = null, item = null) {
  if (!row || !item) {
    return null;
  }
  if (row.rowKind === "collection") {
    return normalizeCollectionFolderItem(
      item,
      row.collection || {
        id: row.collectionId,
        title: row.collectionTitle
      }
    );
  }
  return normalizeCatalogItem(item, row.type || "movie");
}

export function formatEpisodeCode(season, episode) {
  const seasonNumber = Number(season);
  const episodeNumber = Number(episode);
  if (season != null && Number.isFinite(seasonNumber) && seasonNumber >= 0 && Number.isFinite(episodeNumber) && episodeNumber > 0) {
    return `S${seasonNumber} E${episodeNumber}`;
  }
  if (Number.isFinite(episodeNumber) && episodeNumber > 0) {
    return `E${episodeNumber}`;
  }
  return "";
}

export function resolveYoutubeId(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  const directMatch = raw.match(/^[A-Za-z0-9_-]{11}$/);
  if (directMatch) {
    return directMatch[0];
  }
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtube\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
    /(?:youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/i
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }
  return "";
}

export function homeTrailerCaptionOptions() {
  return trailerCaptionOptions(PlayerSettingsStore.get() || {});
}

export function buildYoutubeEmbedUrl(videoId, { muted = true, captionsEnabled = false, captionsLanguage = "" } = {}) {
  const cleanId = resolveYoutubeId(videoId);
  if (!cleanId) {
    return "";
  }
  const proxyBase = String(YOUTUBE_PROXY_URL || "").trim();
  if (proxyBase) {
    try {
      const proxyUrl = new URL(proxyBase, globalThis?.location?.href || "https://example.com/");
      proxyUrl.searchParams.set("v", cleanId);
      proxyUrl.searchParams.set("autoplay", "1");
      proxyUrl.searchParams.set("muted", muted ? "1" : "0");
      // Home reveals the layer only after YouTube's startup chrome settles, so
      // the proxy must keep playback muted until the reveal asks for sound.
      proxyUrl.searchParams.set("hold_muted", "1");
      proxyUrl.searchParams.set("controls", "0");
      proxyUrl.searchParams.set("loop", "1");
      proxyUrl.searchParams.set("playlist", cleanId);
      proxyUrl.searchParams.set("playsinline", "1");
      proxyUrl.searchParams.set("rel", "0");
      applyTrailerCaptionParams(proxyUrl.searchParams, { captionsEnabled, captionsLanguage });
      return proxyUrl.toString();
    } catch (_) {
      return "";
    }
  }
  if (typeof globalThis?.document === "undefined") {
    return "";
  }
  const params = new URLSearchParams({
    autoplay: "1",
    mute: muted ? "1" : "0",
    controls: "0",
    loop: "1",
    playlist: cleanId,
    playsinline: "1",
    rel: "0",
    modestbranding: "1",
    enablejsapi: "1",
    iv_load_policy: "3"
  });
  applyTrailerCaptionParams(params, { captionsEnabled, captionsLanguage });
  const origin = String(globalThis?.location?.origin || "").trim();
  if (/^https?:\/\//i.test(origin)) {
    params.set("origin", origin);
  }
  return `https://www.youtube.com/embed/${cleanId}?${params.toString()}`;
}
