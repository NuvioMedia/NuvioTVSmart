import { trackingErrorMessage } from "./trackingErrorMessage.js";
import { I18n } from "../../i18n/index.js";
import { savedLibraryRepository } from "../../data/repository/savedLibraryRepository.js";
import { libraryRepository, LibrarySourceMode } from "../../data/repository/libraryRepository.js";
import { watchedItemsRepository } from "../../data/repository/watchedItemsRepository.js";
import { watchedTitleStateRepository } from "../../data/repository/watchedTitleStateRepository.js";
import { watchProgressRepository } from "../../data/repository/watchProgressRepository.js";
import { watchedSeriesReconciliationService } from "../../data/repository/watchedSeriesReconciliationService.js";
import {
  supportsMembershipFor,
  toggleMembershipSelection
} from "../../core/tracking/trackingLibraryMembership.js";
import { ListPickerDialog } from "./listPickerDialog.js";
import { NuvioDialog } from "./nuvioDialog.js";
import {
  beginWatchedToggle,
  buildWatchedTitleIdSet,
  finishWatchedToggle,
  isTitleItemWatched
} from "./watchedTitleBadge.js";

function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

function isSeriesType(type) {
  const normalized = String(type || "").toLowerCase();
  return ["series", "tv", "anime"].includes(normalized);
}

function isMovieType(type) {
  return String(type || "").toLowerCase() === "movie";
}

export function posterItemFromNode(node, fallbackType = "movie") {
  if (!node?.dataset?.itemId) {
    return null;
  }
  return {
    id: String(node.dataset.itemId || "").trim(),
    type: String(node.dataset.itemType || fallbackType || "movie").trim() || "movie",
    title:
      String(
        node.dataset.itemTitle || node.dataset.title || node.dataset.itemId || "Untitled"
      ).trim() || "Untitled",
    poster: String(node.dataset.posterSrc || node.dataset.poster || "").trim(),
    background: String(node.dataset.backdropSrc || node.dataset.background || "").trim(),
    logo: String(node.dataset.logoSrc || "").trim(),
    addonBaseUrl: String(node.dataset.addonBaseUrl || "").trim(),
    addonId: String(node.dataset.addonId || "").trim(),
    addonName: String(node.dataset.addonName || "").trim(),
    catalogType: String(
      node.dataset.catalogType || node.dataset.itemType || fallbackType || "movie"
    ).trim()
  };
}

function toLibraryItem(item = {}) {
  return {
    itemId: item.id,
    imdbId: item.imdbId || item.ids?.imdb || null,
    tmdbId: item.tmdbId || item.ids?.tmdb || null,
    traktId: item.traktId || item.ids?.trakt || null,
    itemType: item.type || "movie",
    title: item.title || item.name || item.id || "Untitled",
    poster: item.poster || null,
    background: item.background || item.backdrop || null,
    logo: item.logo || null,
    description: item.description || "",
    releaseInfo: item.releaseInfo || "",
    imdbRating: item.imdbRating == null ? null : Number(item.imdbRating),
    genres: Array.isArray(item.genres) ? item.genres : [],
    addonBaseUrl: item.addonBaseUrl || null
  };
}

function membershipHasSourceItem(membership = {}, sourceMode = "") {
  const local = sourceMode === LibrarySourceMode.LOCAL;
  return Object.entries(membership || {}).some(
    ([key, selected]) => selected === true && String(key).startsWith("local:status:") === local
  );
}

export async function createPosterOptionsState(item, options = {}) {
  if (!item?.id) {
    return null;
  }
  const watchedItems = Array.isArray(options.watchedItems)
    ? options.watchedItems
    : await watchedItemsRepository.getAll(2000).catch(() => []);
  const projectedWatchedItems = await watchedTitleStateRepository
    .getTitleWatchedItems([item], { baseWatchedItems: watchedItems, limit: 2000 })
    .catch(() => watchedItems);
  const sourceMode = await libraryRepository.getSourceMode().catch(() => LibrarySourceMode.LOCAL);
  const libraryItem = toLibraryItem(item);
  const membershipSnapshot = await libraryRepository
    .getMembershipSnapshot(libraryItem, { sourceMode })
    .catch(() => null);
  return {
    item: {
      ...item,
      id: String(item.id || "").trim(),
      type: String(item.type || "movie").trim() || "movie",
      title: String(item.title || item.name || item.id || "Untitled").trim() || "Untitled"
    },
    sourceMode,
    membership: membershipSnapshot?.listMembership || {},
    isSaved: membershipSnapshot
      ? membershipHasSourceItem(membershipSnapshot.listMembership, sourceMode)
      : await savedLibraryRepository.isSaved(item.id).catch(() => false),
    isWatched: isTitleItemWatched(item, buildWatchedTitleIdSet(projectedWatchedItems)),
    optionIndex: 0,
    focusKey: options.focusKey || "",
    itemIndex: Number.isFinite(Number(options.itemIndex)) ? Number(options.itemIndex) : -1
  };
}

