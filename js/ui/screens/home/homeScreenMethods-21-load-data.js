import * as internals from "./homeScreenContext.js";
import { catalogRequiredExtraDefaults } from "../../../core/addons/homeCatalogs.js";
import { startHomeContinueWatchingLoad } from "./homeContinueWatchingLoad.js";
import { HomeCatalogSnapshotStore, buildHomeCatalogSnapshotKey } from "../../../data/local/homeCatalogSnapshotStore.js";

const SNAPSHOT_READ_TIMEOUT_MS = 500;
const SNAPSHOT_WRITE_INTERVAL_MS = 60 * 1000;

function readSnapshotWithTimeout(options) {
  let timeoutId = null;
  const timeout = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(null), SNAPSHOT_READ_TIMEOUT_MS);
  });
  return Promise.race([HomeCatalogSnapshotStore.read(options).catch(() => null), timeout]).then(
    (value) => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      return value;
    },
    () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      return null;
    }
  );
}

function persistHomeCatalogSnapshot(screen, token, { force = false } = {}) {
  const key = screen?.homeCatalogSnapshotKey;
  if (!key || token !== screen.homeLoadToken) return;
  const now = Date.now();
  if (!force && now - Number(screen.lastHomeCatalogSnapshotWriteAt || 0) < SNAPSHOT_WRITE_INTERVAL_MS) {
    return;
  }
  screen.lastHomeCatalogSnapshotWriteAt = now;
  void HomeCatalogSnapshotStore.write({ key, rows: screen.rows }).catch(() => {});
}

