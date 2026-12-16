import { HomeScreen } from "../screens/home/homeScreen.js";
import { Platform } from "../../platform/index.js";
import { TizenCapabilities } from "../../platform/tizen/tizenCapabilities.js";
import { markBootTiming } from "../../core/diagnostics/bootTiming.js";
import { RouteStateStore } from "./routeStateStore.js";
import { Router } from "./routerState.js";
import { LocalStore } from "../../core/storage/localStore.js";

import { createRouterMethods01 } from "./routerMethods-01-get-route-state-key.js";
import { createRouterMethods02 } from "./routerMethods-02-complete-route-return-back-guard.js";
import { createRouterMethods03 } from "./routerMethods-03-back.js";
import { openPendingLaunchDeepLink } from "../../core/deeplink/launchDeepLink.js";

export {
  Router,
  HomeScreen,
  Platform,
  TizenCapabilities,
  RouteStateStore,
  LocalStore,
  ROUTER_PERF_DEBUG,
  routerPerfNow,
  logRouterPerf,
  markBootTiming,
  NON_BACKSTACK_ROUTES,
  openPendingLaunchDeepLink,
  WEBOS_RESUME_ROUTE_KEY,
  WEBOS_RESUME_ROUTE_TTL_MS,
  TIZEN_ROUTE_RETURN_BACK_GUARD_MS,
  WEBOS_NON_RESTORABLE_ROUTES,
  getStackEntryRoute,
  getStackEntryParams,
  resolvePendingHistoryReturnParams
};
const ROUTER_PERF_DEBUG = Boolean(
  globalThis.__NUVIO_DEBUG_ROUTER_PERF__ || globalThis.__NUVIO_DEBUG_HOME_PERF__
);

function routerPerfNow() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function logRouterPerf(stage, data = {}) {
  if (!ROUTER_PERF_DEBUG) {
    return;
  }
  try {
    console.info(`[router-perf] ${stage}`, data);
  } catch (_) {}
}

const NON_BACKSTACK_ROUTES = new Set([
  "profileSelection",
  "authQrSignIn",
  "authSignIn",
  "serverConnection",
  "syncCode",
  "experienceModeSelection",
  "essentialAddonSetup"
]);
const WEBOS_RESUME_ROUTE_KEY = "webos_last_resume_route";
const WEBOS_RESUME_ROUTE_TTL_MS = 20 * 60 * 1000;
const TIZEN_ROUTE_RETURN_BACK_GUARD_MS = 700;
const WEBOS_NON_RESTORABLE_ROUTES = new Set([
  ...NON_BACKSTACK_ROUTES,
  "debugConsole",
  "plugin",
  "plugins",
  "catalogOrder",
  "addonOrder",
  "collections",
  "collectionEditor",
  "detail",
  "player",
  "stream",
  "watchParty"
]);

function getStackEntryRoute(entry) {
  return typeof entry === "string" ? entry : String(entry?.route || "");
}

function getStackEntryParams(entry) {
  return typeof entry === "string" ? {} : entry?.params || {};
}

function resolvePendingHistoryReturnParams(pending, state, stackEntry) {
  const stackParams = getStackEntryParams(stackEntry);
  const historyParams = state?.params && typeof state.params === "object" ? state.params : {};
  const pendingParams = pending?.params && typeof pending.params === "object" ? pending.params : {};

  // The pending params come from the live source route (for example the
  // player's current resume position). Browser history can still contain the
  // older params captured when that route was originally opened, so preserve
  // its untouched fields but let the explicit return params win.
  return {
    ...(stackParams && typeof stackParams === "object" ? stackParams : {}),
    ...historyParams,
    ...pendingParams
  };
}

// Large route screens are split into on-demand chunks by the ESM build. The
// IIFE bundles inline these imports, so legacy and Chromium 56-62 engines keep
// the original single-bundle behavior while module-capable engines load only
// the screens they visit.
function createLazyRoute(routeName, loadModule, exportName) {
  return {
    __nuvioLazyRoute: true,
    routeName,
    load() {
      return Promise.resolve()
        .then(loadModule)
        .then((module) => {
          if (module && module[exportName]) {
            return module[exportName];
          }
          return module && module.default ? module.default : null;
        });
    }
  };
}