export function getPosterOptions(state, options = {}) {
  const item = state?.item || null;
  if (!item?.id) {
    return [];
  }
  const includeLibrary = options.includeLibrary !== false;
  const includeWatched =
    options.includeWatched !== false && (isMovieType(item.type) || isSeriesType(item.type));
  const actions = [{ action: "details", label: t("cw_action_go_to_details", {}, "Go to details") }];
  if (includeLibrary) {
    // Android PosterOptionsDialog: add/remove plus "Manage Lists", in every library source.
    actions.push({
      action: "toggleLibrary",
      label: state.isSaved
        ? t("detail.removeFromLibrary", {}, "Remove from Library")
        : t("detail.addToLibrary", {}, "Add to Library")
    });
    actions.push({ action: "manageLists", label: t("library_manage_lists", {}, "Manage Lists") });
  }
  if (includeWatched) {
    actions.push({
      action: "toggleWatched",
      label: state.isWatched
        ? t("hero_mark_unwatched", {}, "Mark as unwatched")
        : t("hero_mark_watched", {}, "Mark as watched")
    });
  }
  return actions;
}

export async function activatePosterOption(state, action, _options = {}) {
  const item = state?.item || null;
  if (!item?.id || !action) {
    return { type: "noop" };
  }
  if (action === "details") {
    return { type: "details", item };
  }
  if (action === "manageLists") {
    return { type: "listPicker", state: await createPosterListPickerState(state) };
  }
  if (action === "toggleLibrary") {
    const result = await libraryRepository.toggleDefault(toLibraryItem(item));
    if (result?.requiresRemovalConfirmation) {
      return { type: "listPicker", state: await createPosterListPickerState(state) };
    }
    return { type: "updated", state: { ...state, isSaved: Boolean(result?.isSavedInLibrary) } };
  }
  if (action === "toggleWatched") {
    if (isSeriesType(item.type)) {
      if (state.isWatched) {
        if (
          (await watchedSeriesReconciliationService.unmarkSeriesWatched(item.id, {
            contentType: item.type || "series"
          })) === false
        )
          return false;
      } else {
        const marked = await watchedSeriesReconciliationService.markSeriesWatched(
          item.id,
          item.type || "series",
          {
            title: item.title || item.name || item.id || "Untitled"
          }
        );
        if (!marked) return false;
      }
      return { type: "updated", state: { ...state, isWatched: !state.isWatched } };
    }
    if (state.isWatched) {
      if (
        (await watchedItemsRepository.unmark(item.id, {
          contentType: item.type || "movie",
          imdbId: item.imdbId || null,
          tmdbId: item.tmdbId || null,
          traktId: item.traktId || null,
          title: item.title || item.name || item.id || "Untitled"
        })) === false
      )
        return false;
      await watchProgressRepository.removeProgress(item.id);
      return { type: "updated", state: { ...state, isWatched: false } };
    }
    if (
      (await watchedItemsRepository.mark({
        contentId: item.id,
        contentType: item.type || "movie",
        imdbId: item.imdbId || null,
        tmdbId: item.tmdbId || null,
        traktId: item.traktId || null,
        title: item.title || item.name || item.id || "Untitled",
        watchedAt: Date.now()
      })) === false
    )
      return false;
    await watchProgressRepository.saveProgress({
      contentId: item.id,
      imdbId: item.imdbId || null,
      tmdbId: item.tmdbId || null,
      traktId: item.traktId || null,
      contentType: item.type || "movie",
      videoId: null,
      positionMs: 100,
      durationMs: 100,
      updatedAt: Date.now()
    });
    return { type: "updated", state: { ...state, isWatched: true } };
  }
  return { type: "noop" };
}

