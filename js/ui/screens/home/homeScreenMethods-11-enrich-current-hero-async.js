import { MdbListSettingsStore } from "../../../data/local/mdbListSettingsStore.js";
import {
  isKnownUnrescalableHomeArtwork,
  releaseHomeArtwork,
  rescaleHomeArtwork,
  shouldQueueRescale,
  shouldRescaleHomeArtwork
} from "../../images/tvPosterRescaler.js";
import { getTvArtworkPixelRatio } from "../../../platform/tvRuntimePerformance.js";
import * as internals from "./homeScreenContext.js";

// The focused overlay is hydrated from several paths (focus change, poster
// flow, route restore), and each one would start its own request. One entry per
// <img> keeps the rescaled url's reference count matched to the single element
// painting it.
const focusGifRequests = new WeakMap();

export function createHomeScreenMethods11() {
  const {
    Router,
    TmdbSettingsStore,
    metaRepository,
    mdbListRepository,
    shouldPreserveHomeRuntimeText,
    firstNonEmpty,
    resolveImdbRating,
    parseRuntimeMinutes,
    normalizeCollectionFolderItem,
    withTimeout,
    fetchModernHeroTmdbEnrichment,
    buildHeroIdentity,
    normalizeHomeRowItem,
    shouldEnrichModernHero,
    buildModernHeroPresentation,
    preloadHeroLogo,
    heroArtworkBackground
  } = internals;

  const fetchHeroImdbRating = (hero, itemId, itemType) =>
    withTimeout(
      MdbListSettingsStore.get().showOnHero
        ? mdbListRepository.getRatingsForMeta(hero, itemId, itemType).then((result) => result?.ratings?.imdb ?? null)
        : mdbListRepository.getImdbRatingForItem(itemId, itemType),
      3500,
      null
    ).catch(() => null);

  // Android merges the external meta first and TMDB on top.
  const buildEnrichedHero = (sourceHero, meta, tmdbEnrichment, mdbImdbRating) => {
    const enrichedImdb = meta ? resolveImdbRating(meta) : null;
    const settings = TmdbSettingsStore.get();
    const enrichedRuntime = parseRuntimeMinutes(meta?.runtimeMinutes ?? meta?.runtime);
    const runtimePatch = {
      ...(enrichedRuntime > 0 ? { runtimeMinutes: enrichedRuntime } : {}),
      ...(shouldPreserveHomeRuntimeText(meta?.runtime) ? { runtime: meta.runtime } : {})
    };
    const tmdbRuntime = parseRuntimeMinutes(tmdbEnrichment?.runtimeMinutes ?? tmdbEnrichment?.runtime);
    const tmdbPatch = tmdbEnrichment
      ? {
          ...(settings.useBasicInfo && tmdbEnrichment.localizedTitle ? { name: tmdbEnrichment.localizedTitle } : {}),
          ...(settings.useBasicInfo && tmdbEnrichment.description ? { description: tmdbEnrichment.description } : {}),
          ...(settings.useBasicInfo && Array.isArray(tmdbEnrichment.genres) && tmdbEnrichment.genres.length
            ? { genres: tmdbEnrichment.genres }
            : {}),
          ...(settings.useArtwork && tmdbEnrichment.backdrop ? { background: tmdbEnrichment.backdrop } : {}),
          ...(settings.useArtwork && tmdbEnrichment.logo ? { logo: tmdbEnrichment.logo } : {}),
          ...(settings.useDetails && tmdbRuntime > 0 ? { runtimeMinutes: tmdbRuntime } : {}),
          ...(settings.useDetails && tmdbEnrichment.ageRating ? { ageRating: tmdbEnrichment.ageRating } : {}),
          ...(settings.useDetails && tmdbEnrichment.status ? { status: tmdbEnrichment.status } : {})
        }
      : {};
    return {
      ...sourceHero,
      heroMetaEnriched: Boolean(meta || tmdbEnrichment),
      heroMetaEnriching: false,
      ...(mdbImdbRating != null ? { imdbRating: Number(mdbImdbRating) } : enrichedImdb != null ? { imdbRating: enrichedImdb } : {}),
      ...(meta ? runtimePatch : {}),
      ...(meta?.released ? { released: meta.released } : {}),
      ...(meta?.releaseInfo ? { releaseInfo: meta.releaseInfo } : {}),
      ...(Array.isArray(meta?.genres) && meta.genres.length ? { genres: meta.genres } : {}),
      ...(meta?.localizedName ? { name: meta.localizedName } : {}),
      ...(meta?.description ? { description: meta.description } : {}),
      ...(meta?.logo ? { logo: meta.logo } : {}),
      ...(meta?.background ? { background: meta.background } : {}),
      ...(meta?.status ? { status: meta.status } : {}),
      ...(meta?.ageRating ? { ageRating: meta.ageRating } : {}),
      ...(meta?.language ? { language: meta.language } : {}),
      ...(meta?.country ? { country: meta.country } : {}),
      ...tmdbPatch
    };
  };

  return {
    async enrichCurrentHeroAsync(hero, focusToken = Number(this.heroFocusToken || 0), options = {}) {
      if (!hero || !hero.id || hero.heroSource === "continueWatching" || hero.heroSource === "collection") {
        return;
      }
      const itemId = String(hero.id);
      const itemType = String(hero.type || hero.apiType || "movie");
      const heroIdentity = buildHeroIdentity(hero);
      const deferCommit = Boolean(options?.deferCommit);
      const token = (this.heroEnrichmentToken = Number(this.heroEnrichmentToken || 0) + 1);
      const canCommitHero = () => {
        if (Number(this.heroEnrichmentToken) !== token) {
          return false;
        }
        if (Number(this.heroFocusToken || 0) !== Number(focusToken || 0)) {
          return false;
        }
        if (!deferCommit) {
          return String(this.heroItem?.id || "") === itemId;
        }
        if (Router.getCurrent() !== String(options?.routeName || "home")) {
          return false;
        }
        const focusedHero = this.getNodeHeroSource(this.getCurrentFocusedNode());
        return buildHeroIdentity(focusedHero) === heroIdentity;
      };
      let settledMdbImdbRating = null;
      let mdbImdbRatingSettled = false;
      let heroCommitStarted = false;
      // The text shows as soon as the metadata settles: applyHeroToDom swaps the
      // backdrop and the logo once each has loaded, like Android's AsyncImage.
      const commitHero = (resolvedHero, { merge = false } = {}) => {
        if (!canCommitHero()) {
          return false;
        }
        this.heroItem = resolvedHero;
        const matchedIndex = (this.heroCandidates || []).findIndex((item) => String(item?.id || "") === itemId);
        if (matchedIndex >= 0) {
          this.heroIndex = matchedIndex;
        }
        if (merge) {
          this.mergeHeroIntoCatalogState(itemId, resolvedHero);
        }
        this.applyHeroToDom();
        return true;
      };
      const mdbImdbRatingPromise = fetchHeroImdbRating(hero, itemId, itemType);
      // A slow rating request must not hold the artwork/meta commit: the hero
      // paints as soon as TMDB/addon metadata resolves, and the rating is
      // patched in afterwards.
      void mdbImdbRatingPromise
        .then((rating) => {
          settledMdbImdbRating = rating == null ? null : Number(rating);
          mdbImdbRatingSettled = true;
          if (settledMdbImdbRating == null || !heroCommitStarted || !canCommitHero()) {
            return null;
          }
          const currentHero = this.heroItem;
          if (String(currentHero?.id || "") !== itemId || Number(currentHero.imdbRating) === settledMdbImdbRating) {
            return null;
          }
          return commitHero({ ...currentHero, imdbRating: settledMdbImdbRating }, { merge: true });
        })
        .catch(() => {});
      const commitFallbackHero = () => {
        if (!canCommitHero()) {
          return false;
        }
        heroCommitStarted = true;
        const mdbImdbRating = mdbImdbRatingSettled ? settledMdbImdbRating : null;
        // A reloaded row carries raw data: a failed request must not undo what the hero already got.
        const keepsEnriched = Boolean(this.heroItem?.heroMetaEnriched) && buildHeroIdentity(this.heroItem) === heroIdentity;
        const fallbackHero = {
          ...(deferCommit && !keepsEnriched ? hero : this.heroItem),
          heroMetaEnriched: keepsEnriched,
          heroMetaEnriching: false,
          ...(mdbImdbRating != null ? { imdbRating: Number(mdbImdbRating) } : {})
        };
        return commitHero(fallbackHero, { merge: mdbImdbRating != null });
      };
      const commitMetadataResult = (result, tmdbEnrichment = null) => {
        const meta = result?.status === "success" && result.data ? result.data : null;
        if ((!meta && !tmdbEnrichment) || !canCommitHero()) {
          return false;
        }
        heroCommitStarted = true;
        const mdbImdbRating = mdbImdbRatingSettled ? settledMdbImdbRating : null;
        const sourceHero =
          tmdbEnrichment && String(this.heroItem?.id || "") === itemId ? this.heroItem : deferCommit ? hero : this.heroItem;
        return commitHero(buildEnrichedHero(sourceHero, meta, tmdbEnrichment, mdbImdbRating), { merge: true });
      };
      // Android's focus pipeline awaits both the TMDB and external meta result
      // before merging them (external base, TMDB on top) and publishing once.
      // Publishing external metadata alone while TMDB is still pending reveals
      // the raw/catalog-language hero, then swaps it for the localized one.
      const [tmdbEnrichment, result] = await (options?.loadMetadata?.(hero) || this.fetchHeroMetadata(hero, itemType, { focused: true }));
      if (!canCommitHero()) {
        return;
      }
      if (!tmdbEnrichment && (!result || result.status !== "success" || !result.data)) {
        commitFallbackHero();
        return;
      }
      commitMetadataResult(result, tmdbEnrichment);
    },
    // The addon may take longer for a title nobody is waiting for.
    fetchHeroMetadata(hero, itemType, { focused = false, tmdb = true } = {}) {
      const metadataPromise = metaRepository
        .getMetaFromAllAddons(itemType, String(hero.id), hero.addonBaseUrl)
        .then((result) => {
          if (result?.status !== "source-sufficient") {
            return result;
          }
          // Android keeps the list data when its own addon would answer, and
          // still fetches the full details in the background for Details.
          void metaRepository.getMetaFromAllAddons(itemType, String(hero.id)).catch(() => null);
          return { status: "success", data: {} };
        })
        .catch(() => null);
      return Promise.all([
        tmdb ? fetchModernHeroTmdbEnrichment(hero, itemType) : null,
        focused ? withTimeout(metadataPromise, 4000, null) : metadataPromise
      ]);
    },
    // Android's preloadAdjacentItem: enrich the neighbour of the settled title so
    // its details are already there when the focus reaches it. One title per
    // settled focus: prefer the direction of travel, then try the other side.
    // Once the active backdrop crossfade settles, warm only that neighbour's
    // logo and small TMDB palette caches; its full-size backdrop stays untouched.
    async preloadAdjacentHero(node) {
      if (node?.dataset?.rowIndex == null || node.dataset.itemIndex == null) {
        return;
      }
      const rowIndex = Number(node.dataset.rowIndex);
      const itemIndex = Number(node.dataset.itemIndex);
      const readHero = (index) => {
        const row = this.rows?.[rowIndex] || null;
        return normalizeHomeRowItem(row, row?.result?.data?.items?.[index] || null);
      };
      const loadToken = this.homeLoadToken;
      const focusToken = Number(this.heroFocusToken || 0);
      const warmAdjacentMedia = async (targetHero, targetIndex) => {
        if (!targetHero?.id || (!preloadHeroLogo && !heroArtworkBackground)) {
          return;
        }
        const settlePromise = this.heroBackdropSettlePromise;
        if (settlePromise) {
          await Promise.resolve(settlePromise).catch(() => null);
        }
        if (
          this.homeLoadToken !== loadToken ||
          Number(this.heroFocusToken || 0) !== focusToken ||
          buildHeroIdentity(readHero(targetIndex)) !== buildHeroIdentity(targetHero)
        ) {
          return;
        }
        const display = buildModernHeroPresentation?.(targetHero, this.layoutPrefs);
        if (!display) {
          return;
        }
        // Only warm palettes for TMDB URLs that smallArtworkUrl() shrinks to w300.
        if (display.backdrop && /^(?:https?:)?\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//i.test(display.backdrop)) {
          void heroArtworkBackground?.(this)?.load?.(display.backdrop, null);
        }
        if (display.logo) {
          void preloadHeroLogo?.(display.logo);
        }
      };
      const order = this.lastModernHeroDirection === "left" ? [itemIndex - 1, itemIndex + 1] : [itemIndex + 1, itemIndex - 1];
      const mediaIndex = order.find((index) => Boolean(readHero(index)?.id));
      const adjacentIndex = order.find((index) => {
        const candidate = readHero(index);
        return Boolean(candidate?.id) && shouldEnrichModernHero(candidate);
      });
      if (mediaIndex != null && mediaIndex !== adjacentIndex) {
        void warmAdjacentMedia(readHero(mediaIndex), mediaIndex);
      }
      if (adjacentIndex == null) {
        return;
      }
      const hero = readHero(adjacentIndex);
      const itemType = String(hero.type || hero.apiType || "movie");
      const [[tmdbEnrichment, result], mdbImdbRating] = await Promise.all([
        this.fetchHeroMetadata(hero, itemType),
        fetchHeroImdbRating(hero, hero.id, itemType)
      ]);
      const meta = result?.status === "success" && result.data ? result.data : null;
      const latestHero = readHero(adjacentIndex);
      if (
        (!meta && !tmdbEnrichment) ||
        this.homeLoadToken !== loadToken ||
        buildHeroIdentity(latestHero) !== buildHeroIdentity(hero) ||
        !shouldEnrichModernHero(latestHero)
      ) {
        return;
      }
      const mergedHero = buildEnrichedHero(latestHero, meta, tmdbEnrichment, mdbImdbRating);
      this.mergeHeroIntoCatalogState(hero.id, mergedHero);
      if (mediaIndex === adjacentIndex) {
        void warmAdjacentMedia(mergedHero, adjacentIndex);
      }
    },
    mergeHeroIntoCatalogState(itemId, mergedHero) {
      this.heroCandidates = (this.heroCandidates || []).map((item) => {
        return String(item?.id || "") === itemId ? { ...item, ...mergedHero } : item;
      });
      this.rows = (this.rows || []).map((row) => {
        const items = row?.result?.data?.items;
        if (!Array.isArray(items)) {
          return row;
        }
        const nextItems = items.map((item) => (String(item?.id || "") === itemId ? { ...item, ...mergedHero } : item));
        return {
          ...row,
          result: {
            ...row.result,
            data: {
              ...(row.result?.data || {}),
              items: nextItems
            }
          }
        };
      });
    },
    // Android expands focused posters in Modern and Classic (ContentCard); Grid never expands.
    isExpandablePosterNode(node) {
      return (this.layoutMode === "modern" || this.layoutMode === "classic") && Boolean(node?.classList?.contains("home-poster-card"));
    },
    resolveCollectionFolderTargetFromNode(node) {
      if (!(node instanceof HTMLElement)) {
        return null;
      }
      const directCollectionId = String(node.dataset.collectionId || "").trim();
      const directFolderId = String(node.dataset.folderId || "").trim();
      if (directCollectionId && directFolderId) {
        return {
          collectionId: directCollectionId,
          folderId: directFolderId
        };
      }

      const itemId = String(node.dataset.itemId || "").trim();
      const itemType = String(node.dataset.itemType || "")
        .trim()
        .toLowerCase();
      const encodedMatch = itemType === "collection_folder" ? itemId.match(/^collection:([^:]+):(.+)$/i) : null;
      if (encodedMatch?.[1] && encodedMatch?.[2]) {
        return {
          collectionId: encodedMatch[1],
          folderId: encodedMatch[2]
        };
      }

      const rowIndex = Number(node.dataset.rowIndex || -1);
      const itemIndex = Number(node.dataset.itemIndex || -1);
      if (!Number.isFinite(rowIndex) || rowIndex < 0 || !Number.isFinite(itemIndex) || itemIndex < 0) {
        return null;
      }
      const row = this.rows?.[rowIndex] || null;
      if (row?.rowKind !== "collection") {
        return null;
      }
      const item = row?.result?.data?.items?.[itemIndex] || null;
      const normalized = normalizeCollectionFolderItem(item, row.collection || null);
      if (!normalized?.collectionId || !normalized?.folderId) {
        return null;
      }
      return {
        collectionId: normalized.collectionId,
        folderId: normalized.folderId
      };
    },
    isCollectionFolderNode(node) {
      return Boolean(this.resolveCollectionFolderTargetFromNode(node));
    },
    shouldPreserveCollectionHeroMedia(node) {
      if (!this.isCollectionFolderNode(node)) {
        return false;
      }
      return Boolean(firstNonEmpty(this.getNodeHeroSource(node)?.heroVideoUrl));
    },
    hydrateCollectionFocusGif(node, active = false) {
      if (active && this?.activeCollectionFocusGifNode && this.activeCollectionFocusGifNode !== node) {
        this.hydrateCollectionFocusGif?.(this.activeCollectionFocusGifNode, false);
      }
      const gifNode = node?.querySelector?.(".home-poster-focus-gif") || null;
      if (!(gifNode instanceof HTMLImageElement)) {
        if (!active && this && this.activeCollectionFocusGifNode === node) {
          this.activeCollectionFocusGifNode = null;
        }
        return;
      }
      if (active) {
        if (this) {
          this.activeCollectionFocusGifNode = node;
        }
        const src = String(gifNode.dataset.src || gifNode.getAttribute("src") || "").trim();
        if (!src) {
          return;
        }
        const markLoaded = () => {
          if (gifNode.isConnected && node.classList.contains("is-focus-gif-active")) {
            node.classList.add("is-focus-gif-loaded");
          }
        };
        const clearLoaded = () => {
          node.classList.remove("is-focus-gif-loaded");
        };
        const bindLoadedState = () => {
          gifNode.onload = markLoaded;
          gifNode.onerror = clearLoaded;
        };
        const syncLoadedState = () => {
          bindLoadedState();
          if (gifNode.complete) {
            if (Number(gifNode.naturalWidth || 0) > 0) {
              markLoaded();
            } else {
              clearLoaded();
            }
          } else {
            clearLoaded();
          }
        };
        if (gifNode.getAttribute("src")) {
          node.classList.add("is-focus-gif-active");
          syncLoadedState();
          return;
        }
        const pending = focusGifRequests.get(gifNode);
        if (pending?.src === src) {
          return;
        }
        // Android fades the static cover out only after the overlay load succeeds.
        const paint = (value) => {
          node.classList.add("is-focus-gif-active");
          node.classList.remove("is-focus-gif-loaded");
          bindLoadedState();
          gifNode.setAttribute("src", value);
          if (gifNode.complete && Number(gifNode.naturalWidth || 0) > 0) {
            markLoaded();
          }
        };
        // Android bounds every focus overlay decode to the card pixels
        // (Coil `.size(requestWidthPx, requestHeightPx)`). An <img> always
        // decodes at natural size, so a static high-resolution overlay costs
        // the full bitmap even when the card paints a few hundred pixels.
        // Animated assets are refused by the rescaler and paint immediately.
        if (
          shouldRescaleHomeArtwork() &&
          shouldQueueRescale(src, { width: 1, height: 1, fit: "fill" }) &&
          !isKnownUnrescalableHomeArtwork(src)
        ) {
          // `.home-collection-card .home-poster-focus-gif` is object-fit: fill
          // in every layout, so the card box is exactly what Android decodes.
          const rect = gifNode.getBoundingClientRect();
          const ratio = getTvArtworkPixelRatio();
          const width = Math.round(rect.width * ratio);
          const height = Math.round(rect.height * ratio);
          if (width > 0 && height > 0) {
            const request = { src };
            const isStale = () => !gifNode.isConnected || gifNode.dataset.src !== src || !node.classList.contains("focused");
            focusGifRequests.set(gifNode, request);
            rescaleHomeArtwork(src, { width, height, fit: "fill", priority: 0, isStale }).then((objectUrl) => {
              if (focusGifRequests.get(gifNode) === request) {
                focusGifRequests.delete(gifNode);
              }
              // The card blurred while the worker ran: hand the url back
              // instead of decoding it into an overlay nobody sees.
              if (!objectUrl) {
                if (!isStale()) {
                  paint(src);
                }
                return;
              }
              if (isStale()) {
                releaseHomeArtwork(objectUrl);
                return;
              }
              paint(objectUrl);
            });
            return;
          }
        }
        paint(src);
        return;
      }
      node.classList.remove("is-focus-gif-active");
      node.classList.remove("is-focus-gif-loaded");
      gifNode.onload = null;
      gifNode.onerror = null;
      if (this && this.activeCollectionFocusGifNode === node) {
        this.activeCollectionFocusGifNode = null;
      }
      // Match Android's focused-only GIF lifecycle: hiding the overlay is not
      // enough on TV browsers because an <img> with src keeps decoding/animating.
      // Preserve data-src so the asset can be loaded again on the next focus.
      const painted = String(gifNode.getAttribute("src") || "");
      gifNode.removeAttribute("src");
      // A rescaled overlay paints a pooled blob url; keep its reference counted
      // so the pool can reclaim the slot. Original urls are a no-op.
      releaseHomeArtwork(painted);
    },
    syncFocusedCollectionCardState() {
      const focused = this.getCurrentFocusedNode();
      const focusedCollection = focused?.classList?.contains("home-collection-card") ? focused : null;
      if (
        this.activeCollectionFocusGifNode &&
        this.activeCollectionFocusGifNode !== focusedCollection &&
        this.activeCollectionFocusGifNode.isConnected
      ) {
        this.hydrateCollectionFocusGif(this.activeCollectionFocusGifNode, false);
      }
      if (focusedCollection) {
        this.hydrateCollectionFocusGif(focusedCollection, true);
        this.activeCollectionFocusGifNode = focusedCollection;
      } else {
        this.activeCollectionFocusGifNode = null;
      }
    }
  };
}
