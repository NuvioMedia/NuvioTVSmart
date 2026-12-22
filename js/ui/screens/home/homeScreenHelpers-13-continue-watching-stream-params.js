import { unchangedHomeRowMarkup } from "./homeDomUpdate.js";

import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";

import { I18n } from "../../../i18n/index.js";

import { buildModernRowKey } from "./modernHomeLayout.js";

import {
  HOME_GRID_COMPACT_ROW_COUNT,
  HOME_GRID_DEFAULT_ROW_COUNT,
  HOME_GRID_SAFE_MAX_COLUMNS,
  HOME_MAX_ITEMS_PER_ROW_DEFAULT
} from "./homeConstants.js";

import { escapeAttribute, escapeHtml, firstNonEmpty, formatCatalogRowTitle, isMediaServerResumeRow } from "./homeUtils.js";

import { normalizeContinueWatchingItem } from "./homeScreenHelpers-09-normalize-continue-watching-item.js";
import { isSeriesTypeForContinueWatching } from "./homeScreenHelpers-06-resolve-trailer-source.js";
import { buildCatalogLoadingItems } from "./homeScreenHelpers-08-partition-continue-watching-rows.js";
import { shouldDeferHomeRowImages } from "./homeScreenHelpers-14-get-home-grid-column-count.js";
import { createPosterCardMarkup } from "./homeScreenHelpers-15-create-poster-card-markup.js";
import { renderRowHeader } from "./homeScreenHelpers-12-build-hero-indicators.js";
import { t } from "./homeScreenHelpers-01-modern-sidebar-pill-auto-collapse-ms.js";

export function continueWatchingStreamParams(item, options = {}) {
  const normalized = normalizeContinueWatchingItem(item);
  if (!normalized?.contentId) {
    return null;
  }
  const isSeries = isSeriesTypeForContinueWatching(normalized.type);
  return {
    itemId: normalized.contentId,
    itemType: normalized.type || "movie",
    imdbId: normalized.imdbId || null,
    tmdbId: normalized.tmdbId || null,
    traktId: normalized.traktId || null,
    contentLanguage: normalized.originalLanguage || null,
    itemTitle: normalized.title || normalized.contentId || "Untitled",
    playerTitle: normalized.title || normalized.contentId || "Untitled",
    playerEpisodeTitle: isSeries ? normalized.episodeTitle || "" : "",
    playerReleaseYear: isSeries ? "" : String(normalized.releaseInfo || "").match(/\b(19|20)\d{2}\b/)?.[0] || "",
    // Do not turn contentId into a synthetic videoId; the player and sync layer should keep
    // progress identity stable across entry points.
    videoId: normalized.videoId || null,
    season: isSeries ? normalized.season : null,
    episode: isSeries ? normalized.episode : null,
    episodeTitle: isSeries ? normalized.episodeTitle || "" : "",
    backdrop: firstNonEmpty(normalized.backdrop, normalized.background, normalized.landscapePoster, normalized.poster),
    landscapePoster: firstNonEmpty(normalized.landscapePoster, normalized.backdrop, normalized.background, normalized.poster),
    poster: firstNonEmpty(normalized.poster, normalized.backdrop, normalized.background),
    logo: firstNonEmpty(normalized.logo),
    resumePositionMs: options.startOver ? 0 : Number(normalized.positionMs || 0) || 0,
    resumeProgressPercent: options.startOver ? null : (normalized.progressPercent ?? null),
    resumeDurationMs: options.startOver ? 0 : Number(normalized.durationMs || 0) || 0,
    resumeStreamIdentity: options.startOver ? null : normalized.streamIdentity || null,
    startFromBeginning: Boolean(options.startOver),
    manualSelection: Boolean(options.manualSelection)
  };
}

