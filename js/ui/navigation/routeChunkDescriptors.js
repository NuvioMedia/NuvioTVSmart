import { createChunkedRoute } from "./routeChunkLoader.js";

export function createPlayerRoute() {
  return createChunkedRoute("player", "chunks/player.js", "PlayerScreen");
}

export function createSettingsRoute() {
  return createChunkedRoute("settings", "chunks/settings.js", "SettingsScreen");
}

export function createTraktRoute() {
  return createChunkedRoute("trakt", "chunks/settings.js", "TraktScreen");
}

export function createSupportersContributorsRoute() {
  return createChunkedRoute(
    "supportersContributors",
    "chunks/settings.js",
    "SupportersContributorsScreen"
  );
}

export function createDetailRoute() {
  return createChunkedRoute("detail", "chunks/detail.js", "MetaDetailsScreen");
}

export function createStreamRoute() {
  return createChunkedRoute("stream", "chunks/stream.js", "StreamScreen");
}

export function createLibraryRoute() {
  return createChunkedRoute("library", "chunks/library.js", "LibraryScreen");
}

export function createCalendarRoute() {
  return createChunkedRoute("calendar", "chunks/calendar.js", "CalendarScreen");
}

export function createSearchRoute() {
  return createChunkedRoute("search", "chunks/search.js", "SearchScreen");
}

export function createDiscoverRoute() {
  return createChunkedRoute("discover", "chunks/discover.js", "DiscoverScreen");
}

export function createCastDetailRoute() {
  return createChunkedRoute("castDetail", "chunks/castDetail.js", "CastDetailScreen");
}

export function createCatalogSeeAllRoute() {
  return createChunkedRoute("catalogSeeAll", "chunks/catalogSeeAll.js", "CatalogSeeAllScreen");
}

export function createTmdbEntityBrowseRoute() {
  return createChunkedRoute(
    "tmdbEntityBrowse",
    "chunks/tmdbEntityBrowse.js",
    "TmdbEntityBrowseScreen"
  );
}

export function createFolderDetailRoute() {
  return createChunkedRoute("folderDetail", "chunks/folderDetail.js", "FolderDetailScreen");
}

export function createCollectionsRoute() {
  return createChunkedRoute("collections", "chunks/collections.js", "CollectionsScreen");
}

export function createCollectionEditorRoute() {
  return createChunkedRoute(
    "collectionEditor",
    "chunks/collectionEditor.js",
    "CollectionEditorScreen"
  );
}

export function createWatchPartyRoute() {
  return createChunkedRoute("watchParty", "chunks/watchParty.js", "PartyScreen");
}

export function createDebugConsoleRoute() {
  return createChunkedRoute("debugConsole", "chunks/debugConsole.js", "ConsoleDebugScreen");
}

export function createPluginRoute() {
  return createChunkedRoute("plugin", "chunks/plugin.js", "PluginScreen");
}

export function createPluginsRoute() {
  return createChunkedRoute("plugins", "chunks/plugins.js", "PluginsScreen");
}

export function createCatalogOrderRoute() {
  return createChunkedRoute("catalogOrder", "chunks/catalogOrder.js", "CatalogOrderScreen");
}

export function createAddonOrderRoute() {
  return createChunkedRoute("addonOrder", "chunks/addonOrder.js", "AddonOrderScreen");
}

export function createLicensesAttributionsRoute() {
  return createChunkedRoute(
    "licensesAttributions",
    "chunks/licensesAttributions.js",
    "LicensesAttributionsScreen"
  );
}
