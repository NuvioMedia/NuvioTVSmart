import { createProfileScopedStore } from "./profileScopedStore.js";
import { LocalStore } from "../../core/storage/localStore.js";
import {
  normalizeDetailImdbRatingsVisibility,
  normalizeHomeImdbRatingsVisibility
} from "../../core/util/imdbRatingVisibility.js";

const KEY = "layoutPreferences";

const DEFAULTS = {
  customPosterUrlPattern: "",
  customPosterEnabledScreens: [
    "home",
    "continue_watching",
    "collections",
    "library",
    "search",
    "details",
    "tv_recommendations"
  ],
  hasChosenLayout: false,
  homeLayout: "modern",
  continueWatchingCardStyle: "card",
  heroSectionEnabled: true,
  heroDescriptionAutoScrollEnabled: false,
  discoverLocation: "in_search",
  hideCalendar: false,
  calendarViewMode: "month",
  heroCatalogKeys: [],
  posterLabelsEnabled: true,
  // Modern has its own toggle, off by default like Android, so existing Modern setups stay as they are.
  modernPosterLabelsEnabled: false,
  catalogAddonNameEnabled: true,
  catalogTypeSuffixEnabled: true,
  modernLandscapePostersEnabled: false,
  alwaysShowLandscapeClearlogo: false,
  modernHeroFullScreenBackdropEnabled: false,
  homeBackgroundMode: "NORMAL",
  detailBackgroundMode: "NORMAL",
  classicFocusGradientEnabled: false,
  focusedPosterBackdropExpandEnabled: true,
  focusedPosterBackdropExpandDelaySeconds: 3,
  focusedPosterBackdropTrailerEnabled: false,
  focusedPosterBackdropTrailerMuted: true,
  focusedPosterTrailerContinueInDetails: false,
  focusedPosterBackdropTrailerPlaybackTarget: "hero_media",
  posterCardWidthDp: 126,
  posterCardCornerRadiusDp: 12,
  fastHorizontalNavigationEnabled: false,
  cardDepthEnabled: false,
  cardDepthEdgeStrength: 28,
  cardDepthSheenStrength: 10,
  cardDepthEdgeCoverage: 0,
  cardDepthPostersEnabled: true,
  cardDepthContinueWatchingEnabled: true,
  cardDepthEpisodeCardsEnabled: true,
  cardDepthCastEnabled: true,
  cardDepthTrailersEnabled: true,
  detailPageTrailerButtonEnabled: true,
  trailerPlayInBackground: false,
  trailerPauseOnScroll: true,
  episodeOptionsOverlayStyle: "BLUR",
  lastNonOffDiscoverLocation: "in_search",
  preferExternalMetaAddonDetail: true,
  blurUnwatchedEpisodes: false,
  detailSeasonPostersEnabled: false,
  randomEpisodeEnabled: false,
  collapseSidebar: false,
  modernSidebar: false,
  modernSidebarBlur: false,
  hideUnreleasedContent: false,
  showFullReleaseDate: true,
  useEpisodeThumbnailsInCw: true,
  blurContinueWatchingNextUp: false,
  continueWatchingEnabled: true,
  showUnairedNextUp: true,
  showPremieresInCw: true,
  showLibraryBadge: true,
  nextUpFromFurthestEpisode: true,
  continueWatchingSortMode: "default",
  continueWatchingClickAction: "STREAM",
  homeImdbRatingsVisibility: "SHOW_ALL",
  detailImdbRatingsVisibility: "SHOW_ALL"
};

function normalizeContinueWatchingSortMode(value) {
  const normalized = String(value || "default")
    .trim()
    .toLowerCase();
  if (
    normalized === "split_upcoming" ||
    normalized === "split-upcoming" ||
    normalized === "splitupcoming"
  ) {
    return "split_upcoming";
  }
  return normalized === "streaming_style" ||
    normalized === "streaming-style" ||
    normalized === "streamingstyle"
    ? "streaming_style"
    : "default";
}

const CONTINUE_WATCHING_CLICK_ACTIONS = ["STREAM", "DETAILS", "DETAILS_FOR_UPCOMING"];

