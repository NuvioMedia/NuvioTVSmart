import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import { unchangedHomeRowMarkup } from "./homeDomUpdate.js";
import { I18n } from "../../../i18n/index.js";
import { isMediaServerResumeRow } from "./homeUtils.js";
import { buildHeroLogoErrorHandler } from "./homeImageHelpers.js";
import { ARTWORK_EDGE_MARKUP } from "../../components/artworkBackground.js";

export const MODERN_HOME_CONSTANTS = {
  heroFocusDelayMs: 450,
  heroRapidNavThresholdMs: 130,
  heroRapidSettleMs: 400,
  keyRepeatThrottleMs: 80,
  verticalKeyRepeatThrottleMs: 112,
  trackPaginationIdleMs: 160,
  trackPaginationPrefetchDelayMs: 40,
  // Constrained rows mount 8 cards, so the load-ahead rule is already true
  // when focus lands on a row. Wait for focus to rest there before fetching
  // and appending the next page, or every row crossed on the way pays for it.
  trackPaginationPrefetchDwellConstrainedMs: 400,
  trackPaginationLoadAheadItems: 4,
  cameraFollowDelayMs: 140,
  cameraFollowDurationXMs: 440,
  cameraFollowDurationYMs: 440,
  cameraSafetyDurationMs: 180,
  verticalScrollSettlePollMs: 60,
  smartTvLazyHydrationDebounceMs: 240,
  springScrollStiffness: 180,
  springScrollDampingRatio: 0.95,
  // Constrained TVs keep the focus and camera tween short enough to stay
  // inside the frame budget that used to make them snap (#2089, #2271).
  constrainedScrollDurationMs: 90,
  rowFocusInset: 40,
  trackEdgePadding: 104,
  verticalFastScrollVelocityPxPerSec: 6400,
  verticalFastScrollEndTimeoutMs: 160,
  verticalFastScrollMaxFrameMs: 48
};

// One card gives a row its real height only when every card has the same shape.
const COMPACT_ROW_CARDS = 1;

function cardShape(item) {
  return String(item?.tileShape || item?.posterShape || "poster").toLowerCase();
}

export function renderModernHeroBadges(badges = [], escapeHtml) {
  const visibleBadges = badges.filter(Boolean);
  if (visibleBadges.length === 2) {
    return `<span class="home-modern-hero-badge home-modern-hero-badge-combined"><span>${escapeHtml(visibleBadges[0])}</span><span class="home-modern-hero-badge-divider" aria-hidden="true"></span><span>${escapeHtml(visibleBadges[1])}</span></span>`;
  }
  return visibleBadges
    .map((badge) => `<span class="home-modern-hero-badge">${escapeHtml(badge)}</span>`)
    .join("");
}

