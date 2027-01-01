import { customPosterForItem } from "../../../core/poster/customPoster.js";
import { Router } from "../../navigation/routerState.js";

import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";

import { getTvRuntimePerformanceProfile } from "../../../platform/tvRuntimePerformance.js";

import { isTitleItemWatched, renderTitleStatusBadge, renderTitleWatchedBadge } from "../../components/watchedTitleBadge.js";

import { posterShape } from "../../components/posterGrid.js";

import { buildModernRowKey } from "./modernHomeLayout.js";

import { buildImageFallbackErrorHandler, encodeHeroBackdropFallbacks } from "./homeImageHelpers.js";

import { escapeAttribute, escapeHtml, firstNonEmpty, uniqueNonEmptyValues } from "./homeUtils.js";

import { normalizeCollectionFolderItem } from "./homeScreenHelpers-05-normalize-collection-folder-item.js";
import { isCollectionFolderItem, normalizeCollectionPosterShape } from "./homeScreenHelpers-04-animate-hero-logo-swap.js";
import { buildPosterSubtitle } from "./homeScreenHelpers-12-build-hero-indicators.js";
import { buildLazyImageAttributes } from "./homeScreenHelpers-14-get-home-grid-column-count.js";
import { normalizeCatalogItem } from "./homeScreenHelpers-08-partition-continue-watching-rows.js";
import { cardSizedTmdbBackdropUrl, normalizeTmdbBackdropUrl, normalizeTmdbPosterUrl } from "../../../core/tmdb/tmdbImageUrl.js";