// Android ContinueWatchingClickAction: unknown values fall back to STREAM.
export function normalizeContinueWatchingClickAction(value) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  return CONTINUE_WATCHING_CLICK_ACTIONS.includes(normalized) ? normalized : "STREAM";
}

export const BACKGROUND_MODES = ["NORMAL", "CINEMATIC", "DOMINANT_COLOR"];

// Android BackgroundMode: unknown values fall back to NORMAL.
function normalizeBackgroundMode(value) {
  return BACKGROUND_MODES.includes(value) ? value : "NORMAL";
}

function normalizeLayoutPreferences(value = {}) {
  const merged = {
    ...DEFAULTS,
    ...(value || {})
  };
  const modernSidebar = Boolean(merged.modernSidebar);
  const discoverLocation = String(
    value?.discoverLocation ?? (value?.searchDiscoverEnabled === false ? "off" : "in_search")
  ).toLowerCase();
  const continueWatchingCardStyle = String(
    merged.continueWatchingCardStyle || "card"
  ).toLowerCase();

  return {
    ...merged,
    hasChosenLayout:
      typeof value?.hasChosenLayout === "boolean"
        ? value.hasChosenLayout
        : Object.keys(value || {}).length > 0,
    continueWatchingCardStyle: ["card", "wide", "poster"].includes(continueWatchingCardStyle)
      ? continueWatchingCardStyle
      : "card",
    discoverLocation: ["in_search", "in_sidebar", "off"].includes(discoverLocation)
      ? discoverLocation
      : "in_search",
    searchDiscoverEnabled: discoverLocation !== "off",
    heroCatalogKeys: [
      ...new Set(
        (Array.isArray(merged.heroCatalogKeys) ? merged.heroCatalogKeys : [])
          .map(String)
          .filter(Boolean)
      )
    ],
    modernLandscapePostersEnabled: Boolean(merged.modernLandscapePostersEnabled),
    heroDescriptionAutoScrollEnabled: Boolean(merged.heroDescriptionAutoScrollEnabled),
    continueWatchingClickAction: normalizeContinueWatchingClickAction(
      merged.continueWatchingClickAction
    ),
    hideCalendar: Boolean(merged.hideCalendar),
    calendarViewMode:
      String(merged.calendarViewMode || "month").toLowerCase() === "agenda" ? "agenda" : "month",
    alwaysShowLandscapeClearlogo: Boolean(merged.alwaysShowLandscapeClearlogo),
    modernHeroFullScreenBackdropEnabled: Boolean(merged.modernHeroFullScreenBackdropEnabled),
    homeBackgroundMode: normalizeBackgroundMode(merged.homeBackgroundMode),
    detailBackgroundMode: normalizeBackgroundMode(merged.detailBackgroundMode),
    focusedPosterBackdropExpandEnabled: Boolean(merged.focusedPosterBackdropExpandEnabled),
    focusedPosterBackdropExpandDelaySeconds: Math.max(
      0,
      Number(merged.focusedPosterBackdropExpandDelaySeconds ?? 3) || 0
    ),
    focusedPosterBackdropTrailerEnabled: Boolean(merged.focusedPosterBackdropTrailerEnabled),
    focusedPosterBackdropTrailerMuted: merged.focusedPosterBackdropTrailerMuted !== false,
    focusedPosterTrailerContinueInDetails: merged.focusedPosterTrailerContinueInDetails === true,
    focusedPosterBackdropTrailerPlaybackTarget: ["expanded_card", "hero_media_no_expand"].includes(
      String(merged.focusedPosterBackdropTrailerPlaybackTarget || "hero_media").toLowerCase()
    )
      ? String(merged.focusedPosterBackdropTrailerPlaybackTarget).toLowerCase()
      : "hero_media",
    posterCardWidthDp: Math.max(72, Number(merged.posterCardWidthDp ?? 126) || 126),
    posterCardCornerRadiusDp: Number.isFinite(Number(merged.posterCardCornerRadiusDp ?? 12))
      ? Math.max(0, Number(merged.posterCardCornerRadiusDp ?? 12))
      : 12,
    fastHorizontalNavigationEnabled: Boolean(
      value?.fastHorizontalNavigationEnabled ??
      LocalStore.get("fastHorizontalNavigationEnabled", false)
    ),
    cardDepthEnabled: Boolean(merged.cardDepthEnabled),
    cardDepthEdgeStrength: Math.min(
      100,
      Math.max(0, Number(merged.cardDepthEdgeStrength ?? 28) || 0)
    ),
    cardDepthSheenStrength: Math.min(
      100,
      Math.max(0, Number(merged.cardDepthSheenStrength ?? 10) || 0)
    ),
    cardDepthEdgeCoverage: Math.min(
      100,
      Math.max(0, Number(merged.cardDepthEdgeCoverage ?? 0) || 0)
    ),
    cardDepthPostersEnabled: merged.cardDepthPostersEnabled !== false,
    cardDepthContinueWatchingEnabled: merged.cardDepthContinueWatchingEnabled !== false,
    cardDepthEpisodeCardsEnabled: merged.cardDepthEpisodeCardsEnabled !== false,
    cardDepthCastEnabled: merged.cardDepthCastEnabled !== false,
    cardDepthTrailersEnabled: merged.cardDepthTrailersEnabled !== false,
    preferExternalMetaAddonDetail: merged.preferExternalMetaAddonDetail !== false,
    showFullReleaseDate: merged.showFullReleaseDate !== false,
    detailPageTrailerButtonEnabled: Boolean(merged.detailPageTrailerButtonEnabled),
    trailerPlayInBackground: merged.trailerPlayInBackground === true,
    trailerPauseOnScroll: merged.trailerPauseOnScroll !== false,
    episodeOptionsOverlayStyle: ["BLUR", "ARTWORK", "NONE"].includes(
      String(merged.episodeOptionsOverlayStyle || "").toUpperCase()
    )
      ? String(merged.episodeOptionsOverlayStyle).toUpperCase()
      : "BLUR",
    // Android last_non_off_discover_location: where Discover returns when switched back on.
    lastNonOffDiscoverLocation:
      merged.lastNonOffDiscoverLocation === "in_sidebar" ? "in_sidebar" : "in_search",
    blurUnwatchedEpisodes: Boolean(merged.blurUnwatchedEpisodes),
    detailSeasonPostersEnabled: merged.detailSeasonPostersEnabled === true,
    randomEpisodeEnabled: Boolean(merged.randomEpisodeEnabled),
    useEpisodeThumbnailsInCw: merged.useEpisodeThumbnailsInCw !== false,
    blurContinueWatchingNextUp: Boolean(merged.blurContinueWatchingNextUp),
    continueWatchingEnabled: merged.continueWatchingEnabled !== false,
    showUnairedNextUp: merged.showUnairedNextUp !== false,
    showPremieresInCw: merged.showPremieresInCw !== false,
    showLibraryBadge: merged.showLibraryBadge !== false,
    nextUpFromFurthestEpisode: merged.nextUpFromFurthestEpisode !== false,
    continueWatchingSortMode: normalizeContinueWatchingSortMode(merged.continueWatchingSortMode),
    homeImdbRatingsVisibility: normalizeHomeImdbRatingsVisibility(merged.homeImdbRatingsVisibility),
    customPosterUrlPattern: String(merged.customPosterUrlPattern || "").trim(),
    customPosterEnabledScreens: Array.isArray(merged.customPosterEnabledScreens)
      ? [
          ...new Set(
            merged.customPosterEnabledScreens.filter((key) =>
              DEFAULTS.customPosterEnabledScreens.includes(key)
            )
          )
        ]
      : DEFAULTS.customPosterEnabledScreens,
    detailImdbRatingsVisibility: normalizeDetailImdbRatingsVisibility(
      merged.detailImdbRatingsVisibility
    ),
    // With the modern sidebar this is the "Hide Floating Pill" setting.
    collapseSidebar: Boolean(merged.collapseSidebar),
    modernSidebar,
    modernSidebarBlur: Boolean(merged.modernSidebarBlur),
    modernSidebarGlass: !merged.modernSidebarBlur
      ? "NONE"
      : merged.modernSidebarGlass === "LIGHT"
        ? "LIGHT"
        : "DARK"
  };
}