export function renderModernCatalogRow(rowData, rowIndex, context) {
  const {
    rowItemLimit,
    showPosterLabels,
    showCatalogTypeSuffix,
    preferLandscapePosters,
    focusedRowKey,
    focusedItemIndex,
    expandFocusedPoster,
    createPosterCardMarkup,
    formatCatalogRowTitle,
    shouldDeferRowImages,
    watchedTitleIds,
    rowMarkupCache,
    compactRowKeys,
    posterSettings,
    posterSettingsKey,
    escapeHtml
  } = context;
  const isCollectionRow = rowData?.rowKind === "collection";
  const items = Array.isArray(rowData?.result?.data?.items) ? rowData.result.data.items : [];
  const rowItems = items.length ? items : rowData.loadingItems || [];
  const rowKey = String(rowData?.homeCatalogKey || buildModernRowKey(rowData));
  const maxItems = Math.max(1, Number(rowData.visibleItemCount || 0), Number(rowItemLimit || 15));
  const focusedItemLimit =
    focusedRowKey === rowKey && Number.isFinite(focusedItemIndex)
      ? Math.max(0, Number(focusedItemIndex)) + 1
      : 0;
  const fullItems = isCollectionRow
    ? rowItems
    : rowItems.slice(0, Math.max(maxItems, focusedItemLimit));
  const visibleItems =
    compactRowKeys?.has(rowKey) &&
    fullItems.every((item) => cardShape(item) === cardShape(fullItems[0]))
      ? fullItems.slice(0, COMPACT_ROW_CARDS)
      : fullItems;
  const rowTitle = isCollectionRow
    ? String(rowData.collectionTitle || rowData.collection?.title || "Collection")
    : formatCatalogRowTitle(
        rowData.catalogName,
        rowData.type,
        showCatalogTypeSuffix && !isMediaServerResumeRow(rowData)
      );
  const deferRowImages =
    typeof shouldDeferRowImages === "function"
      ? shouldDeferRowImages(rowIndex, rowKey, focusedRowKey)
      : false;
  const escapedRowKey = escapeHtml(rowKey);
  // Everything a row's markup is built from; the items themselves are
  // covered by the identity of their array, which a refresh replaces.
  const cacheKey = [
    rowKey,
    rowIndex,
    visibleItems.length,
    rowTitle,
    rowData.type,
    rowData.addonBaseUrl,
    rowData.addonId,
    rowData.addonName,
    Boolean(rowData.suppressPosterText),
    showPosterLabels,
    preferLandscapePosters,
    deferRowImages,
    expandFocusedPoster && focusedRowKey === rowKey ? focusedItemIndex : -1,
    posterSettingsKey
  ].join("\u0000");
  const cached = rowMarkupCache && !isCollectionRow ? rowMarkupCache.get(rowItems) : null;
  if (cached && cached.key === cacheKey && cached.watchedTitleIds === watchedTitleIds) {
    return { rowKey, escapedRowKey, markup: cached.markup };
  }
  const cardsMarkup = visibleItems
    .map((item, itemIndex) =>
      createPosterCardMarkup(
        item,
        rowIndex,
        itemIndex,
        rowData.type,
        rowData,
        showPosterLabels,
        "modern",
        expandFocusedPoster && focusedRowKey === rowKey && focusedItemIndex === itemIndex,
        preferLandscapePosters,
        deferRowImages,
        watchedTitleIds,
        posterSettings
      )
    )
    .join("");
  const markup = `
      <section class="home-row home-modern-row home-row-enter" data-row-key="${escapeHtml(rowKey)}" data-row-index="${rowIndex}">
        <div class="home-row-head">
          <h2 class="home-row-title">${escapeHtml(rowTitle)}</h2>
        </div>
        <div class="home-track" data-track-row-key="${escapeHtml(rowKey)}">
          ${cardsMarkup}
        </div>
      </section>
    `;
  if (rowMarkupCache && !isCollectionRow) {
    rowMarkupCache.set(rowItems, { key: cacheKey, watchedTitleIds, markup });
  }
  return { rowKey, escapedRowKey, markup };
}

