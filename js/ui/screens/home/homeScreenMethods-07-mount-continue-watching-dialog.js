import { trackingErrorMessage } from "../../components/trackingErrorMessage.js";
import { getPosterListPickerOptions } from "../../components/posterOptionsMenu.js";
import * as internals from "./homeScreenContext.js";

export function createHomeScreenMethods07() {
  const {
    Router,
    watchedItemsRepository,
    savedLibraryRepository,
    libraryRepository,
    LibrarySourceMode,
    supportsMembershipFor,
    toggleMembershipSelection,
    membershipHasSavedItemForSource,
    isTitleItemWatched,
    NuvioDialog,
    t,
    normalizeCatalogItem
  } = internals;

  const toLibraryItem = (item = {}) => ({
    itemId: item.id,
    imdbId: item.imdbId || item.ids?.imdb || null,
    tmdbId: item.tmdbId || item.ids?.tmdb || null,
    traktId: item.traktId || item.ids?.trakt || null,
    itemType: item.type || "movie",
    title: item.name || item.title || item.id || "Untitled",
    poster: item.poster || null,
    background: item.background || item.backdrop || null,
    description: item.description || "",
    releaseInfo: item.releaseInfo || "",
    imdbRating: item.imdbRating == null ? null : Number(item.imdbRating),
    genres: Array.isArray(item.genres) ? item.genres : []
  });

  // FolderDetailScreen inherits these methods and opens the same hold menu, so the
  // guard checks the screen that started the request, not the "home" route name.
  const isDialogRequestActive = (screen, loadToken, dialogToken) =>
    loadToken === screen.homeLoadToken &&
    dialogToken === screen.homeDialogRequestToken &&
    Boolean(screen.container) &&
    Router.getCurrentScreen?.() === screen;

  return {
    mountContinueWatchingDialog() {
      const item = this.getContinueWatchingMenuItem();
      if (!item) {
        return false;
      }
      this.lockHomeHoldFocus();
      this.destroyHomeHoldDialog();
      const options = this.getContinueWatchingMenuOptions();
      // A pointer hold has no Enter keyup to release the suppression.
      const suppressEnter = !this.continueWatchingMenu?.fromPointer;
      this._homeHoldDialog = new NuvioDialog({
        title: item.title || "Untitled",
        subtitle: t("cw_dialog_subtitle", {}, "Choose what you want to do with this item."),
        widthVw: 37.5,
        suppressEnterUntilKeyUp: suppressEnter,
        buttons: options.map((option, index) => ({
          label: option.label,
          key: option.action,
          onAction: () => {
            this.suppressHoldMenuEnterUntilKeyUp = false;
            this.continueWatchingMenu = {
              ...(this.continueWatchingMenu || {}),
              optionIndex: index
            };
            void this.activateContinueWatchingMenuOption();
          }
        })),
        onDismiss: () => {
          this.suppressHoldMenuEnterUntilKeyUp = false;
          this.dismissContinueWatchingMenu();
        }
      }).mount(document.body);
      this.suppressHoldMenuEnterUntilKeyUp = suppressEnter;
      this.scheduleHoldMenuScrollRestore();
      return true;
    },
    mountPosterHoldDialog() {
      const item = this.getPosterHoldMenuItem();
      if (!item?.id) {
        return false;
      }
      this.lockHomeHoldFocus();
      this.destroyHomeHoldDialog();
      const options = this.getPosterHoldMenuOptions();
      const suppressEnter = !this.posterHoldMenu?.fromPointer;
      this._homeHoldDialog = new NuvioDialog({
        title: item.name || "Untitled",
        subtitle: t("home_poster_dialog_subtitle", {}, "Title actions"),
        widthVw: 37.5,
        suppressEnterUntilKeyUp: suppressEnter,
        buttons: options.map((option, index) => ({
          label: option.label,
          key: option.action,
          onAction: () => {
            this.suppressHoldMenuEnterUntilKeyUp = false;
            this.posterHoldMenu = {
              ...(this.posterHoldMenu || {}),
              optionIndex: index
            };
            void this.activatePosterHoldMenuOption();
          }
        })),
        onDismiss: () => {
          this.suppressHoldMenuEnterUntilKeyUp = false;
          this.dismissPosterHoldMenu();
        }
      }).mount(document.body);
      this.suppressHoldMenuEnterUntilKeyUp = suppressEnter;
      this.scheduleHoldMenuScrollRestore();
      return true;
    },
    getPosterListPickerOptions() {
      // One builder for Home and the poster options menu, as Android shares one picker.
      return getPosterListPickerOptions(this.posterListPicker);
    },
    mountPosterListPickerDialog() {
      if (!this.posterListPicker) {
        return false;
      }
      this.lockHomeHoldFocus();
      this.destroyHomeHoldDialog();
      const item = this.posterListPicker.item || {};
      this._homeHoldDialog = new NuvioDialog({
        title: item.name || item.title || item.id || "Untitled",
        subtitle: t("detail_lists_subtitle", {}, "Choose which lists should include this title"),
        error: this.posterListPicker.error || null,
        widthVw: 52,
        buttons: this.getPosterListPickerOptions().map((option) => ({
          label: option.label,
          key: option.action,
          selected: option.selected,
          className: option.className,
          checkPlacement: option.checkPlacement,
          onAction: () => {
            void this.activatePosterListPickerOption(option.action);
          }
        })),
        panelClassName: "poster-list-picker-dialog-panel",
        actionsClassName: "poster-list-picker-actions",
        endKeyFocusesLast: true,
        onDismiss: () => {
          this.suppressHoldMenuEnterUntilKeyUp = false;
          this._homeHoldDialog = null;
          this.posterListPicker = null;
          this.restorePosterHoldMenuFocus();
          this.holdMenuScrollState = null;
        }
      }).mount(document.body);
      this.scheduleHoldMenuScrollRestore();
      return true;
    },
    async openPosterListPicker(item) {
      if (!item?.id) {
        return false;
      }
      const loadToken = this.homeLoadToken;
      const dialogToken = (this.homeDialogRequestToken = (this.homeDialogRequestToken || 0) + 1);
      const hasMembershipTabs = typeof libraryRepository.getMembershipListTabs === "function";
      // Start the fallback request immediately so overlapping opens cancel each other.
      const fallbackTabsPromise = hasMembershipTabs ? null : libraryRepository.getListTabs().catch(() => []);
      const sourceMode = await libraryRepository.getSourceMode().catch(() => LibrarySourceMode.LOCAL);
      const tabs = hasMembershipTabs
        ? await libraryRepository
            .getMembershipListTabs({ sourceMode, wait: false })
            .catch(() => libraryRepository.getListTabs({ sourceMode }).catch(() => []))
        : await fallbackTabsPromise;
      if (!isDialogRequestActive(this, loadToken, dialogToken)) {
        return false;
      }
      const contentType = item.type || "movie";
      const filteredTabs = (Array.isArray(tabs) ? tabs : []).filter((tab) => supportsMembershipFor(tab, contentType));
      const resolvedTabs = filteredTabs.length
        ? filteredTabs
        : [{ key: "local", title: t("detail.library", {}, "Library"), type: "local" }];
      const libraryItem = toLibraryItem(item);
      const snapshot = await libraryRepository
        .getMembershipSnapshot(libraryItem, { sourceMode, wait: false })
        .catch(() => ({ listMembership: {} }));
      if (!isDialogRequestActive(this, loadToken, dialogToken)) {
        return false;
      }
      if (this.posterHoldMenu) {
        this.pendingPosterHoldFocus = {
          rowIndex: Number(this.posterHoldMenu.rowIndex || 0),
          index: Number(this.posterHoldMenu.index || 0),
          rowKey: String(this.posterHoldMenu.rowKey || ""),
          itemId: String(this.posterHoldMenu.item?.id || "")
        };
      }
      this.posterHoldMenu = null;
      const membership = Object.fromEntries(resolvedTabs.map((tab) => [tab.key, Boolean(snapshot?.listMembership?.[tab.key])]));
      this.posterListPicker = {
        item: libraryItem,
        sourceMode,
        tabs: resolvedTabs,
        membership,
        initialMembership: membership,
        error: ""
      };
      return this.mountPosterListPickerDialog();
    },
    async activatePosterListPickerOption(action) {
      if (!this.posterListPicker) {
        return false;
      }
      const normalizedAction = String(action || "");
      if (normalizedAction.startsWith("toggleLibraryList:")) {
        const key = normalizedAction.slice("toggleLibraryList:".length);
        const toggled = toggleMembershipSelection(this.posterListPicker.tabs, this.posterListPicker.membership, key);
        this.posterListPicker.membership = toggled.membership;
        const wasDestructive = Boolean(this.posterListPicker.destructiveRemovalRequired);
        this.posterListPicker.destructiveRemovalRequired = false;
        if (wasDestructive) {
          this.mountPosterListPickerDialog();
        } else {
          // Update the checks in place: a remount would move focus back to the first list.
          this.posterListPicker.tabs.forEach((tab) => {
            this._homeHoldDialog?.setButtonSelected?.(`toggleLibraryList:${tab.key}`, Boolean(this.posterListPicker.membership[tab.key]));
          });
        }
        return true;
      }
      if (normalizedAction === "saveLibraryLists" || normalizedAction === "confirmDestructiveSimklRemoval") {
        try {
          await libraryRepository.applyMembershipChanges(
            this.posterListPicker.item,
            {
              desiredMembership: this.posterListPicker.membership || {},
              initialMembership: this.posterListPicker.initialMembership
            },
            {
              destructiveRemovalConfirmed: normalizedAction === "confirmDestructiveSimklRemoval",
              sourceMode: this.posterListPicker.sourceMode
            }
          );
          this.posterListPicker = null;
          this.destroyHomeHoldDialog();
          this.restorePosterHoldMenuFocus();
          this.holdMenuScrollState = null;
        } catch (error) {
          console.warn("Failed to update library lists", error);
          this.posterListPicker.destructiveRemovalRequired = error?.code === "SIMKL_DESTRUCTIVE_REMOVAL_REQUIRED";
          this.posterListPicker.error = this.posterListPicker.destructiveRemovalRequired
            ? "Removing this status will also clear watched history or a rating on Simkl. Confirm only if that is intended."
            : trackingErrorMessage(error, null) || t("detail_lists_save_failed", {}, "Could not save list changes.");
          this.mountPosterListPickerDialog();
        }
        return true;
      }
      return false;
    },
    getPosterItemFromNode(node) {
      if (!node?.matches?.(".home-poster-card.focusable")) {
        return null;
      }
      if (this.resolveCollectionFolderTargetFromNode(node)) {
        return null;
      }
      return normalizeCatalogItem(
        {
          id: node.dataset.itemId || "",
          type: node.dataset.itemType || "movie",
          name: node.dataset.itemTitle || "Untitled",
          poster: node.dataset.posterSrc || null,
          background: node.dataset.backdropSrc || null,
          backdrop: node.dataset.backdropSrc || null,
          logo: node.dataset.logoSrc || null,
          addonBaseUrl: node.dataset.addonBaseUrl || "",
          addonId: node.dataset.addonId || "",
          addonName: node.dataset.addonName || "",
          catalogType: node.dataset.catalogType || node.dataset.itemType || "movie"
        },
        node.dataset.itemType || "movie"
      );
    },
    async openPosterHoldMenu(node, fromPointer = false) {
      const item = this.getPosterItemFromNode(node);
      if (!item?.id) {
        return false;
      }
      const loadToken = this.homeLoadToken;
      const dialogToken = (this.homeDialogRequestToken = (this.homeDialogRequestToken || 0) + 1);
      this.cancelPendingContinueWatchingEnter();
      this.cancelPendingContinueWatchingHold();
      this.continueWatchingMenu = null;
      this.holdMenuScrollState = this.captureHoldMenuScrollState();
      const [repositoryWatched, librarySourceMode] = await Promise.all([
        watchedItemsRepository.isWatched(item.id, { contentType: item.type || "movie" }).catch(() => false),
        libraryRepository.getSourceMode().catch(() => LibrarySourceMode.LOCAL)
      ]);
      let isSaved = false;
      if (librarySourceMode === LibrarySourceMode.LOCAL) {
        isSaved = await savedLibraryRepository.isSaved(item.id).catch(() => false);
      } else {
        const membership = await libraryRepository
          .getMembershipSnapshot(toLibraryItem(item), { sourceMode: librarySourceMode })
          .then((snapshot) => snapshot?.listMembership || {})
          .catch(() => ({}));
        isSaved =
          typeof membershipHasSavedItemForSource === "function"
            ? membershipHasSavedItemForSource(membership, librarySourceMode)
            : Object.entries(membership).some(([key, selected]) => selected === true && !String(key).startsWith("local:status:"));
      }
      if (!isDialogRequestActive(this, loadToken, dialogToken)) {
        return false;
      }
      const isWatched = isTitleItemWatched(item, this.watchedTitleIds) || Boolean(repositoryWatched);
      this.posterHoldMenu = {
        item,
        index: Number(node?.dataset?.itemIndex || 0),
        rowIndex: Number(node?.dataset?.rowIndex || 0),
        rowKey: this.getNodeRowKey(node),
        optionIndex: 0,
        isSaved: Boolean(isSaved),
        isWatched: Boolean(isWatched),
        librarySourceMode,
        fromPointer
      };
      return this.mountPosterHoldDialog();
    },
    closePosterHoldMenu() {
      this.homeDialogRequestToken = (this.homeDialogRequestToken || 0) + 1;
      this.suppressHoldMenuEnterUntilKeyUp = false;
      if (!this.posterHoldMenu) {
        return false;
      }
      this.pendingPosterHoldFocus = {
        rowIndex: Number(this.posterHoldMenu.rowIndex || 0),
        index: Number(this.posterHoldMenu.index || 0),
        rowKey: String(this.posterHoldMenu.rowKey || ""),
        itemId: String(this.posterHoldMenu.item?.id || "")
      };
      this.posterHoldMenu = null;
      this.destroyHomeHoldDialog();
      this.restorePosterHoldMenuFocus();
      this.holdMenuScrollState = null;
      return true;
    },
    openContinueWatchingMenu(node, fromPointer = false) {
      const item = this.getContinueWatchingItemFromNode(node);
      if (!item?.contentId) {
        return false;
      }
      this.homeDialogRequestToken = (this.homeDialogRequestToken || 0) + 1;
      this.cancelPendingContinueWatchingEnter();
      this.posterHoldMenu = null;
      this.holdMenuScrollState = this.captureHoldMenuScrollState();
      this.continueWatchingMenu = {
        contentId: item.contentId,
        videoId: item.videoId || "",
        index: Number(node?.dataset?.navCol || 0),
        rowKey: this.getNodeRowKey(node) || "continue_watching",
        optionIndex: 0,
        item,
        fromPointer
      };
      return this.mountContinueWatchingDialog();
    },
    closeContinueWatchingMenu() {
      this.suppressHoldMenuEnterUntilKeyUp = false;
      if (!this.continueWatchingMenu) {
        return false;
      }
      this.pendingContinueWatchingFocusIndex = Math.max(0, Number(this.continueWatchingMenu.index || 0));
      this.pendingContinueWatchingFocusRowKey = String(this.continueWatchingMenu.rowKey || "continue_watching");
      this.continueWatchingMenu = null;
      this.destroyHomeHoldDialog();
      this.restoreContinueWatchingMenuFocus();
      this.holdMenuScrollState = null;
      return true;
    },
    isPosterHoldTarget(node) {
      return (
        Boolean(node?.matches?.(".home-poster-card.focusable")) &&
        !this.resolveCollectionFolderTargetFromNode(node) &&
        String(node?.dataset?.action || "") === "openDetail"
      );
    },
    isHomeHoldTarget(node) {
      return this.isContinueWatchingHoldTarget(node) || this.isPosterHoldTarget(node);
    }
  };
}