Object.assign(Router, {
  current: null,
  currentParams: {},
  stack: [],
  historyInitialized: false,
  webOsHomeBackGuardInitialized: false,
  popstateBound: false,
  suppressPopstateUntil: 0,
  skipConsumeNextPopstate: false,
  ignoreNextPopstate: false,
  routeReturnBackGuardActive: false,
  routeReturnBackGuardUntil: 0,
  routeReturnBackGuardNavigationId: 0,
  pendingHistoryReturn: null,
  pendingPostPlayNavigation: null,
  routes: {
    home: HomeScreen,
    player: createLazyRoute(
      "player",
      () => import("../screens/player/playerScreen.js"),
      "PlayerScreen"
    ),
    account: createLazyRoute(
      "account",
      () => import("../screens/account/accountScreen.js"),
      "AccountScreen"
    ),
    authQrSignIn: createLazyRoute(
      "authQrSignIn",
      () => import("../screens/account/authQrSignInScreen.js"),
      "AuthQrSignInScreen"
    ),
    authSignIn: createLazyRoute(
      "authSignIn",
      () => import("../screens/account/authSignInScreen.js"),
      "AuthSignInScreen"
    ),
    serverConnection: createLazyRoute(
      "serverConnection",
      () => import("../screens/account/serverConnectionScreen.js"),
      "ServerConnectionScreen"
    ),
    syncCode: createLazyRoute(
      "syncCode",
      () => import("../screens/account/syncCodeScreen.js"),
      "SyncCodeScreen"
    ),
    profileSelection: createLazyRoute(
      "profileSelection",
      () => import("../../core/profile/profileSelectionScreen.js"),
      "ProfileSelectionScreen"
    ),
    experienceModeSelection: createLazyRoute(
      "experienceModeSelection",
      () => import("../screens/onboarding/experienceModeSelectionScreen.js"),
      "ExperienceModeSelectionScreen"
    ),
    essentialAddonSetup: createLazyRoute(
      "essentialAddonSetup",
      () => import("../screens/onboarding/essentialAddonSetupScreen.js"),
      "EssentialAddonSetupScreen"
    ),
    detail: createLazyRoute(
      "detail",
      () => import("../screens/detail/metaDetailsScreen.js"),
      "MetaDetailsScreen"
    ),
    library: createLazyRoute(
      "library",
      () => import("../screens/library/libraryScreen.js"),
      "LibraryScreen"
    ),
    calendar: createLazyRoute(
      "calendar",
      () => import("../screens/calendar/calendarScreen.js"),
      "CalendarScreen"
    ),
    search: createLazyRoute(
      "search",
      () => import("../screens/search/searchScreen.js"),
      "SearchScreen"
    ),
    discover: createLazyRoute(
      "discover",
      () => import("../screens/search/discoverScreen.js"),
      "DiscoverScreen"
    ),
    settings: createLazyRoute(
      "settings",
      () => import("../screens/settings/settingsScreen.js"),
      "SettingsScreen"
    ),
    debugConsole: createLazyRoute(
      "debugConsole",
      () => import("../screens/debug/consoleDebugScreen.js"),
      "ConsoleDebugScreen"
    ),
    trakt: createLazyRoute("trakt", () => import("../screens/trakt/traktScreen.js"), "TraktScreen"),
    supportersContributors: createLazyRoute(
      "supportersContributors",
      () => import("../screens/supporters/supportersContributorsScreen.js"),
      "SupportersContributorsScreen"
    ),
    licensesAttributions: createLazyRoute(
      "licensesAttributions",
      () => import("../screens/settings/licensesAttributionsScreen.js"),
      "LicensesAttributionsScreen"
    ),
    plugin: createLazyRoute(
      "plugin",
      () => import("../screens/plugin/pluginScreen.js"),
      "PluginScreen"
    ),
    plugins: createLazyRoute(
      "plugins",
      () => import("../screens/plugin/pluginsScreen.js"),
      "PluginsScreen"
    ),
    catalogOrder: createLazyRoute(
      "catalogOrder",
      () => import("../screens/plugin/catalogOrderScreen.js"),
      "CatalogOrderScreen"
    ),
    addonOrder: createLazyRoute(
      "addonOrder",
      () => import("../screens/plugin/addonOrderScreen.js"),
      "AddonOrderScreen"
    ),
    stream: createLazyRoute(
      "stream",
      () => import("../screens/stream/streamScreen.js"),
      "StreamScreen"
    ),
    castDetail: createLazyRoute(
      "castDetail",
      () => import("../screens/cast/castDetailScreen.js"),
      "CastDetailScreen"
    ),
    catalogSeeAll: createLazyRoute(
      "catalogSeeAll",
      () => import("../screens/catalog/catalogSeeAllScreen.js"),
      "CatalogSeeAllScreen"
    ),
    tmdbEntityBrowse: createLazyRoute(
      "tmdbEntityBrowse",
      () => import("../screens/tmdb/tmdbEntityBrowseScreen.js"),
      "TmdbEntityBrowseScreen"
    ),
    folderDetail: createLazyRoute(
      "folderDetail",
      () => import("../screens/collection/folderDetailScreen.js"),
      "FolderDetailScreen"
    ),
    collections: createLazyRoute(
      "collections",
      () => import("../screens/collection/collectionsScreen.js"),
      "CollectionsScreen"
    ),
    collectionEditor: createLazyRoute(
      "collectionEditor",
      () => import("../screens/collection/collectionEditorScreen.js"),
      "CollectionEditorScreen"
    ),
    watchParty: createLazyRoute(
      "watchParty",
      () => import("../screens/party/partyScreen.js"),
      "PartyScreen"
    )
  },
  ...createRouterMethods01(),
  ...createRouterMethods02(),
  ...createRouterMethods03()
});