export async function createPosterListPickerState(state) {
  const item = state?.item || null;
  if (!item?.id) {
    return null;
  }
  const sourceMode =
    state.sourceMode ||
    (await libraryRepository.getSourceMode().catch(() => LibrarySourceMode.LOCAL));
  const tabs =
    typeof libraryRepository.getMembershipListTabs === "function"
      ? await libraryRepository
          .getMembershipListTabs({ sourceMode, wait: false })
          .catch(() => libraryRepository.getListTabs({ sourceMode }).catch(() => []))
      : await libraryRepository.getListTabs({ sourceMode }).catch(() => []);
  const contentType = item.type || "movie";
  const resolvedTabs =
    Array.isArray(tabs) && tabs.length
      ? tabs.filter((tab) => supportsMembershipFor(tab, contentType))
      : [{ key: "local", title: t("detail.library", {}, "Library"), type: "local" }];
  const libraryItem = toLibraryItem(item);
  const snapshot = await libraryRepository
    .getMembershipSnapshot(libraryItem, { sourceMode, wait: false })
    .catch(() => ({ listMembership: {} }));
  const membership = Object.fromEntries(
    resolvedTabs.map((tab) => [tab.key, Boolean(snapshot?.listMembership?.[tab.key])])
  );
  return {
    item: libraryItem,
    sourceMode,
    tabs: resolvedTabs,
    membership,
    initialMembership: membership,
    error: ""
  };
}

// Trakt lists carry no provider id; the Nuvio library's own keys start with "local".
function listSource(tab) {
  return tab.trackingProviderId || (String(tab.key).startsWith("local") ? "local" : "trakt");
}

export function getPosterListPickerOptions(picker) {
  if (!picker) {
    return [];
  }
  const membership = picker.membership || {};
  const tabs = Array.isArray(picker.tabs) ? picker.tabs : [];
  return [
    ...tabs.map((tab) => ({
      action: `toggleLibraryList:${tab.key}`,
      label: tab.titleKey ? t(tab.titleKey, {}, tab.title || tab.key || "") : tab.title || tab.key,
      selected: membership[tab.key] === true,
      source: listSource(tab),
      // Android PosterListPickerDialog: the check follows the list name.
      checkPlacement: "end",
      className: "poster-list-picker-list-button"
    })),
    {
      action: picker.destructiveRemovalRequired
        ? "confirmDestructiveSimklRemoval"
        : "saveLibraryLists",
      label: picker.destructiveRemovalRequired
        ? "Remove status and clear Simkl history"
        : t("action_save", {}, "Save"),
      className: "poster-list-picker-save-button"
    }
  ];
}

export class PosterOptionsDialogController {
  constructor({ onDetails, onDismiss = null, onChanged = null } = {}) {
    this.onDetails = onDetails;
    this.onDismiss = onDismiss;
    this.onChanged = onChanged;
    this.state = null;
    this.listPicker = null;
    this.dialog = null;
    this.openToken = 0;
    this.optionActionInFlight = false;
  }

  destroy({ restoreFocus = true, afterExit = null } = {}) {
    this.openToken += 1;
    this.optionActionInFlight = false;
    const dialog = this.dialog;
    this.dialog = null;
    this.state = null;
    this.listPicker = null;
    if (dialog) {
      dialog.destroy({ afterExit });
    } else if (typeof afterExit === "function") {
      afterExit();
    }
    if (restoreFocus) this.onDismiss?.();
  }

  async open(item, options = {}) {
    if (!item?.id) {
      return false;
    }
    this.destroy({ restoreFocus: false });
    const token = ++this.openToken;
    const state = await createPosterOptionsState(item, options);
    if (token !== this.openToken) {
      return false;
    }
    this.state = state;
    return this.mountOptionsDialog();
  }

  mountOptionsDialog() {
    if (!this.state?.item?.id) {
      return false;
    }
    this.dialog?.destroy?.();
    const item = this.state.item;
    const options = getPosterOptions(this.state);
    this.dialog = new NuvioDialog({
      title: item.title || item.name || item.id || "Untitled",
      subtitle: t("home_poster_dialog_subtitle", {}, "Title actions"),
      widthVw: 37.5,
      suppressEnterUntilKeyUp: true,
      buttons: options.map((option) => ({
        label: option.label,
        key: option.action,
        onAction: () => {
          void this.activateOption(option.action);
        }
      })),
      onDismiss: () => this.destroy()
    }).mount(document.body);
    return true;
  }

