import { selectHeroItems } from "./homeHeroSelection.js";
import { resolveContinueWatchingEpisodeRating } from "./continueWatchingEpisodeRating.js";
import {
  dedupeContinueWatchingInProgress,
  isServerContentId,
  resolveContinueWatchingSeriesContentId
} from "./continueWatchingSeriesIdentity.js";
import * as internals from "./homeScreenContext.js";
import {
  buildLibraryPremiereCards,
  hasLibraryPremiereCache,
  isPremiereStillEligible,
  libraryPremiereCandidates,
  mergeLibraryPremiereCards,
  readLibraryPremiereCache,
  refreshLibraryPremiereEntries,
  writeLibraryPremiereCache
} from "./libraryPremieres.js";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

function continueWatchingHeroEpisodeKey(hero = {}) {
  const id = String(hero?.contentId || hero?.id || "").trim();
  const season = hero?.season == null ? "" : String(Number(hero.season));
  const episode = hero?.episode == null ? "" : String(Number(hero.episode));
  return id ? `${id}|${season}|${episode}` : "";
}

export function createHomeScreenMethods27() {
  const {
    Router,
    mapWithConcurrency,
    TmdbService,
    TmdbMetadataService,
    TmdbSettingsStore,
    TMDB_API_KEY,
    CW_MAX_ENRICHMENT_CONCURRENCY,
    CW_MAX_VISIBLE_ITEMS,
    firstNonEmpty,
    prettyId,
    resolveImdbRating,
    parseRuntimeMinutes,
    isCollectionFolderItem,
    normalizeHomeRowItem,
    withTimeout,
    isSeriesTypeForContinueWatching,
    findEpisodeEntry,
    sortContinueWatchingItemsForDisplay,
    normalizeCatalogItem,
    isCloudContinueWatchingItem,
    needsContinueWatchingMetadataRefresh,
    applyCachedContinueWatchingEnrichment,
    saveContinueWatchingEnrichments,
    libraryRepository,
    metaRepository,
    ProfileManager,
    ContinueWatchingPreferences
  } = internals;

  const libraryPremieresEnabled = (screen) =>
    screen.layoutPrefs?.showPremieresInCw !== false && screen.layoutPrefs?.continueWatchingEnabled !== false;

  // Classic and Grid only: the Modern hero is enriched with the focused card.
  const isHeroTmdbEnabled = () => {
    const settings = TmdbSettingsStore.get();
    return Boolean(settings.enabled && TMDB_API_KEY && (settings.useArtwork || settings.useBasicInfo || settings.useDetails));
  };
  const heroEnrichmentKey = (hero) => {
    const { language, useArtwork, useBasicInfo, useDetails } = TmdbSettingsStore.get();
    return [hero.id, hero.type, language, useArtwork, useBasicInfo, useDetails].join("|");
  };
  const fetchEnrichedHero = async (hero) => {
    try {
      const settings = TmdbSettingsStore.get();
      const tmdbId = await withTimeout(TmdbService.ensureTmdbId(hero.id, hero.type), 2200, null);
      const tmdb =
        tmdbId &&
        (await withTimeout(
          TmdbMetadataService.fetchEnrichment({
            tmdbId,
            contentType: hero.type,
            language: settings.language,
            includeCredits: false
          }),
          2400,
          null
        ));
      if (!tmdb) {
        return null;
      }
      const enriched = { ...hero };
      if (settings.useArtwork) {
        enriched.background = tmdb.backdrop || hero.background;
        enriched.poster = tmdb.poster || hero.poster;
        enriched.logo = tmdb.logo || hero.logo;
      }
      if (settings.useBasicInfo) {
        enriched.name = tmdb.localizedTitle || hero.name;
        enriched.description = tmdb.description || hero.description;
        enriched.genres = tmdb.genres?.length ? tmdb.genres : hero.genres;
      }
      if (settings.useDetails) {
        enriched.runtimeMinutes = parseRuntimeMinutes(tmdb.runtime) || hero.runtimeMinutes;
        enriched.status = tmdb.status || hero.status;
        enriched.ageRating = tmdb.ageRating || hero.ageRating;
      }
      return normalizeCatalogItem(enriched, hero.type || "movie");
    } catch (error) {
      console.warn("Hero TMDB enrichment failed", error);
      return null;
    }
  };

  return {
    hasCachedLibraryPremieres() {
      if (!libraryPremieresEnabled(this) || typeof hasLibraryPremiereCache !== "function") {
        return false;
      }
      return hasLibraryPremiereCache({
        now: Date.now(),
        showUnaired: this.layoutPrefs?.showUnairedNextUp !== false
      });
    },
    applyCachedLibraryPremieres(items = [], { allProgress = [], watchedItems = [] } = {}) {
      if (!libraryPremieresEnabled(this) || typeof readLibraryPremiereCache !== "function") {
        return items;
      }
      const now = Date.now();
      const showUnaired = this.layoutPrefs?.showUnairedNextUp !== false;
      const entries = readLibraryPremiereCache().filter((entry) =>
        isPremiereStillEligible(entry, { progress: allProgress, watched: watchedItems })
      );
      const premieres = buildLibraryPremiereCards(entries, {
        now,
        showUnaired,
        dismissedKeys: new Set(ContinueWatchingPreferences.getDismissedNextUpKeys())
      });
      return mergeLibraryPremiereCards(items, premieres);
    },
    refreshLibraryPremieresInBackground({ allProgress = [], watchedItems = [], shouldContinue = null } = {}) {
      if (
        !libraryPremieresEnabled(this) ||
        typeof libraryPremiereCandidates !== "function" ||
        this._libraryPremiereRefreshPromise ||
        this._libraryPremiereRefreshTimer
      ) {
        return;
      }
      const scheduledAt = Date.now();
      if (scheduledAt - Number(this._libraryPremiereRefreshAt || 0) < 15 * 60 * 1000) {
        return;
      }
      this._libraryPremiereRefreshAt = scheduledAt;
      const loadToken = this.homeLoadToken;
      const profileId = ProfileManager.getActiveProfileId();
      const profileVersion = ProfileManager.getProfileDataVersion?.(profileId) ?? 0;
      // Android waits for the first Continue Watching result and then five
      // seconds before refreshing premieres, so the startup catalog and
      // metadata passes get the network and the main thread first.
      this._libraryPremiereRefreshTimer = setTimeout(() => {
        this._libraryPremiereRefreshTimer = null;
        if (
          this.homeLoadToken !== loadToken ||
          (shouldContinue && !shouldContinue()) ||
          (typeof Router?.getCurrent === "function" && Router.getCurrent() !== "home")
        ) {
          this._libraryPremiereRefreshAt = 0;
          return;
        }
        const now = Date.now();
        const promise = (async () => {
          const libraryItems = await libraryRepository.getItems({ hydrate: false }).catch(() => []);
          if (!libraryItems.length || (shouldContinue && !shouldContinue())) {
            return;
          }
          const candidates = libraryPremiereCandidates({
            libraryItems,
            progress: allProgress,
            watched: watchedItems,
            now
          });
          const nextEntries = await refreshLibraryPremiereEntries({
            candidates,
            entries: readLibraryPremiereCache(profileId),
            now,
            mapWithConcurrency,
            shouldContinue,
            // Android d9cd4d40: the premiere card goes through the same enrichment as the
            // other Next Up cards for its first episode (overview, rating, genres, language
            // and TMDB data under the same settings), kept on disk for a day.
            fetchMeta: async (entry) => {
              const result = await withTimeout(metaRepository.getMetaFromAllAddons(entry.type || "series", entry.id), 3500, null);
              const meta = result?.status === "success" ? result.data : null;
              if (!meta) return null;
              return this.enrichContinueWatchingMetaWithTmdb(meta, {
                contentId: entry.id,
                contentType: entry.type || "series",
                imdbId: entry.imdbId || meta.imdbId || null,
                tmdbId: entry.tmdbId ?? meta.tmdbId ?? null,
                season: 1,
                episode: 1
              }).catch(() => meta);
            }
          });
          if (
            ProfileManager.getActiveProfileId() !== profileId ||
            (ProfileManager.getProfileDataVersion?.(profileId) ?? 0) !== profileVersion
          ) {
            return;
          }
          writeLibraryPremiereCache(nextEntries, profileId);
          if (
            this.homeLoadToken !== loadToken ||
            (shouldContinue && !shouldContinue()) ||
            (typeof Router?.getCurrent === "function" && Router.getCurrent() !== "home")
          ) {
            return;
          }
          const base = (this.continueWatchingDisplay || []).filter((item) => !item?.isPremiere);
          const eligible = nextEntries.filter((entry) => isPremiereStillEligible(entry, { progress: allProgress, watched: watchedItems }));
          const premieres = buildLibraryPremiereCards(eligible, {
            now: Date.now(),
            showUnaired: this.layoutPrefs?.showUnairedNextUp !== false,
            dismissedKeys: new Set(ContinueWatchingPreferences.getDismissedNextUpKeys()),
            shownItems: base
          });
          const merged = mergeLibraryPremiereCards(base, premieres);
          const nextDisplay = sortContinueWatchingItemsForDisplay(merged, this.layoutPrefs?.continueWatchingSortMode).slice(
            0,
            CW_MAX_VISIBLE_ITEMS
          );
          const signature = JSON.stringify(nextDisplay);
          if (signature === JSON.stringify(this.continueWatchingDisplay || [])) {
            return;
          }
          this.continueWatchingDisplay = nextDisplay;
          this.persistContinueWatchingSnapshot?.();
          this.syncContinueWatchingHeroFromFocusedCard?.();
          this.scheduleContinueWatchingReleaseRefresh?.();
          this.requestBackgroundRender?.();
        })().finally(() => {
          if (this._libraryPremiereRefreshPromise === promise) {
            this._libraryPremiereRefreshPromise = null;
          }
        });
        this._libraryPremiereRefreshPromise = promise;
      }, 5000);
    },
    async enrichContinueWatching(items = [], options = {}) {
      const shouldContinue = typeof options?.shouldContinue === "function" ? options.shouldContinue : null;
      const pendingEnrichmentSaves = [];
      const allItems = Array.isArray(items) ? items : [];
      // Only the cards the row mounts on first paint need the cold-start
      // lookup burst; the rest stay visible from local progress and cache.
      const progressiveRendering = String(this.layoutPrefs?.continueWatchingSortMode || "") !== "split_upcoming";
      const enrichLimit =
        this.isPerformanceConstrained?.() === true && progressiveRendering
          ? Math.max(1, Number(this.getContinueWatchingRenderBatchSize?.() || 18))
          : allItems.length;
      const itemsToEnrich = allItems.slice(0, enrichLimit);
      const cachedOverflowItems = allItems.slice(enrichLimit).map((item) => applyCachedContinueWatchingEnrichment(item));
      const [enrichedInProgressItems, nextUpItems] = await Promise.all([
        mapWithConcurrency(itemsToEnrich, CW_MAX_ENRICHMENT_CONCURRENCY, async (item) => {
          // A superseded Home load must not keep enriching or writing cache entries.
          if (shouldContinue && !shouldContinue()) {
            return item;
          }
          if (isCloudContinueWatchingItem(item)) {
            return {
              ...item,
              title: firstNonEmpty(item.title, item.name, item.contentId),
              description: firstNonEmpty(item.description),
              continueWatchingMetaResolved: true
            };
          }
          const cachedItem = applyCachedContinueWatchingEnrichment(item);
          // An episode id stored as a series content id can only be resolved by
          // the media server, so check each server series once before trusting
          // its cached enrichment.
          const needsServerSeriesIdentity =
            isSeriesTypeForContinueWatching(cachedItem.contentType || cachedItem.type) &&
            isServerContentId(cachedItem.contentId) &&
            cachedItem.serverSeriesIdentityChecked !== true;
          if (!options?.forceRefreshMetadata && !needsServerSeriesIdentity && !needsContinueWatchingMetadataRefresh([cachedItem])) {
            return cachedItem;
          }
          try {
            let meta =
              item.enrichedMeta ||
              (await this.fetchMetaForContinueWatching(item.contentType || "movie", item.contentId, options?.metaTimeoutMs || 1800, [
                item.imdbId
              ]));
            const resolvedMeta = Boolean(meta);
            if (!meta) {
              meta = {
                id: item.contentId,
                type: item.contentType || "movie",
                name: item.title || prettyId(item.contentId)
              };
            }
            if (meta) {
              const enrichedMeta = await this.enrichContinueWatchingMetaWithTmdb(meta, item);
              const contentId = resolveContinueWatchingSeriesContentId(item.contentId, enrichedMeta);
              const episodeEntry = findEpisodeEntry(enrichedMeta.videos, item.season, item.episode);
              const runtimeMinutes = parseRuntimeMinutes(
                episodeEntry?.runtimeMinutes ?? enrichedMeta.episodeRuntime ?? enrichedMeta.runtimeMinutes ?? enrichedMeta.runtime ?? 0
              );
              // Episode IMDb ratings are only shown in the Hero; keep inline/cached
              // addon ratings here and resolve external episode ratings on demand
              // when a Continue Watching series card is focused for the Hero.
              const rawInlineEpisodeRating = isSeriesTypeForContinueWatching(item.contentType || item.type)
                ? Number(episodeEntry?.imdbRating ?? item.episodeImdbRating ?? cachedItem.episodeImdbRating)
                : NaN;
              const episodeImdbRating =
                Number.isFinite(rawInlineEpisodeRating) && rawInlineEpisodeRating > 0 ? rawInlineEpisodeRating : null;
              const enriched = {
                ...item,
                contentId,
                title: enrichedMeta.name || prettyId(item.contentId),
                landscapePoster:
                  enrichedMeta.landscapePoster || enrichedMeta.thumbnail || enrichedMeta.backdrop || enrichedMeta.background || null,
                episodeThumbnail: episodeEntry?.thumbnail || enrichedMeta.episodeThumbnail || item.episodeThumbnail || null,
                poster: enrichedMeta.poster || enrichedMeta.thumbnail || enrichedMeta.background || enrichedMeta.backdrop || null,
                background: enrichedMeta.background || enrichedMeta.backdrop || enrichedMeta.thumbnail || enrichedMeta.poster || null,
                backdrop: enrichedMeta.backdrop || enrichedMeta.background || null,
                thumbnail: enrichedMeta.thumbnail || enrichedMeta.poster || null,
                logo: enrichedMeta.logo || null,
                description: enrichedMeta.description || "",
                releaseInfo: enrichedMeta.releaseInfo || "",
                imdbRating: resolveImdbRating(enrichedMeta),
                episodeImdbRating,
                genres: Array.isArray(enrichedMeta.genres) ? enrichedMeta.genres : [],
                runtimeMinutes,
                durationMs:
                  Number(item.durationMs || 0) > 0
                    ? Number(item.durationMs || 0)
                    : runtimeMinutes > 0
                      ? Math.round(runtimeMinutes * 60000)
                      : 0,
                ageRating: firstNonEmpty(enrichedMeta.ageRating, enrichedMeta.age_rating),
                status: firstNonEmpty(enrichedMeta.status),
                language: firstNonEmpty(enrichedMeta.language),
                originalLanguage: firstNonEmpty(enrichedMeta.originalLanguage, enrichedMeta.original_language, item.originalLanguage),
                country: firstNonEmpty(enrichedMeta.country),
                episodeTitle: firstNonEmpty(enrichedMeta.episodeTitle, episodeEntry?.title, item.episodeTitle, item.subtitle),
                episodeDescription: firstNonEmpty(
                  enrichedMeta.episodeDescription,
                  episodeEntry?.overview,
                  item.episodeDescription,
                  item.episode_description
                ),
                continueWatchingMetaResolved: true,
                serverSeriesIdentityChecked:
                  resolvedMeta && isServerContentId(item.contentId) ? true : cachedItem.serverSeriesIdentityChecked === true
              };
              pendingEnrichmentSaves.push(enriched);
              return enriched;
            }
          } catch (error) {
            console.warn("Continue watching enrichment failed", error);
          }
          return {
            ...cachedItem,
            title: firstNonEmpty(cachedItem.title, cachedItem.name),
            landscapePoster: cachedItem.landscapePoster || cachedItem.thumbnail || cachedItem.backdrop || cachedItem.background || null,
            episodeThumbnail: cachedItem.episodeThumbnail || null,
            poster: cachedItem.poster || cachedItem.thumbnail || null,
            background: cachedItem.background || cachedItem.backdrop || cachedItem.poster || null,
            backdrop: cachedItem.backdrop || cachedItem.background || null,
            thumbnail: cachedItem.thumbnail || cachedItem.poster || null,
            logo: cachedItem.logo || null,
            description: cachedItem.description || "",
            releaseInfo: cachedItem.releaseInfo || "",
            genres: Array.isArray(cachedItem.genres) ? cachedItem.genres : [],
            runtimeMinutes: Number(cachedItem.runtimeMinutes ?? cachedItem.runtime ?? 0) || 0,
            ageRating: firstNonEmpty(cachedItem.ageRating, cachedItem.age_rating),
            status: firstNonEmpty(cachedItem.status),
            language: firstNonEmpty(cachedItem.language),
            originalLanguage: firstNonEmpty(cachedItem.originalLanguage, cachedItem.original_language),
            country: firstNonEmpty(cachedItem.country),
            episodeTitle: firstNonEmpty(cachedItem.episodeTitle, cachedItem.subtitle)
          };
        }),
        (async () => {
          if (shouldContinue && !shouldContinue()) {
            return [];
          }
          return this.buildNextUpItems({
            allProgress: options?.allProgress || [],
            inProgressItems: allItems,
            nextUpProgressCandidates: options?.nextUpProgressCandidates || [],
            watchedItems: options?.watchedItems || [],
            unresolvedContentIds: options?.unresolvedNextUpContentIds
          });
        })()
      ]);

      if (pendingEnrichmentSaves.length && (!shouldContinue || shouldContinue())) {
        saveContinueWatchingEnrichments(pendingEnrichmentSaves);
      }

      const inProgressItems = dedupeContinueWatchingInProgress([...enrichedInProgressItems, ...cachedOverflowItems]);
      const inProgressSeriesIds = new Set(
        inProgressItems
          .filter((item) => isSeriesTypeForContinueWatching(item?.contentType || item?.type))
          .map((item) => String(item?.contentId || "").trim())
          .filter(Boolean)
      );

      const combinedItems = [
        ...inProgressItems,
        ...nextUpItems.filter((item) => !inProgressSeriesIds.has(String(item?.contentId || "").trim()))
      ];
      const withPremieres =
        typeof this.applyCachedLibraryPremieres === "function"
          ? this.applyCachedLibraryPremieres(combinedItems, {
              allProgress: options?.allProgress || [],
              watchedItems: options?.watchedItems || []
            })
          : combinedItems;
      if (typeof this.refreshLibraryPremieresInBackground === "function") {
        this.refreshLibraryPremieresInBackground({
          allProgress: options?.allProgress || [],
          watchedItems: options?.watchedItems || [],
          shouldContinue
        });
      }

      return sortContinueWatchingItemsForDisplay(
        withPremieres.filter((item) => !isLiveContinueWatchingItem(item)),
        this.layoutPrefs?.continueWatchingSortMode
      ).slice(0, CW_MAX_VISIBLE_ITEMS);
    },
    ensureContinueWatchingHeroEpisodeRating(hero = this.heroItem) {
      if (!hero || hero.heroSource !== "continueWatching") {
        return Promise.resolve(null);
      }
      const itemType = hero.contentType || hero.type || hero.apiType;
      if (!isSeriesTypeForContinueWatching(itemType)) {
        return Promise.resolve(null);
      }
      const season = hero.season == null ? null : Number(hero.season);
      const episode = hero.episode == null ? null : Number(hero.episode);
      if (season == null || !Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode <= 0) {
        return Promise.resolve(null);
      }
      const existingRating = Number(hero.episodeImdbRating);
      if (Number.isFinite(existingRating) && existingRating > 0) {
        return Promise.resolve(existingRating);
      }
      const key = continueWatchingHeroEpisodeKey(hero);
      if (!key || typeof resolveContinueWatchingEpisodeRating !== "function") {
        return Promise.resolve(null);
      }
      const loadToken = this.homeLoadToken;
      if (this._cwHeroEpisodeRatingLoadToken !== loadToken) {
        this._cwHeroEpisodeRatingLoadToken = loadToken;
        this._cwHeroEpisodeRatingResolved = new Map();
        this._cwHeroEpisodeRatingInFlight = new Map();
      }
      const cacheKey = key;
      const applyResolvedRating = (resolvedRating) => {
        if (!(Number.isFinite(resolvedRating) && resolvedRating > 0)) {
          return;
        }
        const isStillHome = typeof Router?.getCurrent !== "function" || Router.getCurrent() === "home";
        if (!isStillHome || this.homeLoadToken !== loadToken) {
          return;
        }
        let updatedEntry = null;
        if (Array.isArray(this.continueWatchingDisplay)) {
          let changed = false;
          const nextDisplay = this.continueWatchingDisplay.map((entry) => {
            if (continueWatchingHeroEpisodeKey(entry) !== key || Number(entry?.episodeImdbRating) === resolvedRating) {
              return entry;
            }
            changed = true;
            updatedEntry = { ...entry, episodeImdbRating: resolvedRating };
            return updatedEntry;
          });
          if (changed) {
            this.continueWatchingDisplay = nextDisplay;
            if (updatedEntry && typeof saveContinueWatchingEnrichments === "function") {
              saveContinueWatchingEnrichments([updatedEntry]);
            }
          }
        }
        if (Array.isArray(this.continueWatchingRenderedItems)) {
          let renderedChanged = false;
          const nextRendered = this.continueWatchingRenderedItems.map((entry) => {
            if (continueWatchingHeroEpisodeKey(entry) !== key || Number(entry?.episodeImdbRating) === resolvedRating) {
              return entry;
            }
            renderedChanged = true;
            return { ...entry, episodeImdbRating: resolvedRating };
          });
          if (renderedChanged) {
            this.continueWatchingRenderedItems = nextRendered;
          }
        }
        if (continueWatchingHeroEpisodeKey(this.heroItem) === key && Number(this.heroItem?.episodeImdbRating) !== resolvedRating) {
          this.heroItem = { ...this.heroItem, episodeImdbRating: resolvedRating };
          this.applyHeroToDom?.();
        }
      };
      if (this._cwHeroEpisodeRatingResolved.has(cacheKey)) {
        const cachedRating = this._cwHeroEpisodeRatingResolved.get(cacheKey);
        applyResolvedRating(cachedRating);
        return Promise.resolve(cachedRating);
      }
      if (this._cwHeroEpisodeRatingInFlight.has(cacheKey)) {
        return this._cwHeroEpisodeRatingInFlight.get(cacheKey);
      }
      const lookupPromise = Promise.resolve()
        // shortcut: no add-on episode list here, so a series the add-on splits into
        // other seasons than the provider keeps its inline rating; pass meta.videos
        // if the Hero ever needs the provider numbering aligned (episodeRatingsAlignment).
        .then(() => resolveContinueWatchingEpisodeRating(hero, hero.episodeImdbRating ?? null, []))
        .then((rating) => {
          const numeric = Number(rating);
          const resolvedRating = Number.isFinite(numeric) && numeric > 0 ? numeric : null;
          this._cwHeroEpisodeRatingResolved.set(cacheKey, resolvedRating);
          if (resolvedRating == null) {
            return null;
          }
          applyResolvedRating(resolvedRating);
          return resolvedRating;
        })
        .catch(() => null)
        .finally(() => {
          if (this._cwHeroEpisodeRatingInFlight.get(cacheKey) === lookupPromise) {
            this._cwHeroEpisodeRatingInFlight.delete(cacheKey);
          }
        });
      this._cwHeroEpisodeRatingInFlight.set(cacheKey, lookupPromise);
      return lookupPromise;
    },
    pickHeroItem(rows) {
      // Classic and Grid have no hero without a selected title, as on Android.
      if (this.layoutMode !== "modern") {
        return null;
      }
      for (const row of rows) {
        const first = row.result?.data?.items?.[0];
        if (first) {
          return normalizeHomeRowItem(row, first);
        }
      }
      return null;
    },
    collectHeroCandidates(rows) {
      // The Modern hero follows the focused card and starts from the first one.
      if (this.layoutMode === "modern") {
        return [this.pickHeroItem(rows)].filter(Boolean);
      }
      const selected = selectHeroItems(rows, this.heroOnlyRows, this.layoutPrefs?.heroCatalogKeys, this.heroItemOrder);
      // Android keeps the order between updates only while TMDB enriches the hero.
      this.heroItemOrder = isHeroTmdbEnabled() ? selected.map(({ item }) => String(item.id)) : [];
      return selected.map(({ row, item }) => normalizeHomeRowItem(row, item));
    },
    refreshHeroCandidates() {
      this.heroCandidates = this.collectHeroCandidates(this.rows);
      if (this.layoutMode === "modern") {
        this.heroItem = this.heroItem || this.pickInitialHero();
        return;
      }
      // Android keeps the slide position when the titles change, not the title.
      this.heroIndex = Math.max(0, Math.min(Number(this.heroIndex || 0), this.heroCandidates.length - 1));
      const shown = this.heroCandidates[this.heroIndex] || null;
      if (this.heroItem?.id !== shown?.id) {
        this.heroItem = shown && this.getEnrichedHero(shown);
      }
    },
    getEnrichedHero(hero) {
      const enriched = this.heroEnrichments?.get(heroEnrichmentKey(hero))?.hero;
      return enriched && hero.mdbListRatings ? { ...enriched, mdbListRatings: hero.mdbListRatings } : enriched || hero;
    },
    enrichHeroTitle(hero) {
      if (isCollectionFolderItem(hero) || !isHeroTmdbEnabled()) {
        return Promise.resolve(hero);
      }
      const key = heroEnrichmentKey(hero);
      const enrichments = (this.heroEnrichments = this.heroEnrichments || new Map());
      if (!enrichments.has(key)) {
        const entry = {};
        entry.promise = fetchEnrichedHero(hero).then((enriched) => {
          if (enriched) {
            entry.hero = enriched;
          } else {
            enrichments.delete(key);
          }
          return enriched || hero;
        });
        enrichments.set(key, entry);
      }
      return enrichments.get(key).promise;
    },
    // Android enriches every hero title at once. Here the shown one goes first and the next one
    // follows, so Home does not start seven large requests while its rows are loading.
    async enrichShownHero() {
      const hero = this.heroCandidates[this.heroIndex];
      if (!hero || this.layoutMode === "modern") {
        return;
      }
      const enriched = await this.enrichHeroTitle(hero);
      if (this.heroItem?.id !== hero.id || Router.getCurrent() !== "home") {
        return;
      }
      if (this.heroItem !== enriched) {
        this.heroItem = { ...enriched, mdbListRatings: this.heroItem.mdbListRatings };
        this.applyHeroToDom();
      }
      const next = this.heroCandidates[this.heroIndex + 1] || this.heroCandidates[0];
      if (next && next.id !== hero.id) {
        void this.enrichHeroTitle(next);
      }
    },
    openDetailFromNode(node) {
      if (this.resolveCollectionFolderTargetFromNode(node)) {
        this.openCollectionFolderFromNode(node);
        return;
      }
      const itemId = node.dataset.itemId;
      if (!itemId) {
        return;
      }
      this.rememberReturnFocusForNode(node);
      const itemType = node.dataset.itemType || node.dataset.catalogType || "movie";
      const trailerHandoff = this.getTrailerHandoffForNode(node, { itemId, itemType });
      Router.navigate("detail", {
        itemId,
        itemType,
        fallbackTitle: node.dataset.itemTitle || "Untitled",
        fallbackPoster: node.dataset.posterSrc || "",
        fallbackBackground: node.dataset.backdropSrc || "",
        // Details starts from the colours of the backdrop on screen.
        heroBackdropUrl: String(this.heroItem?.id || "") === itemId ? this.heroItem.background || "" : "",
        addonBaseUrl: node.dataset.addonBaseUrl || "",
        addonId: node.dataset.addonId || "",
        addonName: node.dataset.addonName || "",
        catalogType: node.dataset.catalogType || node.dataset.itemType || "movie",
        ...(trailerHandoff ? { trailerHandoff } : {})
      });
    },
    openCollectionFolderFromNode(node) {
      const target = this.resolveCollectionFolderTargetFromNode(node);
      const collectionId = String(target?.collectionId || "").trim();
      const folderId = String(target?.folderId || "").trim();
      if (!collectionId || !folderId) {
        return;
      }
      this.rememberReturnFocusForNode(node);
      Router.navigate("folderDetail", {
        collectionId,
        folderId,
        collectionTitle: node?.dataset?.collectionTitle || ""
      });
    },
    openCatalogSeeAllFromNode(node) {
      if (!node) {
        return;
      }
      this.rememberReturnFocusForNode(node);
      const seeAllId = String(node.dataset.seeAllId || "");
      const mapped = this.catalogSeeAllMap?.get?.(seeAllId) || null;
      if (mapped) {
        Router.navigate("catalogSeeAll", mapped);
        return;
      }
      Router.navigate("catalogSeeAll", {
        addonBaseUrl: node.dataset.addonBaseUrl || "",
        addonId: node.dataset.addonId || "",
        addonName: node.dataset.addonName || "",
        catalogId: node.dataset.catalogId || "",
        catalogName: node.dataset.catalogName || "",
        type: node.dataset.catalogType || "movie",
        initialItems: [],
        initialHasMore: Object.prototype.hasOwnProperty.call(node.dataset, "catalogHasMore")
          ? node.dataset.catalogHasMore === "true"
          : undefined,
        supportsSkip: node.dataset.catalogSupportsSkip !== "false",
        skipStep: Number(node.dataset.catalogSkipStep || 100)
      });
    }
  };
}
