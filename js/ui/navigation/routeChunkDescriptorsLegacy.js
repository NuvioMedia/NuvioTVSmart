import { PlayerScreen } from "../screens/player/playerScreen.js";
import { SettingsScreen } from "../screens/settings/settingsScreen.js";
import { TraktScreen } from "../screens/trakt/traktScreen.js";
import { SupportersContributorsScreen } from "../screens/supporters/supportersContributorsScreen.js";
import { MetaDetailsScreen } from "../screens/detail/metaDetailsScreen.js";
import { StreamScreen } from "../screens/stream/streamScreen.js";
import { LibraryScreen } from "../screens/library/libraryScreen.js";
import { CalendarScreen } from "../screens/calendar/calendarScreen.js";
import { SearchScreen } from "../screens/search/searchScreen.js";
import { DiscoverScreen } from "../screens/search/discoverScreen.js";
import { CastDetailScreen } from "../screens/cast/castDetailScreen.js";
import { CatalogSeeAllScreen } from "../screens/catalog/catalogSeeAllScreen.js";
import { TmdbEntityBrowseScreen } from "../screens/tmdb/tmdbEntityBrowseScreen.js";
import { FolderDetailScreen } from "../screens/collection/folderDetailScreen.js";
import { CollectionsScreen } from "../screens/collection/collectionsScreen.js";
import { CollectionEditorScreen } from "../screens/collection/collectionEditorScreen.js";
import { PartyScreen } from "../screens/party/partyScreen.js";
import { ConsoleDebugScreen } from "../screens/debug/consoleDebugScreen.js";
import { PluginScreen } from "../screens/plugin/pluginScreen.js";
import { PluginsScreen } from "../screens/plugin/pluginsScreen.js";
import { CatalogOrderScreen } from "../screens/plugin/catalogOrderScreen.js";
import { AddonOrderScreen } from "../screens/plugin/addonOrderScreen.js";
import { LicensesAttributionsScreen } from "../screens/settings/licensesAttributionsScreen.js";

export function createPlayerRoute() {
  return PlayerScreen;
}

export function createSettingsRoute() {
  return SettingsScreen;
}

export function createTraktRoute() {
  return TraktScreen;
}

export function createSupportersContributorsRoute() {
  return SupportersContributorsScreen;
}

export function createDetailRoute() {
  return MetaDetailsScreen;
}

export function createStreamRoute() {
  return StreamScreen;
}

export function createLibraryRoute() {
  return LibraryScreen;
}

export function createCalendarRoute() {
  return CalendarScreen;
}

export function createSearchRoute() {
  return SearchScreen;
}

export function createDiscoverRoute() {
  return DiscoverScreen;
}

export function createCastDetailRoute() {
  return CastDetailScreen;
}

export function createCatalogSeeAllRoute() {
  return CatalogSeeAllScreen;
}

export function createTmdbEntityBrowseRoute() {
  return TmdbEntityBrowseScreen;
}

export function createFolderDetailRoute() {
  return FolderDetailScreen;
}

export function createCollectionsRoute() {
  return CollectionsScreen;
}

export function createCollectionEditorRoute() {
  return CollectionEditorScreen;
}

export function createWatchPartyRoute() {
  return PartyScreen;
}

export function createDebugConsoleRoute() {
  return ConsoleDebugScreen;
}

export function createPluginRoute() {
  return PluginScreen;
}

export function createPluginsRoute() {
  return PluginsScreen;
}

export function createCatalogOrderRoute() {
  return CatalogOrderScreen;
}

export function createAddonOrderRoute() {
  return AddonOrderScreen;
}

export function createLicensesAttributionsRoute() {
  return LicensesAttributionsScreen;
}