  async activateOption(action) {
    if (this.optionActionInFlight || !this.state) {
      return false;
    }
    if (action === "toggleWatched") {
      return this.toggleWatched(this.state);
    }
    const token = this.openToken;
    this.optionActionInFlight = true;
    try {
      const result = await activatePosterOption(this.state, action);
      if (token !== this.openToken) {
        return false;
      }
      if (result?.type === "details") {
        const item = result.item;
        this.destroy({
          restoreFocus: false,
          afterExit: () => this.onDetails?.(item)
        });
        return true;
      }
      if (result?.type === "listPicker") {
        this.listPicker = result.state;
        return this.mountListPickerDialog();
      }
      if (result?.type === "updated") {
        this.state = result.state;
        this.onChanged?.(result.state);
        this.destroy();
        return true;
      }
      return false;
    } finally {
      if (token === this.openToken) {
        this.optionActionInFlight = false;
      }
    }
  }

  // Android: the dialog closes and the badge changes at once, the services are written after.
  async toggleWatched(state) {
    const toggle = beginWatchedToggle(state.item, !state.isWatched);
    if (!toggle) {
      return false;
    }
    this.onChanged?.(state);
    this.destroy();
    let saved = false;
    try {
      saved = (await activatePosterOption(state, "toggleWatched"))?.type === "updated";
    } catch (error) {
      console.warn("Failed to toggle watched state", error);
    } finally {
      finishWatchedToggle(toggle);
    }
    this.onChanged?.(state);
    return saved;
  }

  mountListPickerDialog() {
    if (!this.listPicker) {
      return false;
    }
    this.dialog?.destroy?.();
    const item = this.listPicker.item || {};
    this.dialog = new ListPickerDialog({
      title: item.title || item.name || item.itemId || "Untitled",
      error: this.listPicker.error || null,
      options: getPosterListPickerOptions(this.listPicker),
      suppressEnterUntilKeyUp: true,
      onAction: (action) => void this.activateListPickerOption(action),
      onDismiss: () => this.destroy()
    }).mount(document.body);
    return true;
  }

  async activateListPickerOption(action) {
    if (!this.listPicker) {
      return false;
    }
    const normalizedAction = String(action || "");
    if (normalizedAction.startsWith("toggleLibraryList:")) {
      const key = normalizedAction.slice("toggleLibraryList:".length);
      const toggled = toggleMembershipSelection(
        this.listPicker.tabs,
        this.listPicker.membership,
        key
      );
      this.listPicker.membership = toggled.membership;
      const wasDestructive = this.listPicker.destructiveRemovalRequired;
      this.listPicker.destructiveRemovalRequired = false;
      if (wasDestructive) {
        this.mountListPickerDialog();
      } else {
        // Update the checks in place: a remount would move focus back to the first list.
        this.listPicker.tabs.forEach((tab) =>
          this.dialog?.setButtonSelected?.(
            `toggleLibraryList:${tab.key}`,
            Boolean(this.listPicker.membership[tab.key])
          )
        );
      }
      return true;
    }
    if (
      normalizedAction === "saveLibraryLists" ||
      normalizedAction === "confirmDestructiveSimklRemoval"
    ) {
      if (this.optionActionInFlight) {
        return false;
      }
      const token = this.openToken;
      this.optionActionInFlight = true;
      try {
        await libraryRepository.applyMembershipChanges(
          this.listPicker.item,
          {
            desiredMembership: this.listPicker.membership || {},
            initialMembership: this.listPicker.initialMembership
          },
          {
            destructiveRemovalConfirmed: normalizedAction === "confirmDestructiveSimklRemoval",
            sourceMode: this.listPicker.sourceMode
          }
        );
        if (token !== this.openToken) {
          return false;
        }
        this.onChanged?.(this.state);
        this.destroy();
      } catch (error) {
        if (token !== this.openToken) {
          return false;
        }
        console.warn("Failed to update library lists", error);
        this.listPicker.destructiveRemovalRequired =
          error?.code === "SIMKL_DESTRUCTIVE_REMOVAL_REQUIRED";
        this.listPicker.error = this.listPicker.destructiveRemovalRequired
          ? "Removing this status will also clear watched history or a rating on Simkl. Confirm only if that is intended."
          : trackingErrorMessage(error, null) ||
            t("detail_lists_save_failed", {}, "Could not save list changes.");
        this.mountListPickerDialog();
      } finally {
        if (token === this.openToken) {
          this.optionActionInFlight = false;
        }
      }
      return true;
    }
    return false;
  }
}