export function createPosterCardMarkup(
  item,
  rowIndex,
  itemIndex,
  itemType,
  rowData = null,
  showLabels = true,
  layoutMode = "classic",
  isExpanded = false,
  preferLandscapePoster = false,
  deferImages = false,
  watchedTitleIds = null,
  posterSettings
) {
  // Smart-TV runtimes hand every poster to the lazy hydration pass rather than
  // letting the markup load it straight away. An eager src decodes the artwork
  // at its natural size the moment the row mounts, so a home screen with fifty
  // catalogs decodes every poster it has ever mounted and never gives one back.
  // Android never does this: LazyRow only composes what is near the viewport.
  const deferPosterImages = deferImages || (Router.getCurrent() === "home" && getTvRuntimePerformanceProfile().isTvRuntime);
  const suppressPosterText = Boolean(rowData?.suppressPosterText);
  const rowKey = String(rowData?.homeCatalogKey || buildModernRowKey(rowData || {})).trim();
  const collectionSeed =
    rowData?.rowKind === "collection"
      ? {
          ...(item || {}),
          collectionId: item?.collectionId || rowData?.collectionId || rowData?.collection?.id,
          collectionTitle: item?.collectionTitle || rowData?.collectionTitle || rowData?.collection?.title
        }
      : item;
  const collectionItem =
    rowData?.rowKind === "collection"
      ? normalizeCollectionFolderItem(collectionSeed, rowData?.collection || null)
      : isCollectionFolderItem(item)
        ? normalizeCollectionFolderItem(item)
        : null;
  if (collectionItem) {
    const visualSrc = firstNonEmpty(collectionItem.poster, collectionItem.coverImageUrl, collectionItem.backdrop);
    const subtitle = buildPosterSubtitle(collectionItem, layoutMode);
    const tileShape = normalizeCollectionPosterShape(collectionItem.tileShape);
    const shapeClass =
      tileShape === "POSTER" ? "" : tileShape === "SQUARE" ? " is-collection-square" : " is-landscape is-collection-landscape";
    const focusGifOverlay =
      collectionItem.focusGifEnabled && collectionItem.focusGifUrl
        ? `<img class="home-poster-focus-gif" data-src="${escapeAttribute(collectionItem.focusGifUrl)}" alt="" aria-hidden="true" />`
        : "";
    const collectionDisplayTitle = collectionItem.name || collectionItem.heroTitle || collectionItem.collectionTitle || "Collection";
    const gridCollectionTitle =
      layoutMode === "grid" && !collectionItem.hideTitle
        ? `<div class="home-collection-title-overlay" dir="auto">${escapeHtml(collectionDisplayTitle)}</div>`
        : "";
    const contentMarkup = visualSrc
      ? `<img class="content-poster" ${buildLazyImageAttributes(visualSrc, { defer: deferPosterImages })} alt="" />`
      : collectionItem.coverEmoji
        ? `<div class="home-collection-emoji" aria-hidden="true">${escapeHtml(collectionItem.coverEmoji)}</div>`
        : '<div class="content-poster placeholder"></div>';
    return `
      <article class="home-content-card home-poster-card home-collection-card focusable${shapeClass}" role="button" aria-label="${escapeAttribute(collectionDisplayTitle)}"
               tabindex="0"
               data-nav-zone="main"
               data-nav-row="${rowIndex}"
               data-nav-col="${itemIndex}"
               data-nav-row-key="${escapeAttribute(rowKey)}"
               data-action="openCollectionFolder"
               data-row-index="${rowIndex}"
               data-item-index="${itemIndex}"
               data-item-id="${escapeAttribute(collectionItem.id)}"
               data-item-type="collection_folder"
               data-item-title="${escapeAttribute(collectionItem.name || collectionItem.heroTitle || collectionItem.collectionTitle || "Collection")}"
               data-collection-id="${escapeAttribute(collectionItem.collectionId)}"
               data-folder-id="${escapeAttribute(collectionItem.folderId)}"
               data-collection-title="${escapeAttribute(collectionItem.collectionTitle || "")}"
               data-focus-gif-enabled="${collectionItem.focusGifEnabled ? "true" : "false"}"
               data-focus-gif-src="${escapeAttribute(collectionItem.focusGifUrl || "")}"
               data-hero-video-url="${escapeAttribute(collectionItem.heroVideoUrl || "")}"
               data-logo-src="${escapeAttribute(collectionItem.titleLogoUrl || "")}"
               data-backdrop-src="${escapeAttribute(collectionItem.heroBackdropUrl || collectionItem.backdrop || "")}">
        <div class="home-poster-frame">
          ${contentMarkup}
          ${focusGifOverlay}
          ${gridCollectionTitle}
        </div>
        ${
          layoutMode === "classic" && !collectionItem.hideTitle
            ? `
          <div class="home-poster-copy">
            <div class="home-poster-title" dir="auto">${escapeHtml(collectionDisplayTitle)}</div>
            ${subtitle ? `<div class="home-poster-subtitle" dir="auto">${escapeHtml(subtitle)}</div>` : ""}
          </div>
        `
            : ""
        }
      </article>
    `;
  }
  const isLoading = Boolean(item?.isLoading);
  const cardSettings = posterSettings || LayoutPreferences.get();
  const shape = posterShape(item, preferLandscapePoster);
  const normalized = customPosterForItem(
    normalizeCatalogItem(item, itemType),
    Router.getCurrent() === "folderDetail" || rowData?.rowKind === "collection" ? "collections" : "home",
    shape,
    cardSettings
  );
  const subtitle = buildPosterSubtitle(normalized, layoutMode);
  // Android's "always backdrop with logo" ignores supplied landscape artwork and
  // draws the backdrop with the clearlogo/title overlay instead.
  const ignoreLandscapePoster = (layoutMode === "modern" || preferLandscapePoster) && Boolean(cardSettings.alwaysShowLandscapeClearlogo);
  const preferredLandscapePosterSrc = ignoreLandscapePoster ? "" : firstNonEmpty(normalized.landscapePoster);
  const useLandscapePoster = Boolean(preferLandscapePoster);
  const landscapeVisualSrc = firstNonEmpty(
    preferredLandscapePosterSrc,
    normalized.frozenBackdropUrl,
    normalized.background,
    normalized.backdrop,
    normalized.backdropUrl,
    normalized.poster,
    normalized.thumbnail
  );
  const rawBackdropSrc = useLandscapePoster
    ? landscapeVisualSrc
    : firstNonEmpty(preferredLandscapePosterSrc, normalized.background, normalized.backdrop, normalized.backdropUrl, normalized.poster);
  const rawPosterSrc = useLandscapePoster
    ? landscapeVisualSrc
    : firstNonEmpty(
        normalized.poster,
        normalized.thumbnail,
        normalized.background,
        preferredLandscapePosterSrc,
        normalized.backdrop,
        normalized.backdropUrl
      );
  const backdropSrc = normalizeTmdbBackdropUrl(rawBackdropSrc);
  const posterSrc = useLandscapePoster ? backdropSrc : normalizeTmdbPosterUrl(rawPosterSrc);
  const cardImageSrc = shape === "landscape" ? cardSizedTmdbBackdropUrl(posterSrc) : posterSrc;
  // Android retries alternate artwork when the card's current image fails
  // (custom landscape posters and failing addon fields included) instead of
  // leaving the card blank while the rest of the row loads.
  const normalizePosterFallbackUrl = useLandscapePoster
    ? (source) => cardSizedTmdbBackdropUrl(normalizeTmdbBackdropUrl(source))
    : normalizeTmdbPosterUrl;
  const posterFallbackSources = (
    useLandscapePoster
      ? [
          normalized.rawLandscapePosterUrl,
          normalized.background,
          normalized.backdrop,
          normalized.backdropUrl,
          normalized.frozenBackdropUrl,
          preferredLandscapePosterSrc,
          normalized.poster,
          normalized.thumbnail,
          normalized.rawPosterUrl
        ]
      : [
          normalized.rawPosterUrl,
          normalized.poster,
          normalized.thumbnail,
          normalized.background,
          normalized.backdrop,
          normalized.backdropUrl,
          normalized.landscapePoster,
          normalized.rawLandscapePosterUrl
        ]
  )
    .map((source) => normalizePosterFallbackUrl(source))
    .filter((source) => source && source !== cardImageSrc);
  const posterFallbackQueue = encodeHeroBackdropFallbacks(uniqueNonEmptyValues(posterFallbackSources));
  const posterFallbackAttributes = `${posterFallbackQueue ? ` data-fallback-srcs="${escapeAttribute(posterFallbackQueue)}"` : ""} onerror="${buildImageFallbackErrorHandler()}"`;
  const expandedVisualSrc = firstNonEmpty(backdropSrc, posterSrc);
  const expandedClass = isExpanded ? " is-expanded" : "";
  // "is-landscape" is Landscape Poster Mode; the addon's own shape only changes the card size.
  const landscapeClass = useLandscapePoster ? " is-landscape" : shape === "poster" ? "" : ` is-shape-${shape}`;
  const landscapeArtworkClass = layoutMode === "modern" && preferredLandscapePosterSrc ? " has-landscape-artwork" : "";
  const focusableClass = isLoading ? "" : " focusable";
  const loadingClass = isLoading ? " home-poster-card-loading" : "";
  const shouldShowLabels = showLabels && !isLoading && !suppressPosterText;
  const watchedBadge = !isLoading
    ? typeof renderTitleStatusBadge === "function"
      ? renderTitleStatusBadge(normalized, watchedTitleIds, cardSettings.showLibraryBadge !== false)
      : isTitleItemWatched(normalized, watchedTitleIds)
        ? renderTitleWatchedBadge()
        : ""
    : "";
  const needsEagerGradient = layoutMode === "modern" && useLandscapePoster && !preferredLandscapePosterSrc && !isLoading;
  const expandedLayersMarkup = isExpanded
    ? `
        ${
          !isLoading && expandedVisualSrc
            ? `<img class="home-poster-expanded-backdrop" data-src="${escapeAttribute(expandedVisualSrc)}" decoding="async" loading="lazy" alt="" aria-hidden="true" />`
            : '<div class="home-poster-expanded-backdrop placeholder" aria-hidden="true"></div>'
        }
        <div class="home-poster-trailer-layer"></div>
        <div class="home-poster-expanded-gradient"></div>`
    : needsEagerGradient
      ? '<div class="home-poster-expanded-gradient"></div>'
      : "";
  const expandedBrandMarkup = isExpanded
    ? `
        <div class="home-poster-expanded-brand">
          ${buildExpandedPosterBrandMarkup(isLoading ? { name: normalized.name } : normalized)}
        </div>`
    : "";
  const titleWidths = [116, 128, 104, 132, 120, 140, 110, 124, 136, 112];
  const subtitleWidths = [82, 96, 74, 90, 88, 100, 80, 94, 86, 92];
  const safeIndex = Math.max(0, Number(itemIndex) || 0);
  const titleWidth = titleWidths[safeIndex % titleWidths.length];
  const subtitleWidth = subtitleWidths[safeIndex % subtitleWidths.length];
  return `
    <article class="home-content-card home-poster-card${focusableClass}${expandedClass}${landscapeClass}${landscapeArtworkClass}${loadingClass}" role="button" aria-label="${escapeAttribute(normalized.name || "Untitled")}"
             ${isLoading ? "" : 'tabindex="0"'}
             ${
               isLoading
                 ? ""
                 : `data-nav-zone="main"
             data-nav-row="${rowIndex}"
             data-nav-col="${itemIndex}"
             data-nav-row-key="${escapeAttribute(rowKey)}"`
             }
             ${
               isLoading
                 ? 'aria-disabled="true"'
                 : `data-action="openDetail"
             data-row-index="${rowIndex}"
             data-item-index="${itemIndex}"
             data-item-id="${escapeAttribute(normalized.id)}"
             data-item-type="${escapeAttribute(normalized.type || itemType || "movie")}"
             data-item-title="${escapeAttribute(normalized.name || "Untitled")}"
             data-poster-src="${escapeAttribute(posterSrc || "")}"
             data-backdrop-src="${escapeAttribute(backdropSrc || "")}"
             data-logo-src="${escapeAttribute(normalized.logo || "")}"
             data-addon-base-url="${escapeAttribute(rowData?.addonBaseUrl || normalized.addonBaseUrl || "")}"
             data-addon-id="${escapeAttribute(rowData?.addonId || normalized.addonId || "")}"
             data-addon-name="${escapeAttribute(rowData?.addonName || normalized.addonName || "")}"
             data-catalog-type="${escapeAttribute(rowData?.type || normalized.catalogType || "")}"`
             }>
      <div class="home-poster-frame">
        ${
          !isLoading && posterSrc
            ? `<img class="content-poster" ${buildLazyImageAttributes(cardImageSrc, { defer: deferPosterImages })} alt=""${posterFallbackAttributes} />`
            : '<div class="content-poster placeholder"></div>'
        }
        ${expandedLayersMarkup}
        ${watchedBadge}
        ${expandedBrandMarkup}
        ${
          !isLoading &&
          useLandscapePoster &&
          !preferredLandscapePosterSrc &&
          !suppressPosterText &&
          (layoutMode !== "grid" || normalized.logo || !showLabels)
            ? `
          <div class="home-poster-landscape-copy" aria-hidden="true">
            ${
              normalized.logo
                ? `<img class="home-poster-landscape-logo" ${buildLazyImageAttributes(normalized.logo, { defer: deferPosterImages })} alt="" />`
                : `<div class="home-poster-landscape-title">${escapeHtml(normalized.name || "Untitled")}</div>`
            }
            ${subtitle && layoutMode === "modern" ? `<div class="home-poster-landscape-subtitle">${escapeHtml(subtitle)}</div>` : ""}
          </div>
        `
            : ""
        }
      </div>
      ${
        shouldShowLabels
          ? `
        <div class="home-poster-copy">
          <div class="home-poster-title" dir="auto">${escapeHtml(normalized.name || "Untitled")}</div>
          ${subtitle ? `<div class="home-poster-subtitle" dir="auto">${escapeHtml(subtitle)}</div>` : ""}
        </div>
      `
          : isLoading
            ? `
        <div class="home-poster-copy home-poster-copy-skeleton" aria-hidden="true"
             style="--poster-skeleton-title:${titleWidth}px;--poster-skeleton-subtitle:${subtitleWidth}px;">
          <div class="home-poster-skeleton-line home-poster-skeleton-title"></div>
          <div class="home-poster-skeleton-line home-poster-skeleton-subtitle"></div>
        </div>
      `
            : ""
      }
    </article>
  `;
}

export function buildExpandedPosterBrandMarkup(item) {
  return item.logo
    ? `<img class="home-poster-expanded-logo" data-src="${escapeAttribute(item.logo)}" decoding="async" loading="lazy" alt="${escapeAttribute(item.name || "content")}" />`
    : `<div class="home-poster-expanded-title" dir="auto">${escapeHtml(item.name || "Untitled")}</div>`;
}