export function createHomeScreenMethods21() {
  const {
    Router,
    addonRepository,
    catalogRepository,
    watchProgressRepository,
    watchedItemsRepository,
    LayoutPreferences,
    HomeCatalogStore,
    CollectionsStore,
    ProfileManager,
    StartupSyncService,
    WatchProgressSource,
    buildWatchedTitleIdSet,
    buildCatalogOrderKey,
    catalogShouldShowOnHome,
    catalogSkipStep,
    catalogSupportsExtra,
    selectHeroOnlyCatalogDescriptors,
    selectHomeCatalogDescriptorsToLoad,
    getSidebarProfileState,
    CW_MAX_VISIBLE_ITEMS,
    HOME_ADDON_MANIFEST_TIMEOUT_MS,
    HOME_PERF_DEBUG,
    mergeRefreshedHomeRows,
    shouldApplyLateContinueWatchingFocus,
    homePerfNow,
    logHomePerf,
    uniqueById,
    getContinueWatchingNextUpSeedOptions,
    buildSidebarProfileSignature,
    buildHeroIdentity
  } = internals;

  return {
    async loadData({ background = false, preserveReturnState = false, refreshManifests = true } = {}) {
      const loadStart = HOME_PERF_DEBUG ? homePerfNow() : 0;
      const token = this.homeLoadToken;
      this.loadedHomeRouteInputSignature = "";
      const preserveHomeReturnState = Boolean(background && preserveReturnState);
      const preservedHeroItem = preserveHomeReturnState ? this.heroItem : null;
      const preservedHeroIdentity = preserveHomeReturnState ? buildHeroIdentity(this.heroItem) : "";
      const prefs = LayoutPreferences.get();
      this.layoutPrefs = prefs;
      this.renderedSyncSensitiveSignature = this.buildSyncSensitiveHomeSignature();
      // Async catalog/progress refreshes must not collapse a focused sidebar.
      // Android keeps this presentation state outside the Home data flow.
      this.sidebarExpanded = Boolean(this.sidebarExpanded);
      this.layoutMode = String(prefs.homeLayout || "classic").toLowerCase();
      const nextUpSeedOptions = getContinueWatchingNextUpSeedOptions();
      const watchedItemsPromise = watchedItemsRepository.getAll(2000).catch(() => []);
      watchedItemsPromise.then((watchedItems) => {
        if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
          return;
        }
        this.watchedItems = Array.isArray(watchedItems) ? watchedItems : [];
        this.watchedTitleIds = buildWatchedTitleIdSet(this.watchedItems);
        this.requestBackgroundRender();
        void this.refreshWatchedTitleState({ token });
      });

      const continueWatchingSourceKey = watchProgressRepository.getContinueWatchingSourceKey();
      const continueWatchingSource = watchProgressRepository.getContinueWatchingSource();
      const startupSyncPendingAtLoad =
        continueWatchingSource === WatchProgressSource.NUVIO_SYNC && StartupSyncService.isCurrentProfilePullPending();
      const startupSyncPullPromiseAtLoad = startupSyncPendingAtLoad ? StartupSyncService.getCurrentProfilePullPromise() : null;
      const preserveContinueWatching = Boolean(background && this.continueWatchingDisplay?.length);
      const hydratedFromSnapshot = Boolean(
        !background && this.continueWatchingHydratedFromSnapshot && this.continueWatchingDisplay?.length
      );
      const hasExistingContinueWatchingDisplay = Boolean(
        (preserveContinueWatching || hydratedFromSnapshot) && this.continueWatchingDisplay?.length
      );
      const suppressContinueWatchingLoading = preserveContinueWatching || hydratedFromSnapshot;
      const progressErrors = { all: null, recent: null };
      const sidebarProfilePromise = getSidebarProfileState().catch(() => null);
      const progressAllPromise = watchProgressRepository.getAllForContinueWatching().catch((error) => {
        progressErrors.all = error;
        return [];
      });
      const recentProgressPromise = watchProgressRepository.getRecent(CW_MAX_VISIBLE_ITEMS, { enrichMetadata: false }).catch((error) => {
        progressErrors.recent = error;
        return [];
      });
      // Continue Watching is reconciled fire-and-forget in the block below, so a
      // slow addon or Trakt call never blocks catalog rows. The section paints
      // from the cached snapshot when available, or raw progress before enrichment.

      startHomeContinueWatchingLoad.call(this, {
        token,
        watchedItemsPromise,
        progressAllPromise,
        recentProgressPromise,
        progressErrors,
        continueWatchingSourceKey,
        continueWatchingSource,
        startupSyncPendingAtLoad,
        startupSyncPullPromiseAtLoad,
        nextUpSeedOptions,
        prefs,
        background,
        preserveHomeReturnState,
        suppressContinueWatchingLoading,
        hasExistingContinueWatchingDisplay
      });

      const addons = refreshManifests
        ? await addonRepository.getInstalledAddons({
            includeMediaServers: true,
            staleWhileRevalidate: true,
            timeoutMs: HOME_ADDON_MANIFEST_TIMEOUT_MS
          })
        : await addonRepository.getInstalledAddons({ cacheOnly: true });
      this.collections = CollectionsStore.get();
      const catalogDescriptors = [];

      addons.forEach((addon) => {
        addon.catalogs
          .filter((catalog) => catalogShouldShowOnHome(catalog))
          .forEach((catalog) => {
            catalogDescriptors.push({
              addonBaseUrl: addon.baseUrl,
              addonId: addon.id,
              addonName: addon.displayName,
              catalogId: catalog.id,
              catalogName: catalog.name,
              type: catalog.apiType,
              supportsSkip: catalogSupportsExtra(catalog, "skip"),
              skipStep: catalogSkipStep(catalog),
              extraArgs: catalogRequiredExtraDefaults(catalog)
            });
          });
      });

      // Installed-addon state can contain the same manifest catalog more than
      // once. Collapse only descriptors that would issue the exact same request;
      // addons that reuse ids on different base URLs must retain the existing
      // last-row-wins behavior.
      const seenCatalogDescriptors = new Set();
      const uniqueCatalogDescriptors = catalogDescriptors.filter((descriptor) => {
        const descriptorKey = JSON.stringify([
          descriptor?.addonBaseUrl || "",
          descriptor?.addonId || "",
          descriptor?.addonName || "",
          descriptor?.catalogId || "",
          descriptor?.catalogName || "",
          descriptor?.type || ""
        ]);
        if (seenCatalogDescriptors.has(descriptorKey)) {
          return false;
        }
        seenCatalogDescriptors.add(descriptorKey);
        return true;
      });
      if (HOME_PERF_DEBUG) {
        logHomePerf("catalogDescriptors", {
          requested: catalogDescriptors.length,
          unique: uniqueCatalogDescriptors.length,
          duplicates: catalogDescriptors.length - uniqueCatalogDescriptors.length
        });
      }

      // Seed missing order keys from manifest order before progressive requests
      // can add rows in network-completion order.
      HomeCatalogStore.ensureOrderKeys(
        uniqueCatalogDescriptors.map((catalog) => buildCatalogOrderKey(catalog.addonId, catalog.type, catalog.catalogId))
      );
      const routeInputSignature = this.buildHomeRouteInputSignature(addons);
      const homeCatalogSnapshotKey = buildHomeCatalogSnapshotKey({
        profileId: ProfileManager.getActiveProfileId(),
        addonDescriptors: uniqueCatalogDescriptors,
        homeCatalogPrefs: HomeCatalogStore.get()
      });
      this.homeCatalogSnapshotKey = homeCatalogSnapshotKey;

      // Disabled rows are dropped by sortAndFilterRows anyway. Skip them here
      // and follow the saved Home order, so the first batch holds the rows the
      // user sees first.
      const homeCatalogDescriptors = selectHomeCatalogDescriptorsToLoad(uniqueCatalogDescriptors, HomeCatalogStore.get());
      // An add-on whose manifest is still downloading can bring catalogs with the next refresh.
      this.homeCatalogsExpected =
        homeCatalogDescriptors.length > 0 ||
        addonRepository.getInstalledAddonUrls().filter((url) => addonRepository.isAddonEnabled(url)).length >
          addonRepository.getCachedInstalledAddons().length;
      const initialCatalogLoad = this.getInitialCatalogLoadCount();
      const initialDescriptors = homeCatalogDescriptors.slice(0, initialCatalogLoad);
      const deferredDescriptors = homeCatalogDescriptors.slice(initialCatalogLoad);

      // The Modern hero follows the focused card, so only the other layouts need these rows.
      const heroOnlyDescriptors =
        this.layoutMode !== "modern" && prefs.heroSectionEnabled
          ? selectHeroOnlyCatalogDescriptors(uniqueCatalogDescriptors, homeCatalogDescriptors, prefs.heroCatalogKeys)
          : [];
      if (!heroOnlyDescriptors.length) {
        this.heroOnlyRows = [];
      }
      this.heroOnlyLoading = heroOnlyDescriptors.length > 0 && !this.heroOnlyRows?.length;
      const heroOnlyRowsPromise = this.fetchCatalogRows(heroOnlyDescriptors)
        .catch((error) => {
          console.warn("Hero catalog load failed", error);
          return [];
        })
        .then((rows) => {
          if (token !== this.homeLoadToken) {
            return;
          }
          this.heroOnlyLoading = false;
          if (rows.length) {
            this.heroOnlyRows = rows;
          }
        });

      const progressiveInitialRows = new Map();
      const initialRowsPromise = this.fetchCatalogRows(initialDescriptors, {
        allowLoading: true,
        onRow: (row) => {
          if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
            return;
          }
          // Progressive first paint exists for a cold load with nothing on screen.
          // During a background refresh a full Home is already rendered, so
          // painting one-to-six rows over it is a regression, not progress.
          if (background) {
            return;
          }
          progressiveInitialRows.set(row.homeCatalogKey, row);
          // Merge with anything already on screen (a disk snapshot or a
          // previous row) instead of replacing it with the first network row.
          const combinedByKey = new Map((this.rows || []).map((entry) => [entry.homeCatalogKey, entry]));
          progressiveInitialRows.forEach((entry, key) => combinedByKey.set(key, entry));
          this.rows = this.sortAndFilterRows(Array.from(combinedByKey.values()), this.collections);
          this.heroCandidates = uniqueById(this.collectHeroCandidates(this.rows));
          if (!this.heroItem) {
            this.heroItem = this.pickInitialHero();
          }
          this.releaseInitialHomeLoading();
          this.hasLoadedOnce = true;
          this.requestBackgroundRender();
          this.maybeStartPendingHomeBackgroundRefresh();
        }
      });
      let hasRestoredSnapshot = false;
      if (!background && !this.hasLoadedOnce) {
        // Read the last successful catalog in parallel with the network. If
        // the addons answer first, the progressive rows above already won and
        // this snapshot is ignored; if the disk answers first, Home paints
        // while the same network refresh continues.
        const cachedRows = await Promise.race([
          readSnapshotWithTimeout({ key: homeCatalogSnapshotKey }),
          initialRowsPromise.then(() => null).catch(() => null)
        ]);
        if (cachedRows?.length && token === this.homeLoadToken && Router.getCurrent() === "home" && !this.hasLoadedOnce) {
          this.loadedProfileId = String(ProfileManager.getActiveProfileId() || "");
          this.rows = this.sortAndFilterRows(cachedRows, this.collections);
          this.heroCandidates = uniqueById(this.collectHeroCandidates(this.rows));
          this.heroItem = this.pickInitialHero();
          this.releaseInitialHomeLoading();
          this.hasLoadedOnce = true;
          hasRestoredSnapshot = true;
          this.render();
        }
      }
      // Start the visible rows first. Overlap one deferred batch only on a
      // foreground load where the runtime can afford the extra requests.
      // Keep the actual promises: the repository caches completed results only,
      // so a second request while prefetch is pending would duplicate the work.
      const prefetchedResults = new Map();
      if (!background && !this.isPerformanceConstrained() && !this.isLegacyTvRuntime()) {
        const prefetchCount = Math.min(8, Math.max(0, this.getDeferredCatalogBatchSize()));
        deferredDescriptors.slice(0, prefetchCount).forEach((catalog) => {
          prefetchedResults.set(
            catalog,
            catalogRepository.getCatalog({
              addonBaseUrl: catalog.addonBaseUrl,
              addonId: catalog.addonId,
              addonName: catalog.addonName,
              catalogId: catalog.catalogId,
              catalogName: catalog.catalogName,
              type: catalog.type,
              skip: 0,
              skipStep: catalog.skipStep,
              extraArgs: catalog.extraArgs,
              supportsSkip: catalog.supportsSkip !== false
            })
          );
        });
        void Promise.allSettled(prefetchedResults.values());
      }
      const initialRows = await initialRowsPromise;
      if (token !== this.homeLoadToken) {
        return;
      }
      if (initialDescriptors.length) {
        // Match Android's catalog freshness window from the last page-one
        // request. A later no-op sync can refresh these rows in place without
        // rebuilding Continue Watching, the hero, or the Home shell.
        this.lastHomeCatalogRefreshAtMs = Date.now();
      }
      // A background refresh or a cold load that already painted saved
      // snapshot rows resolves only the initial catalog batch first, so
      // assigning it directly discards every already-rendered row outside that
      // batch. Merge the configured rows and let fresh data replace duplicates.
      const configuredCatalogKeys = new Set(
        uniqueCatalogDescriptors.map((catalog) => buildCatalogOrderKey(catalog.addonId, catalog.type, catalog.catalogId))
      );
      const nextInitialRows = mergeRefreshedHomeRows(this.rows, initialRows, configuredCatalogKeys, {
        background: background || hasRestoredSnapshot
      });
      this.rows = this.sortAndFilterRows(nextInitialRows, this.collections);
      persistHomeCatalogSnapshot(this, token);
      if (preserveContinueWatching) {
        this.continueWatchingLoading = false;
      } else if (
        !background &&
        this.layoutMode === "modern" &&
        this.layoutPrefs?.continueWatchingEnabled !== false &&
        this.continueWatchingHydratedFromSnapshot &&
        this.continueWatchingDisplay?.length
      ) {
        // CW already painted instantly from the snapshot — focus it on this render.
        // Fresh data reconciles fire-and-forget below.
        if (
          shouldApplyLateContinueWatchingFocus({
            background,
            hasUserInteracted: this.hasUserInteractedSinceHomePaint,
            suppressInitialFocus: this.suppressInitialContinueWatchingFocus,
            hasAppliedInitialFocus: this.hasAppliedInitialContinueWatchingFocus
          })
        ) {
          this.forceInitialContinueWatchingFocus = true;
        }
      }
      this.heroCandidates = uniqueById(this.collectHeroCandidates(this.rows));
      if (preserveHomeReturnState) {
        const currentHeroIdentity = buildHeroIdentity(this.heroItem);
        const shouldRestorePreservedHero =
          Boolean(preservedHeroItem) && (!preservedHeroIdentity || currentHeroIdentity === preservedHeroIdentity);
        if (shouldRestorePreservedHero) {
          this.heroItem = preservedHeroItem;
        } else if (!this.heroItem) {
          this.heroItem = this.pickInitialHero();
        }
        const heroIdentity = buildHeroIdentity(this.heroItem);
        const matchedHeroIndex = this.heroCandidates.findIndex((candidate) => buildHeroIdentity(candidate) === heroIdentity);
        if (matchedHeroIndex >= 0) {
          this.heroIndex = matchedHeroIndex;
        }
      } else if (!this.hasUserInteractedSinceHomePaint) {
        this.heroIndex = 0;
        this.heroItem = this.pickInitialHero();
      }
      this.loadedProfileId = String(ProfileManager.getActiveProfileId() || "");
      this.loadedWatchProgressSourceKey = watchProgressRepository.getContinueWatchingSourceKey();
      this.releaseInitialHomeLoading();
      this.hasLoadedOnce = true;
      if (!deferredDescriptors.length) {
        this.loadedHomeRouteInputSignature = routeInputSignature;
      }
      this.render();
      this.maybeStartPendingHomeBackgroundRefresh();
      logHomePerf("loadData", {
        phase: "first-render",
        ms: Number((homePerfNow() - loadStart).toFixed(2)),
        background: Boolean(background),
        rows: Number(this.rows?.length || 0),
        continueWatching: Number(this.continueWatchingDisplay?.length || 0),
        nextUpCandidates: Number(this.nextUpProgressCandidates?.length || 0),
        layoutMode: this.layoutMode
      });
      const previousSidebarProfileSignature = buildSidebarProfileSignature(this.sidebarProfile);
      sidebarProfilePromise.then((profile) => {
        if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
          return;
        }
        if (profile && buildSidebarProfileSignature(profile) !== previousSidebarProfileSignature) {
          this.sidebarProfile = profile;
          this.requestBackgroundRender();
        }
      });

      if (deferredDescriptors.length) {
        this.fetchCatalogRows(deferredDescriptors, {
          allowLoading: true,
          prefetchedResults,
          batchSize: this.getDeferredCatalogBatchSize(),
          // Publish completed rows independently; requestBackgroundRender keeps
          // the legacy-TV render delay and navigation deferral in effect.
          onRow: (row) => {
            if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
              return;
            }
            const combinedByKey = new Map((this.rows || []).map((entry) => [entry.homeCatalogKey, entry]));
            combinedByKey.set(row.homeCatalogKey, row);
            this.rows = this.sortAndFilterRows(Array.from(combinedByKey.values()), this.collections);
            this.heroCandidates = uniqueById(this.collectHeroCandidates(this.rows));
            if (!this.heroItem) {
              this.heroItem = this.pickInitialHero();
            }
            void this.refreshWatchedTitleState({ token });
            this.requestBackgroundRender();
          }
        })
          .then((extraRows) => {
            if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
              return;
            }
            this.loadedHomeRouteInputSignature = routeInputSignature;
            const combinedByKey = new Map();
            [...this.rows, ...extraRows].forEach((row) => {
              combinedByKey.set(row.homeCatalogKey, row);
            });
            this.rows = this.sortAndFilterRows(Array.from(combinedByKey.values()), this.collections);
            this.heroCandidates = uniqueById(this.collectHeroCandidates(this.rows));
            if (!this.heroItem) {
              this.heroItem = this.pickInitialHero();
            }
            void this.refreshWatchedTitleState({ token });
            persistHomeCatalogSnapshot(this, token, { force: true });
            this.requestBackgroundRender();
            this.retryPendingCatalogRows();
          })
          .catch((error) => {
            console.warn("Deferred home rows load failed", error);
          });
      }

      if (this.layoutMode !== "modern") {
        heroOnlyRowsPromise
          .then(() => {
            if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
              return;
            }
            if (!heroOnlyDescriptors.length) {
              return this.enrichHero(this.heroCandidates[0] || null);
            }
            this.heroCandidates = uniqueById(this.collectHeroCandidates(this.rows));
            const heroIdentity = buildHeroIdentity(this.heroItem);
            const currentIndex = this.heroCandidates.findIndex((candidate) => buildHeroIdentity(candidate) === heroIdentity);
            this.heroIndex = Math.max(0, currentIndex);
            if (currentIndex < 0) {
              this.heroItem = this.pickInitialHero();
            }
            this.requestBackgroundRender();
            return this.enrichHero(this.heroItem);
          })
          .then(() => {
            if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
              return;
            }
            this.applyHeroToDom();
          })
          .catch((error) => {
            console.warn("Hero async enrichment failed", error);
          });
      }

      this.retryPendingCatalogRows();
    }
  };
}