export function renderLegacyCatalogRowsMarkup(rows = [], options = {}) {
  const {
    layoutMode = "classic",
    showPosterLabels = true,
    showCatalogAddonName = true,
    showCatalogTypeSuffix = true,
    focusedRowKey = "",
    focusedItemIndex = -1,
    expandFocusedPoster = false,
    rowItemLimit = HOME_MAX_ITEMS_PER_ROW_DEFAULT,
    gridMaxDisplayItems = HOME_GRID_SAFE_MAX_COLUMNS * HOME_GRID_DEFAULT_ROW_COUNT,
    watchedTitleIds = null,
    posterSettings = null,
    preferLandscapePosters = false,
    deferImages = true,
    // Folder rows on Android end with "Load More", and only while there is more.
    loadMoreLabel = "",
    // Row key to the markup now in the DOM: as in the Modern layout, rows left
    // unchanged by a refresh are sent as empty stand-ins and not parsed again.
    mountedRowMarkups = null
  } = options;
  const catalogSeeAllMap = new Map();
  const sectionsMarkup = [];
  const domSectionsMarkup = [];
  const rowMarkups = new Map();
  // One preference read per render pass: get() clones the profile store and
  // rewrites the root card-depth variables, which is far too much per card.
  const cardSettings = posterSettings || LayoutPreferences.get();

  rows.forEach((rowData, rowIndex) => {
    const isCollectionRow = rowData?.rowKind === "collection";
    const items = Array.isArray(rowData?.result?.data?.items) ? rowData.result.data.items : [];
    const isLoading = rowData?.result?.status === "loading";
    const rowKey = String(rowData?.homeCatalogKey || buildModernRowKey(rowData));
    const loadingItems = isLoading && !rowData.statusMarkup ? rowData.loadingItems || buildCatalogLoadingItems(rowKey, rowItemLimit) : [];
    const rowItems = items.length ? items : loadingItems;
    if (!rowItems.length && !rowData.statusMarkup) {
      return;
    }

    const seeAllId = `${rowData.addonId || "addon"}_${rowData.catalogId || "catalog"}_${rowData.type || "movie"}`;
    if (!isLoading && !isCollectionRow) {
      const catalogResultData = rowData?.result?.data || {};
      catalogSeeAllMap.set(seeAllId, {
        addonBaseUrl: rowData.addonBaseUrl || "",
        addonId: rowData.addonId || "",
        addonName: rowData.addonName || "",
        catalogId: rowData.catalogId || "",
        catalogName: rowData.catalogName || "",
        type: rowData.type || "movie",
        initialItems: items,
        initialNextSkip: Number(catalogResultData.nextSkip || 0),
        initialHasMore: Boolean(catalogResultData.hasMore),
        supportsSkip: rowData.supportsSkip !== false && catalogResultData.supportsSkip !== false,
        skipStep: Number(rowData.skipStep || catalogResultData.skipStep || 100),
        extraArgs: rowData.extraArgs || {}
      });
    }

    const rowTitle = isCollectionRow
      ? String(rowData.collectionTitle || rowData.collection?.title || "Collection")
      : formatCatalogRowTitle(rowData.catalogName, rowData.type, showCatalogTypeSuffix && !isMediaServerResumeRow(rowData));
    const rowSubtitle = layoutMode === "classic" && showCatalogAddonName && rowData.addonName ? `from ${rowData.addonName}` : "";
    const maxItems = Math.max(
      1,
      Number(rowData.visibleItemCount || 0),
      Number(layoutMode === "grid" ? gridMaxDisplayItems : rowItemLimit || HOME_MAX_ITEMS_PER_ROW_DEFAULT)
    );
    const hasSeeAll =
      !isCollectionRow &&
      !isLoading &&
      (layoutMode === "grid"
        ? Boolean(rowData?.result?.data?.hasMore) || items.length > maxItems
        : Boolean(rowData?.result?.data?.hasMore) || (!loadMoreLabel && items.length >= 15));
    const gridLimit = Math.max(1, hasSeeAll ? maxItems - 1 : maxItems);
    const visibleItems = isCollectionRow ? rowItems : layoutMode === "grid" ? rowItems.slice(0, gridLimit) : rowItems.slice(0, maxItems);
    const deferRowImages = deferImages && shouldDeferHomeRowImages(rowIndex, rowKey, focusedRowKey);
    const cardsMarkup = visibleItems
      .map((item, itemIndex) =>
        createPosterCardMarkup(
          item,
          rowIndex,
          itemIndex,
          rowData.type,
          rowData,
          showPosterLabels,
          layoutMode,
          expandFocusedPoster && focusedRowKey === rowKey && focusedItemIndex === itemIndex,
          preferLandscapePosters,
          deferRowImages,
          watchedTitleIds,
          cardSettings
        )
      )
      .join("");
    const trackMarkup = `
      <div class="${layoutMode === "grid" ? "home-grid-track" : "home-track"}" data-track-row-key="${escapeAttribute(rowKey)}">
        ${cardsMarkup}
        ${hasSeeAll ? createSeeAllCardMarkup(seeAllId, rowData, visibleItems.length, rowIndex, loadMoreLabel) : ""}
      </div>
    `;

    const escapedRowKey = escapeAttribute(rowKey);
    const sectionMarkup =
      layoutMode === "grid"
        ? `
        <section class="home-grid-section"
                 data-row-key="${escapedRowKey}"
                 data-row-index="${rowIndex}"
                 data-row-kind="${isCollectionRow ? "collection" : "catalog"}"
                 data-section-title="${escapeAttribute(rowTitle)}">
          <div class="home-grid-section-divider">${escapeHtml(rowTitle)}</div>
          ${trackMarkup}
        </section>
      `
        : `
      <section class="home-row"
               data-row-key="${escapedRowKey}"
               data-row-index="${rowIndex}">
        ${renderRowHeader(rowTitle, rowSubtitle)}
        ${rowItems.length ? trackMarkup : rowData.statusMarkup}
      </section>
    `;
    sectionsMarkup.push(sectionMarkup);
    domSectionsMarkup.push(mountedRowMarkups?.get(rowKey) === sectionMarkup ? unchangedHomeRowMarkup(escapedRowKey) : sectionMarkup);
    rowMarkups.set(rowKey, sectionMarkup);
  });

  return {
    catalogSeeAllMap,
    rowMarkups,
    markup: sectionsMarkup.join(""),
    domMarkup: domSectionsMarkup.join("")
  };
}