export function renderModernHomeLayout({
  rows = [],
  heroItem = null,
  heroCandidates = [],
  continueWatchingItems = [],
  upcomingItems = [],
  continueWatchingLoading = false,
  continueWatchingLoadingCount = 0,
  continueWatchingRenderLimit = 30,
  useEpisodeThumbnailsInCw = true,
  blurContinueWatchingNextUp = false,
  continueWatchingCardStyle = "card",
  rowItemLimit = 15,
  showHeroSection = false,
  showPosterLabels = true,
  showCatalogTypeSuffix = true,
  preferLandscapePosters = false,
  focusedRowKey = "",
  focusedItemIndex = -1,
  expandFocusedPoster = false,
  artworkBackground = false,
  buildModernHeroPresentation,
  renderHeroBackdropImage,
  renderContinueWatchingSection,
  createPosterCardMarkup,
  createSeeAllCardMarkup: _createSeeAllCardMarkup,
  formatCatalogRowTitle,
  shouldDeferRowImages,
  watchedTitleIds = null,
  // Home only. A catalog landing re-renders Home once per row: without these
  // every pass rebuilt and re-parsed every row already on screen (4 s of a
  // 2025 webOS set's startup). rowMarkupCache: WeakMap of a row's items to its
  // last markup; mountedRowMarkups: row key to the markup now in the DOM.
  rowMarkupCache = null,
  mountedRowMarkups = null,
  // Rows that only mount their first card for now (homeRowCompletion.js).
  compactRowKeys = null,
  escapeHtml,
  escapeAttribute
} = {}) {
  const catalogSeeAllMap = new Map();
  const sectionsMarkup = [];
  const domSectionsMarkup = [];
  const rowMarkups = new Map();
  const posterSettings = LayoutPreferences.get();
  // Cached rows hold translated labels (the watched badge), so the locale is part of the key.
  const posterSettingsKey = rowMarkupCache
    ? JSON.stringify([posterSettings, I18n.getLocale()])
    : "";

  const rowContext = {
    rowItemLimit,
    showPosterLabels,
    showCatalogTypeSuffix,
    preferLandscapePosters,
    focusedRowKey,
    focusedItemIndex,
    expandFocusedPoster,
    createPosterCardMarkup,
    formatCatalogRowTitle,
    shouldDeferRowImages,
    watchedTitleIds,
    rowMarkupCache,
    compactRowKeys,
    posterSettings,
    posterSettingsKey,
    escapeHtml
  };

  rows.forEach((rowData, rowIndex) => {
    const isCollectionRow = rowData?.rowKind === "collection";
    const items = Array.isArray(rowData?.result?.data?.items) ? rowData.result.data.items : [];
    const isLoading = rowData?.result?.status === "loading";
    if (!(items.length || rowData.loadingItems?.length)) {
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

    const { escapedRowKey, markup } = renderModernCatalogRow(rowData, rowIndex, rowContext);
    sectionsMarkup.push(markup);
    domSectionsMarkup.push(
      mountedRowMarkups?.get(escapedRowKey) === markup
        ? unchangedHomeRowMarkup(escapedRowKey)
        : markup
    );
    rowMarkups.set(escapedRowKey, markup);
  });

  const stageMarkup = (catalogSections) => `
      <section class="home-modern-stage">
        ${
          showHeroSection
            ? renderModernHeroMarkup({
                heroItem,
                heroCandidates,
                artworkBackground,
                buildModernHeroPresentation,
                renderHeroBackdropImage,
                escapeHtml,
                escapeAttribute
              })
            : continueWatchingLoading
              ? renderModernHeroSkeletonMarkup()
              : ""
        }
        <div class="home-modern-rows-viewport">
          <div class="home-modern-rows-scroll">
            ${renderContinueWatchingSection(continueWatchingItems, {
              rowKey: "continue_watching",
              loading: continueWatchingLoading,
              loadingCount: continueWatchingLoadingCount,
              itemLimit: continueWatchingRenderLimit,
              useEpisodeThumbnails: useEpisodeThumbnailsInCw,
              blurNextUp: blurContinueWatchingNextUp,
              cardStyle: continueWatchingCardStyle,
              posterSettings
            })}
            ${renderContinueWatchingSection(upcomingItems, {
              rowKey: "upcoming_section",
              titleKey: "upcoming_section_title",
              title: "Upcoming",
              startIndex: continueWatchingItems.length,
              itemLimit: upcomingItems.length,
              useEpisodeThumbnails: useEpisodeThumbnailsInCw,
              blurNextUp: blurContinueWatchingNextUp,
              cardStyle: continueWatchingCardStyle,
              posterSettings
            })}
            <div class="home-modern-catalogs">
              ${catalogSections}
            </div>
          </div>
        </div>
      </section>
    `;
  const [beforeCatalogs, afterCatalogs] = stageMarkup("\u0000").split("\u0000");
  return {
    catalogSeeAllMap,
    rowMarkups,
    rowContext,
    markup: beforeCatalogs + sectionsMarkup.join("") + afterCatalogs,
    // Same page with the rows already mounted left out, for the in-place update.
    domMarkup: beforeCatalogs + domSectionsMarkup.join("") + afterCatalogs
  };
}

export function buildModernRowKey(rowData = {}) {
  return `${rowData.addonId || ""}_${rowData.type || ""}_${rowData.catalogId || ""}`;
}

function buildHeroIndicators(items = [], activeItem = null) {
  if (!Array.isArray(items) || items.length <= 1) {
    return "";
  }
  const activeId = String(activeItem?.id || "");
  const activeIndex = items.findIndex((item) => String(item?.id || "") === activeId);
  return items
    .map(
      (_, index) => `
    <span class="home-hero-indicator${index === activeIndex ? " is-active" : ""}"></span>
  `
    )
    .join("");
}

function renderModernHeroMarkup({
  heroItem,
  heroCandidates,
  artworkBackground,
  buildModernHeroPresentation,
  renderHeroBackdropImage,
  escapeHtml,
  escapeAttribute
}) {
  const display = buildModernHeroPresentation(heroItem);
  if (!display) {
    return "";
  }
  const primaryLeft = escapeHtml(display.leadingMeta.filter(Boolean).join(" • "));
  const primaryRightParts = display.trailingMeta.map(
    (token) => `<span>${escapeHtml(token)}</span>`
  );
  // Android draws no divider before the IMDb rating in this row.
  const primaryImdb = display.showImdbPrimary
    ? `
      <span class="home-hero-imdb">
        <img src="assets/icons/imdb_logo_2016.svg" alt="IMDb" />
        <span>${escapeHtml(display.imdbText)}</span>
      </span>
    `
    : "";
  const hasPrimaryRight = primaryRightParts.length > 0 || Boolean(primaryImdb);
  const secondaryParts = [];
  if (display.secondaryHighlightText) {
    secondaryParts.push(
      `<span class="home-modern-hero-highlight">${escapeHtml(display.secondaryHighlightText)}</span>`
    );
  }
  if (display.badges.length) {
    secondaryParts.push(renderModernHeroBadges(display.badges, escapeHtml));
  }
  if (display.showImdbSecondary) {
    secondaryParts.push(`
      <span class="home-hero-imdb">
        <img src="assets/icons/imdb_logo_2016.svg" alt="IMDb" />
        <span>${escapeHtml(display.imdbText)}</span>
      </span>
    `);
  }
  if (display.languageText) {
    secondaryParts.push(
      `<span class="home-modern-hero-secondary-detail">${escapeHtml(display.languageText)}</span>`
    );
  }
  if (display.mdbListMarkup) secondaryParts.push(display.mdbListMarkup);
  const hasTitleText = Boolean(String(display.title || "").trim());
  return `
    <section class="home-hero home-hero-modern">
      <article class="home-hero-card home-modern-hero-card${heroItem?.heroMetaEnriching ? " is-hero-meta-enriching" : ""}"
               data-item-id="${escapeAttribute(heroItem?.id || "")}"
               data-item-type="${escapeAttribute(heroItem?.type || "movie")}"
               data-item-title="${escapeAttribute(heroItem?.name || "Untitled")}">
        <div class="home-modern-hero-media">
          <div class="home-hero-backdrop-wrap">
          ${
            typeof renderHeroBackdropImage === "function"
              ? renderHeroBackdropImage(display)
              : display.backdrop
                ? `<img class="home-hero-backdrop" src="${escapeAttribute(display.backdrop)}" alt="" decoding="async" fetchpriority="high" />`
                : '<div class="home-hero-backdrop placeholder"></div>'
          }
          </div>
          <div class="home-hero-trailer-layer"></div>
          ${artworkBackground ? ARTWORK_EDGE_MARKUP : ""}
        </div>
        <div class="home-hero-copy home-modern-hero-copy">
          <div class="home-hero-brand">
            ${display.logo ? `<img class="home-hero-logo" src="${escapeAttribute(display.logo)}" alt="${escapeAttribute(display.title)}" decoding="async" fetchpriority="high" onerror="${buildHeroLogoErrorHandler()}" />` : ""}
            <h1 class="home-hero-title-text${display.logo || !hasTitleText ? " is-hidden" : ""}">${escapeHtml(display.title)}</h1>
          </div>
          <div class="home-modern-hero-meta-line${display.leadingMeta.length || display.trailingMeta.length || display.showImdbPrimary ? "" : " is-empty"}">
            <div class="home-modern-hero-meta-group home-modern-hero-meta-group-leading">
              ${primaryLeft}
            </div>
            ${primaryLeft && hasPrimaryRight ? '<span class="home-hero-dot"></span>' : ""}
            <div class="home-modern-hero-meta-group home-modern-hero-meta-group-trailing">
              ${primaryRightParts.join('<span class="home-hero-dot"></span>')}${primaryImdb}
            </div>
          </div>
          <div class="home-modern-hero-secondary${display.secondaryHighlightText || display.badges.length || display.showImdbSecondary || display.languageText || display.mdbListMarkup ? "" : " is-empty"}">
            ${secondaryParts.join('<span class="home-hero-dot"></span>')}
          </div>
          <p class="home-hero-description${display.description ? "" : " is-empty"}">${escapeHtml(display.description)}</p>
        </div>
        <div class="home-hero-indicators">${buildHeroIndicators(heroCandidates, heroItem)}</div>
      </article>
    </section>
  `;
}

function renderModernHeroSkeletonMarkup() {
  return `
    <section class="home-hero home-hero-modern home-hero-modern-loading" aria-hidden="true">
      <article class="home-hero-card home-modern-hero-card home-modern-hero-card-loading">
        <div class="home-modern-hero-media home-modern-hero-media-loading">
          <div class="home-hero-backdrop-wrap">
            <div class="home-hero-backdrop placeholder home-hero-backdrop-loading"></div>
          </div>
        </div>
      </article>
    </section>
  `;
}
