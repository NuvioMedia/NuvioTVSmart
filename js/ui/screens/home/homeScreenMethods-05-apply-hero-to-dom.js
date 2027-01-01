import { syncClassicFocusGradient } from "./classicFocusGradient.js";
import { heroArtworkBackground } from "./homeArtworkBackground.js";
import { ensureHeroMdbListRatings } from "./homeHeroMdbListLoad.js";
import { registerHomeDomNodes } from "./homeDomUpdate.js";
import { createHeroDescriptionAutoScroller } from "./heroDescriptionAutoScroll.js";
import * as internals from "./homeScreenContext.js";

const HERO_DESCRIPTION_INPUT_QUIET_MS = 1600;
const HERO_DESCRIPTION_SCROLL_POLL_MS = 120;

export function createHomeScreenMethods05() {
  const {
    focusWithoutAutoScroll,
    setLegacySidebarExpanded,
    HOME_LEGACY_HERO_BACKDROP_CROSSFADE_MS,
    HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS,
    escapeHtml,
    animateHeroBackdropSwap,
    animateHeroLogoSwap,
    normalizeHomeRowItem,
    normalizeContinueWatchingItem,
    buildHeroDisplayModel,
    buildModernHeroPresentation,
    renderModernHeroPrimary,
    renderModernHeroSecondary,
    renderMetaTokens,
    buildHeroIndicators
  } = internals;

  return {
    applyHeroToDom() {
      const heroNode = this.container?.querySelector(".home-hero-card");
      if (!heroNode) {
        return;
      }
      const hero = this.heroItem || this.heroCandidates?.[0] || null;
      if (!hero) {
        return;
      }

      const display =
        this.layoutMode === "modern"
          ? buildModernHeroPresentation(hero, this.layoutPrefs)
          : buildHeroDisplayModel(hero, this.layoutMode, this.layoutPrefs);
      if (!display) {
        return;
      }
      // The pending pass already moved the id to the new title, so its class tells.
      const showsNewTitle =
        this.layoutMode === "modern" &&
        (heroNode.dataset.itemId !== String(hero?.id || "") || heroNode.classList.contains("is-hero-meta-enriching"));
      heroNode.dataset.itemId = hero?.id || "";
      heroNode.dataset.itemType = hero?.type || "movie";
      heroNode.dataset.itemTitle = hero?.name || "Untitled";
      heroNode.classList.toggle("is-hero-meta-enriching", Boolean(hero?.heroMetaEnriching));
      heroNode.classList.remove("is-hero-focus-pending");
      const heroCrossfadeMs =
        this.layoutMode === "modern" ? HOME_MODERN_HERO_BACKDROP_CROSSFADE_MS : HOME_LEGACY_HERO_BACKDROP_CROSSFADE_MS;

      const indicators = heroNode.querySelector(".home-hero-indicators");
      if (indicators) {
        indicators.innerHTML = buildHeroIndicators(this.heroCandidates, hero);
      }

      // Android's pending hero scene carries no preview: the previous backdrop,
      // copy and logo stay frozen (and the copy hidden by the enriching class)
      // until the single enriched result arrives. Touching them here would
      // fetch the raw artwork/logo and paint intermediate metadata.
      if (hero?.heroMetaEnriching) {
        if (indicators) {
          registerHomeDomNodes([indicators]);
        }
        return;
      }

      let backdropReady = null;
      const backdrop = heroNode.querySelector(".home-hero-backdrop:not(.home-hero-backdrop-transition-ghost)");
      if (backdrop) {
        const src = display.backdrop || "";
        const artwork = heroArtworkBackground(this);
        if (backdrop instanceof HTMLImageElement) {
          backdropReady = animateHeroBackdropSwap(backdrop, src, display.title || "featured", heroCrossfadeMs, artwork);
        } else if (src) {
          if (typeof document?.createElement === "function" && backdrop.parentNode) {
            const img = document.createElement("img");
            img.className = "home-hero-backdrop";
            img.setAttribute("alt", "");
            img.setAttribute("decoding", "async");
            img.setAttribute("fetchpriority", "high");
            backdrop.parentNode.replaceChild(img, backdrop);
            registerHomeDomNodes([img]);
            backdropReady = animateHeroBackdropSwap(img, src, display.title || "featured", heroCrossfadeMs, artwork);
          } else {
            backdrop.setAttribute("src", src);
            backdrop.setAttribute("alt", "");
            backdrop.classList.remove("placeholder");
          }
        } else {
          backdrop.removeAttribute("src");
          backdrop.classList.add("placeholder");
        }
      }
      if (this.layoutMode === "modern") {
        const settleToken = (this.heroBackdropSettleToken = Number(this.heroBackdropSettleToken || 0) + 1);
        this.heroBackdropSettlePromise = backdropReady
          ? Promise.resolve(backdropReady)
              .catch(() => null)
              .then(
                () =>
                  new Promise((resolve) => {
                    setTimeout(() => {
                      if (Number(this.heroBackdropSettleToken || 0) === settleToken) {
                        this.heroBackdropSettlePromise = null;
                      }
                      resolve();
                    }, heroCrossfadeMs + 50);
                  })
              )
          : null;
      }

      const titleNode = heroNode.querySelector(".home-hero-title-text");
      const titleText = String(display.title || "");
      const hasTitleText = Boolean(titleText.trim());
      if (titleNode) {
        titleNode.textContent = titleText;
        titleNode.classList.toggle("is-hidden", Boolean(display.logo) || !hasTitleText);
      }

      let logoNode = heroNode.querySelector(".home-hero-logo:not(.home-hero-logo-transition-ghost)");
      // Like Android's AsyncImage, the previous title's logo goes at once: it must
      // not stay next to the new text until the new logo has loaded.
      if (logoNode && showsNewTitle && (logoNode.heroLogoSourceUrl || logoNode.getAttribute("src")) !== display.logo) {
        logoNode.remove();
        logoNode = null;
      }
      const brandNode = heroNode.querySelector(".home-hero-brand");
      if (display.logo) {
        if (logoNode) {
          animateHeroLogoSwap(logoNode, display.logo, display.title || "logo", heroCrossfadeMs, backdropReady);
        } else if (brandNode) {
          const insertedLogo = document.createElement("img");
          insertedLogo.className = "home-hero-logo";
          insertedLogo.alt = display.title || "logo";
          insertedLogo.decoding = "async";
          insertedLogo.fetchPriority = "high";
          insertedLogo.hidden = true;
          insertedLogo.style?.setProperty?.("display", "none");
          brandNode.insertBefore(insertedLogo, brandNode.firstChild);
          // The logo belongs to the rendered hero, unlike temporary transition
          // ghosts. Let incremental refreshes reuse or remove it.
          registerHomeDomNodes([insertedLogo]);
          animateHeroLogoSwap(insertedLogo, display.logo, display.title || "logo", heroCrossfadeMs, backdropReady);
        }
      } else if (logoNode) {
        logoNode.remove();
      }

      if (this.layoutMode === "modern") {
        const primaryNode = heroNode.querySelector(".home-modern-hero-meta-line");
        if (primaryNode) {
          primaryNode.innerHTML = renderModernHeroPrimary(display);
          primaryNode.classList.toggle("is-empty", !display.leadingMeta.length && !display.trailingMeta.length && !display.showImdbPrimary);
        }

        const secondaryNode = heroNode.querySelector(".home-modern-hero-secondary");
        if (secondaryNode) {
          secondaryNode.innerHTML = renderModernHeroSecondary(display);
          secondaryNode.classList.toggle(
            "is-empty",
            !display.secondaryHighlightText &&
              !display.badges.length &&
              !display.showImdbSecondary &&
              !display.languageText &&
              !display.mdbListMarkup
          );
        }
      } else {
        const primaryNode = heroNode.querySelector(".home-hero-meta-primary");
        if (primaryNode) {
          primaryNode.innerHTML = renderMetaTokens(display.metaPrimary);
          primaryNode.classList.toggle("is-empty", !display.metaPrimary.length);
        }

        const secondaryNode = heroNode.querySelector(".home-hero-meta-secondary");
        if (secondaryNode) {
          secondaryNode.innerHTML = renderMetaTokens(display.metaSecondary);
          secondaryNode.classList.toggle("is-empty", !display.metaSecondary.length);
        }

        const chipNode = heroNode.querySelector(".home-hero-chip-row");
        if (chipNode) {
          chipNode.innerHTML = display.chips.map((chip) => `<span class="home-hero-chip">${escapeHtml(chip)}</span>`).join("");
          chipNode.classList.toggle("is-empty", !display.chips.length);
        }
      }

      const descriptionNode = heroNode.querySelector(".home-hero-description");
      if (descriptionNode) {
        descriptionNode.textContent = display.description || " ";
        descriptionNode.classList.toggle("is-empty", !display.description);
      }
      const mdbRow = heroNode.querySelector(".home-hero-mdb-ratings");
      if (mdbRow) {
        mdbRow.innerHTML = display.mdbListMarkup || "";
        mdbRow.classList.toggle("is-empty", !display.mdbListMarkup);
      }
      this.scheduleHomeTruncationUpdate({ scope: heroNode });
      this.syncCollectionHeroMedia(hero);

      // These nodes were replaced outside the incremental renderer. Register
      // their new children so the next refresh replaces them instead of appending.
      registerHomeDomNodes(
        Array.from(
          heroNode.querySelectorAll(
            ".home-hero-title-text, .home-modern-hero-meta-line, .home-modern-hero-secondary, .home-hero-meta-primary, .home-hero-meta-secondary, .home-hero-chip-row, .home-hero-description, .home-hero-mdb-ratings, .home-hero-indicators"
          )
        )
      );
      void ensureHeroMdbListRatings.call(this);
      this.applyHeroDescriptionAutoScroll();
    },
    clearHeroDescriptionAutoScrollTimer() {
      if (this.heroDescriptionAutoScrollDelayTimer) {
        clearTimeout(this.heroDescriptionAutoScrollDelayTimer);
        this.heroDescriptionAutoScrollDelayTimer = null;
      }
    },
    getHeroDescriptionAutoScrollDeferMs() {
      if (!(this.isLegacyTvRuntime?.() || this.shouldUseBoundedHomeImageHydration?.())) {
        return 0;
      }
      if (this.isModernHydrationScrollActive?.()) {
        return HERO_DESCRIPTION_SCROLL_POLL_MS;
      }
      const lastInputAt = Number(this.lastHomeInputAt || 0);
      return lastInputAt > 0
        ? Math.min(HERO_DESCRIPTION_INPUT_QUIET_MS, Math.max(0, HERO_DESCRIPTION_INPUT_QUIET_MS - (Date.now() - lastInputAt)))
        : 0;
    },
    applyHeroDescriptionAutoScroll() {
      this.clearHeroDescriptionAutoScrollTimer();
      if (this.heroDescriptionAutoScrollFrame) {
        cancelAnimationFrame(this.heroDescriptionAutoScrollFrame);
        this.heroDescriptionAutoScrollFrame = 0;
      }
      const node = this.container?.querySelector(".home-hero-card .home-hero-description");
      if (!node || !this.layoutPrefs?.heroDescriptionAutoScrollEnabled) {
        this.heroDescriptionAutoScroller?.stop();
        return;
      }
      if (!this.heroDescriptionAutoScroller) {
        this.heroDescriptionAutoScroller = createHeroDescriptionAutoScroller({
          isPaused: () =>
            this.isTrailerPlaying?.() === true ||
            this.pauseOverlayVisible === true ||
            Boolean(this.isModernHydrationScrollActive?.()) ||
            (Number(this.lastHomeInputAt || 0) > 0 && Date.now() - Number(this.lastHomeInputAt || 0) < HERO_DESCRIPTION_INPUT_QUIET_MS),
          onHoldChange: (holding) => {
            this.heroDescriptionScrollHolding = Boolean(holding);
          }
        });
      }
      const scheduleApplyFrame = () => {
        if (!this.container || !node.isConnected || !this.layoutPrefs?.heroDescriptionAutoScrollEnabled) {
          return;
        }
        // Measuring here would force a synchronous layout inside the hero update.
        // Android sizes AutoScrollingText during composition, at frame time.
        this.heroDescriptionAutoScrollFrame = requestAnimationFrame(() => {
          this.heroDescriptionAutoScrollFrame = 0;
          if (!this.container || !node.isConnected) {
            return;
          }
          this.heroDescriptionAutoScroller.apply(node, Boolean(this.layoutPrefs?.heroDescriptionAutoScrollEnabled));
        });
      };
      const deferMs = this.getHeroDescriptionAutoScrollDeferMs();
      if (deferMs > 0) {
        this.heroDescriptionAutoScroller?.stop();
        this.heroDescriptionAutoScrollDelayTimer = setTimeout(() => {
          this.heroDescriptionAutoScrollDelayTimer = null;
          // Re-check after the wait: another key or scroll may still be active.
          this.applyHeroDescriptionAutoScroll();
        }, deferMs);
        return;
      }
      scheduleApplyFrame();
    },
    setSidebarExpanded(expanded) {
      const nextExpanded = Boolean(expanded);
      this.sidebarExpanded = nextExpanded;
      if (this.layoutPrefs?.modernSidebar) {
        return;
      }
      const sidebar = this.container?.querySelector(".home-sidebar");
      const needsTransition = nextExpanded
        ? Boolean(!sidebar?.classList.contains("expanded") || !sidebar?.classList.contains("content-expanded"))
        : Boolean(
            sidebar?.classList.contains("expanded") ||
            sidebar?.classList.contains("opening") ||
            sidebar?.classList.contains("content-expanded")
          );
      if (!needsTransition) {
        return;
      }
      setLegacySidebarExpanded(this.container, nextExpanded);
    },
    isSidebarNode(node) {
      return String(node?.dataset?.navZone || "") === "sidebar";
    },
    isMainNode(node) {
      return String(node?.dataset?.navZone || "") === "main";
    },
    getNodeRowKey(node) {
      if (!node) {
        return "";
      }
      if (node.classList?.contains("home-hero-card")) {
        return "__hero__";
      }
      return String(node.dataset?.navRowKey || node.dataset?.rowKey || node.closest?.("[data-row-key]")?.dataset?.rowKey || "");
    },
    getNavigationTrackNodes() {
      if (this.layoutMode === "grid") {
        return Array.from(this.container?.querySelectorAll("[data-track-row-key]") || []);
      }
      if (
        this.navModel?.domVersion === Number(this.navigationDomVersion || 0) &&
        Array.isArray(this.navModel?.tracks) &&
        this.navModel.tracks.length
      ) {
        return this.navModel.tracks.filter((node) => node?.isConnected);
      }
      return Array.from(this.container?.querySelectorAll("[data-track-row-key]") || []);
    },
    getNavigationRowSection(rowKey = "") {
      const key = String(rowKey || "").trim();
      if (!key) {
        return null;
      }
      const cached =
        this.navModel?.domVersion === Number(this.navigationDomVersion || 0) ? this.navModel?.rowSectionByKey?.get(key) || null : null;
      if (cached?.isConnected) {
        return cached;
      }
      return (
        Array.from(this.container?.querySelectorAll("[data-row-key]") || []).find((node) => String(node.dataset.rowKey || "") === key) ||
        null
      );
    },
    getNavigationRowNodes(rowKey = "") {
      const key = String(rowKey || "").trim();
      if (!key) {
        return [];
      }
      const cached =
        this.navModel?.domVersion === Number(this.navigationDomVersion || 0) ? this.navModel?.rowNodesByRowKey?.get(key) : null;
      if (Array.isArray(cached) && cached.length) {
        return cached.filter((node) => node?.isConnected);
      }
      const rowSection = this.getNavigationRowSection(key);
      const track = rowSection?.querySelector?.(".home-track, .home-grid-track") || null;
      return Array.from(track?.querySelectorAll(".home-content-card.focusable") || []);
    },
    rememberMainRowFocus(node) {
      if (!this.isMainNode(node)) {
        return;
      }
      const rowKey = this.getNodeRowKey(node);
      if (!rowKey || rowKey === "__hero__") {
        return;
      }
      this.lastFocusedItemIndexByRowKey = {
        ...(this.lastFocusedItemIndexByRowKey || {}),
        [rowKey]: Math.max(0, Number(node.dataset?.navCol || 0))
      };
    },
    resolvePreferredNodeForRow(rowNodes = [], fallbackCol = undefined) {
      if (!Array.isArray(rowNodes) || !rowNodes.length) {
        return null;
      }
      // Grid layout splits one catalog into several nav rows that share a row key,
      // so vertical movement keeps the current column there. Classic and Modern
      // rows scroll horizontally and restore their last focused item instead.
      const currentCol = fallbackCol === undefined || fallbackCol === null ? Number.NaN : Number(fallbackCol);
      if (this.layoutMode === "grid" && Number.isFinite(currentCol)) {
        return rowNodes[Math.max(0, Math.min(rowNodes.length - 1, currentCol))] || rowNodes[0];
      }
      const rowKey = this.getNodeRowKey(rowNodes[0]);
      const storedIndex = rowKey ? Number(this.lastFocusedItemIndexByRowKey?.[rowKey]) : Number.NaN;
      const preferredIndex = Number.isFinite(storedIndex) ? storedIndex : 0;
      return rowNodes[Math.max(0, Math.min(rowNodes.length - 1, preferredIndex))] || rowNodes[0];
    },
    focusWithoutAutoScroll(target, { suppressDelegatedFocus = false } = {}) {
      if (suppressDelegatedFocus && target) {
        this.pendingDelegatedFocusTarget = target;
      }
      focusWithoutAutoScroll(target);
    },
    getCurrentFocusedNode() {
      if (this.currentFocusedNode && this.container?.contains(this.currentFocusedNode)) {
        return this.currentFocusedNode;
      }
      const focused = this.container?.querySelector(".focusable.focused") || null;
      this.setCurrentFocusedNode(focused);
      return focused;
    },
    setCurrentFocusedNode(node = null) {
      const next = node instanceof HTMLElement ? node : null;
      if (this.activeCollectionFocusGifNode && this.activeCollectionFocusGifNode !== next) {
        // Android renders the overlay from `isFocused`; every focus move has to
        // drop the previous card's animated overlay, whatever moved the focus.
        this.hydrateCollectionFocusGif(this.activeCollectionFocusGifNode, false);
      }
      this.currentFocusedNode = next;
      this.scheduleModernRowFadeUpdate?.();
    },
    setFocusedNode(target, { suppressDelegatedFocus = false } = {}) {
      if (this.homeHoldFocusLocked) {
        return target instanceof HTMLElement ? target : null;
      }
      const current = this.getCurrentFocusedNode();
      if (current && current !== target && current.isConnected) {
        current.classList.remove("focused");
      }
      if (!(target instanceof HTMLElement)) {
        this.setCurrentFocusedNode(null);
        return null;
      }
      target.classList.add("focused");
      this.setCurrentFocusedNode(target);
      this.focusWithoutAutoScroll(target, { suppressDelegatedFocus });
      this.scheduleHomeLazyImageHydration(target);
      syncClassicFocusGradient(this, target);
      return target;
    },
    markUserInteractionSinceHomePaint() {
      this.hasUserInteractedSinceHomePaint = true;
      this.forceInitialContinueWatchingFocus = false;
      if (this.isRestoringFocusFromBack || this.pendingBackFocusState) {
        this.isRestoringFocusFromBack = false;
        this.clearStoredReturnFocusState();
      }
    },
    getInitialFocusSelector() {
      if (this.layoutMode === "grid") {
        return ".home-main .home-hero-card.focusable, .home-main .home-continue-card.focusable, .home-main .home-grid-track .home-content-card.focusable";
      }
      if (this.layoutMode === "classic") {
        return ".home-main .home-hero-card.focusable, .home-main .home-continue-card.focusable, .home-main .home-poster-card.focusable";
      }
      if (this.layoutMode === "modern") {
        return ".home-main .home-continue-card.focusable, .home-main .home-poster-card.focusable";
      }
      return ".home-main .focusable";
    },
    getNodeHeroSource(node) {
      if (!node) {
        return null;
      }
      if (node.classList.contains("home-hero-card")) {
        return this.heroItem || this.heroCandidates?.[0] || null;
      }
      if (node.dataset.cwIndex != null) {
        return normalizeContinueWatchingItem(
          this.continueWatchingRenderedItems?.[Number(node.dataset.cwIndex)] ||
            this.continueWatchingDisplay?.[Number(node.dataset.cwIndex)] ||
            null
        );
      }
      if (node.dataset.rowIndex != null && node.dataset.itemIndex != null) {
        const row = this.rows?.[Number(node.dataset.rowIndex)] || null;
        const item = row?.result?.data?.items?.[Number(node.dataset.itemIndex)] || null;
        return normalizeHomeRowItem(row, item);
      }
      return null;
    }
  };
}