export function createSeeAllCardMarkup(seeAllId, rowData, itemIndex = 0, rowIndex = 0, label = "") {
  const rowKey = String(rowData?.homeCatalogKey || buildModernRowKey(rowData)).trim();
  const catalogResultData = rowData?.result?.data || {};
  const hasMore = Boolean(catalogResultData.hasMore);
  const supportsSkip = rowData.supportsSkip !== false && catalogResultData.supportsSkip !== false;
  const seeAllLabel = label || t("action_see_all", {}, "See All");
  const arrowClass = I18n.isRtl() ? " is-rtl" : "";
  return `
    <article class="home-content-card home-seeall-card focusable"
             tabindex="0"
             data-nav-zone="main"
             data-nav-row="${Number.isFinite(Number(rowIndex)) ? Number(rowIndex) : 0}"
             data-nav-col="${Math.max(0, Number(itemIndex || 0))}"
             data-nav-row-key="${escapeAttribute(rowKey)}"
             data-action="openCatalogSeeAll"
             data-see-all-id="${escapeAttribute(seeAllId)}"
             data-addon-base-url="${escapeAttribute(rowData.addonBaseUrl || "")}"
             data-addon-id="${escapeAttribute(rowData.addonId || "")}"
             data-addon-name="${escapeAttribute(rowData.addonName || "")}"
             data-catalog-id="${escapeAttribute(rowData.catalogId || "")}"
             data-catalog-name="${escapeAttribute(rowData.catalogName || "")}"
             data-catalog-type="${escapeAttribute(rowData.type || "")}"
             data-catalog-has-more="${hasMore ? "true" : "false"}"
             data-catalog-skip-step="${Math.max(1, Number(rowData.skipStep || catalogResultData.skipStep || 100))}"
             data-catalog-supports-skip="${supportsSkip ? "true" : "false"}">
      <div class="home-seeall-card-inner">
        <div class="home-seeall-arrow${arrowClass}" aria-hidden="true">&#8594;</div>
        <div class="home-seeall-label" dir="auto">${escapeHtml(seeAllLabel)}</div>
      </div>
      <div class="home-seeall-card-label-spacer" aria-hidden="true"></div>
    </article>
  `;
}

export function groupNodesByOffsetTop(nodes = []) {
  const grouped = [];
  nodes.forEach((node) => {
    const top = Math.round(node.offsetTop);
    const bucket = grouped.find((entry) => Math.abs(entry.top - top) <= 6);
    if (bucket) {
      bucket.nodes.push(node);
      return;
    }
    grouped.push({ top, nodes: [node] });
  });
  grouped.sort((left, right) => left.top - right.top);
  return grouped.map((entry) => entry.nodes);
}

export function getHomeGridRowCount(layoutPrefs = {}) {
  return Number(layoutPrefs?.posterCardWidthDp ?? 126) <= 104 ? HOME_GRID_COMPACT_ROW_COUNT : HOME_GRID_DEFAULT_ROW_COUNT;
}