const store = createProfileScopedStore({
  key: KEY,
  normalize: normalizeLayoutPreferences
});

// get() runs on every preference read; rewriting an unchanged root attribute
// or CSS custom property invalidates card styles across Chromium.
function setRootDataset(root, key, value) {
  if (root.dataset[key] !== value) {
    root.dataset[key] = value;
  }
}

function setRootStyleProperty(root, name, value) {
  if (root.style?.getPropertyValue?.(name) !== value) {
    root.style?.setProperty?.(name, value);
  }
}

let lastCardDepthRoot = null;
let lastCardDepthSignature = "";

function applyCardDepthPresentation(settings) {
  const root = globalThis?.document?.documentElement;
  if (!root) return;
  const cardDepthValue = settings.cardDepthEnabled ? "true" : "false";
  const signature = [
    cardDepthValue,
    settings.cardDepthPostersEnabled !== false ? "1" : "0",
    settings.cardDepthContinueWatchingEnabled !== false ? "1" : "0",
    settings.cardDepthEpisodeCardsEnabled !== false ? "1" : "0",
    settings.cardDepthCastEnabled !== false ? "1" : "0",
    settings.cardDepthTrailersEnabled !== false ? "1" : "0",
    settings.cardDepthEdgeStrength,
    settings.cardDepthEdgeCoverage,
    settings.cardDepthSheenStrength
  ].join("|");
  if (
    lastCardDepthRoot === root &&
    lastCardDepthSignature === signature &&
    root.dataset?.cardDepth === cardDepthValue
  ) {
    return;
  }
  setRootDataset(root, "cardDepth", cardDepthValue);
  setRootDataset(
    root,
    "cardDepthPosters",
    settings.cardDepthPostersEnabled !== false ? "true" : "false"
  );
  setRootDataset(
    root,
    "cardDepthContinueWatching",
    settings.cardDepthContinueWatchingEnabled !== false ? "true" : "false"
  );
  setRootDataset(
    root,
    "cardDepthEpisodes",
    settings.cardDepthEpisodeCardsEnabled !== false ? "true" : "false"
  );
  setRootDataset(root, "cardDepthCast", settings.cardDepthCastEnabled !== false ? "true" : "false");
  setRootDataset(
    root,
    "cardDepthTrailers",
    settings.cardDepthTrailersEnabled !== false ? "true" : "false"
  );
  const edgeStrength = settings.cardDepthEdgeStrength / 100;
  const edgeCoverage = settings.cardDepthEdgeCoverage / 100;
  setRootStyleProperty(root, "--card-depth-edge", String(edgeStrength));
  setRootStyleProperty(
    root,
    "--card-depth-edge-side",
    String(edgeStrength * (0.33 + 0.67 * edgeCoverage))
  );
  setRootStyleProperty(root, "--card-depth-edge-bottom", String(edgeStrength * edgeCoverage));
  setRootStyleProperty(root, "--card-depth-sheen", String(settings.cardDepthSheenStrength / 100));
  setRootStyleProperty(root, "--card-depth-coverage", String(settings.cardDepthEdgeCoverage / 100));
  setRootStyleProperty(
    root,
    "--card-depth-coverage-size",
    `${12 + Math.round((18 * settings.cardDepthEdgeCoverage) / 100)}px`
  );
  lastCardDepthRoot = root;
  lastCardDepthSignature = signature;
}

// Android: Modern reads its own poster labels toggle, the other layouts the Classic one.
export function posterLabelsEnabledForLayout(prefs = {}, layoutMode = "") {
  return layoutMode === "modern"
    ? prefs?.modernPosterLabelsEnabled === true
    : prefs?.posterLabelsEnabled !== false;
}

export const LayoutPreferences = {
  getForProfile(profileId) {
    return store.getForProfile(profileId);
  },

  get() {
    const settings = store.get();
    applyCardDepthPresentation(settings);
    return settings;
  },

  replaceForProfile(profileId, nextValue, options = {}) {
    return store.replaceForProfile(profileId, nextValue, options);
  },

  setForProfile(profileId, partial, options = {}) {
    return store.setForProfile(profileId, partial, options);
  },

  set(partial, options = {}) {
    const result = store.set(partial, options);
    applyCardDepthPresentation(store.get());
    return result;
  }
};
