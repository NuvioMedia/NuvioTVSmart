import { AddonEventDispatcher, AddonLibraryAction, ADDON_LIBRARY_RESOURCE } from "./addonEventDispatcher.js";
import {
  LIBRARY_STATUSES,
  LOCAL_LIBRARY_ALL_KEY,
  LOCAL_LIBRARY_STATUS_GROUP,
  effectiveLibraryStatus,
  localLibraryStatusKey
} from "../../core/library/libraryStatusRules.js";
import { I18n } from "../../i18n/index.js";

// Android localLibraryListTabs: "All" plus one tab per status.
export function localLibraryStatusTabs() {
  return LIBRARY_STATUSES.map((entry) => ({
    key: localLibraryStatusKey(entry.status),
    title: I18n.t(entry.labelKey, {}, { fallback: entry.label }),
    titleKey: entry.labelKey,
    type: entry.status === "plantowatch" ? "watchlist" : "status",
    trackingProviderId: null,
    selectionGroup: LOCAL_LIBRARY_STATUS_GROUP,
    supportedContentTypes: entry.types,
    isMembershipDestination: true,
    status: entry.status
  }));
}

export function localLibraryListTabs() {
  return [
    {
      key: LOCAL_LIBRARY_ALL_KEY,
      title: I18n.t("library_type_all", {}, { fallback: "All" }),
      titleKey: "library_type_all",
      type: "status",
      isMembershipDestination: false
    },
    ...localLibraryStatusTabs()
  ];
}

export function localLibraryMembership(status = null) {
  return Object.fromEntries(
    localLibraryStatusTabs().map((tab) => [tab.key, Boolean(status) && tab.status === status])
  );
}

export function selectedLocalStatus(membership = {}) {
  return localLibraryStatusTabs().find((tab) => membership[tab.key] === true)?.status || null;
}

export function membershipHasSavedItem(membership = {}, sourceMode = "") {
  const localKeys = new Set(localLibraryStatusTabs().map((tab) => tab.key));
  return Object.entries(membership || {}).some(([key, selected]) => {
    if (selected !== true) return false;
    const isLocal = localKeys.has(key);
    return sourceMode === LibrarySourceMode.LOCAL ? isLocal : !isLocal;
  });
}
import { MdbListAccount } from "./mdbListAccount.js";
import { MdbListLibrary } from "./mdbListLibrary.js";
/* eslint-disable no-unused-vars */

import { AuthManager } from "../../core/auth/authManager.js";

import { toTraktImageUrl } from "../../core/trakt/traktImageUrl.js";

import { SavedLibrarySyncService } from "../../core/profile/savedLibrarySyncService.js";

import { ProfileManager } from "../../core/profile/profileManager.js";

import { LocalStore } from "../../core/storage/localStore.js";

import { savedLibraryRepository } from "./savedLibraryRepository.js";

import { metaRepository } from "./metaRepository.js";

import { requestJson, TraktAuthService } from "./traktAuthService.js";

import { TraktLibrarySourceMode, TraktSettingsStore } from "../local/traktSettingsStore.js";

import { SimklAuthService } from "./simklAuthService.js";

import { SimklSyncService } from "./simklSyncService.js";

import {
  readRemoteState,
  TRAKT_LIBRARY_CACHE_TTL_MS,
  LibrarySourceMode,
  WATCHLIST_KEY,
  LibraryListType,
  SIMKL_DEFAULT_LIST_KEY,
  normalizeSavedItem,
  toRemoteListItem,
  PERSONAL_KEY_PREFIX,
  writeRemoteState,
  LibraryListPrivacy,
  toSavedItemFromTraktWatchlist,
  createEmptyRemoteState,
  isMissingResourceError
} from "./libraryRepositoryHelpers-01-library-source-mode.js";
import {
  getRemotePersonalTabs,
  hydrateEntries,
  getRemoteEntries,
  getLocalEntries,
  membershipMapFromEntries,
  upsertPersonalItem,
  removePersonalItem
} from "./libraryRepositoryHelpers-02-merge-item-into-map.js";
import {
  buildTraktMutationBody,
  authorizedTraktRequest,
  toPersonalList,
  fetchTraktPersonalState
} from "./libraryRepositoryHelpers-03-authorized-trakt-request.js";

async function readTraktLibraryActivityMarker() {
  try {
    const activities = await TraktAuthService.fetchLastActivities();
    const watchlist = activities?.watchlist?.updated_at;
    const lists = activities?.lists?.updated_at;
    return watchlist || lists ? `${watchlist || ""}|${lists || ""}` : "";
  } catch (_) {
    return "";
  }
}

export class LibraryRepository {
  constructor() {
    this.traktRefreshPromise = null;
  }

  async ensureFreshTraktState() {
    const state = await readRemoteState();
    if (Date.now() - state.syncedAt <= TRAKT_LIBRARY_CACHE_TTL_MS) {
      return;
    }
    if (!this.traktRefreshPromise) {
      this.traktRefreshPromise = this.refreshTraktWhenChanged(state).finally(() => {
        this.traktRefreshPromise = null;
      });
    }
    await this.traktRefreshPromise;
  }

  async getSourceMode() {
    const selectedMode = TraktSettingsStore.get().librarySourceMode;
    if (selectedMode === TraktLibrarySourceMode.MDBLIST) {
      return MdbListAccount.connected() ? LibrarySourceMode.MDBLIST : LibrarySourceMode.LOCAL;
    }
    if (selectedMode === TraktLibrarySourceMode.SIMKL) {
      return SimklAuthService.isAuthenticated() ? LibrarySourceMode.SIMKL : LibrarySourceMode.LOCAL;
    }
    if (selectedMode !== TraktLibrarySourceMode.TRAKT) {
      return LibrarySourceMode.LOCAL;
    }
    const traktToken = await TraktAuthService.getValidAccessToken().catch(() => null);
    if (!traktToken) {
      return LibrarySourceMode.LOCAL;
    }
    return LibrarySourceMode.TRAKT;
  }

  async getListTabs({ sourceMode = null } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    if (resolvedSourceMode === LibrarySourceMode.MDBLIST) return MdbListLibrary.tabs();
    if (resolvedSourceMode === LibrarySourceMode.LOCAL) {
      return localLibraryListTabs();
    }
    if (resolvedSourceMode === LibrarySourceMode.SIMKL) {
      return SimklSyncService.getLibraryTabs();
    }
    await this.ensureFreshTraktState();
    const personalTabs = await getRemotePersonalTabs();
    return [
      {
        key: WATCHLIST_KEY,
        title: "Watchlist",
        type: LibraryListType.WATCHLIST,
        traktListId: null,
        slug: null,
        description: null,
        privacy: null,
        sortBy: null,
        sortHow: null
      },
      ...personalTabs
    ];
  }

  // Android membershipListTabs: the local statuses stay available beside the
  // active provider's lists in every list chooser.
  async getMembershipListTabs({ sourceMode = null } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    const localTabs = localLibraryStatusTabs();
    if (resolvedSourceMode === LibrarySourceMode.LOCAL) {
      return localTabs;
    }
    const providerTabs = await this.getListTabs({ sourceMode: resolvedSourceMode });
    return [...localTabs, ...(Array.isArray(providerTabs) ? providerTabs : [])];
  }

  async getItems({ hydrate = true, sourceMode = null } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    if (resolvedSourceMode === LibrarySourceMode.MDBLIST) {
      const entries = await MdbListLibrary.entries();
      return hydrate ? hydrateEntries(entries) : entries;
    }
    if (resolvedSourceMode === LibrarySourceMode.TRAKT) {
      await this.ensureFreshTraktState();
    }
    if (resolvedSourceMode === LibrarySourceMode.SIMKL) {
      const entries = await SimklSyncService.getLibraryEntries();
      return hydrate ? hydrateEntries(entries) : entries;
    }
    return resolvedSourceMode === LibrarySourceMode.TRAKT ? getRemoteEntries({ hydrate }) : getLocalEntries({ hydrate });
  }

  async hydrateItems(items, options = {}) {
    return hydrateEntries(items, options);
  }

  async getMembershipSnapshot(item, { sourceMode = null } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    const contentId = String(item?.itemId || item?.id || item?.contentId || "").trim();
    const contentType = String(item?.itemType || item?.type || item?.contentType || "").trim();
    const saved = contentId
      ? await savedLibraryRepository
          .getItem(contentId, undefined, contentType || null)
          .catch(() => null)
      : null;
    const localMembership = localLibraryMembership(
      saved ? effectiveLibraryStatus(saved) : null
    );
    const withLocalMembership = (providerSnapshot) => ({
      listMembership: {
        ...(providerSnapshot?.listMembership || {}),
        ...localMembership
      }
    });
    if (resolvedSourceMode === LibrarySourceMode.MDBLIST) {
      return withLocalMembership(await MdbListLibrary.membership(item));
    }
    if (resolvedSourceMode === LibrarySourceMode.LOCAL) {
      return { listMembership: localMembership };
    }
    if (resolvedSourceMode === LibrarySourceMode.SIMKL) {
      return withLocalMembership(await SimklSyncService.getMembershipSnapshot(item));
    }
    const [entries, listTabs] = await Promise.all([
      this.getItems({ sourceMode: resolvedSourceMode }),
      this.getListTabs({ sourceMode: resolvedSourceMode })
    ]);
    return withLocalMembership(membershipMapFromEntries(entries, listTabs)(item));
  }

  /**
   * Android withAddonLibraryEvent: a user change that moves the title in or out of the
   * library tells the Stremio add-ons that declare the "library" resource.
   */
  async withAddonLibraryEvent(item, sourceMode, mutation) {
    if (!AddonEventDispatcher.hasEnabledAddonFor(ADDON_LIBRARY_RESOURCE)) {
      return mutation();
    }
    const inLibrary = async () =>
      membershipHasSavedItem(
        (await this.getMembershipSnapshot(item, { sourceMode }).catch(() => null))?.listMembership,
        sourceMode
      );
    const wasInLibrary = await inLibrary();
    const result = await mutation();
    if (result?.requiresRemovalConfirmation) {
      return result;
    }
    const isInLibraryNow = await inLibrary();
    if (wasInLibrary !== isInLibraryNow) {
      AddonEventDispatcher.library(
        String(item.itemType || item.type || item.contentType || "movie"),
        String(item.itemId || item.id || item.contentId || ""),
        isInLibraryNow ? AddonLibraryAction.LIBRARY_ADD : AddonLibraryAction.LIBRARY_REMOVE
      );
    }
    return result;
  }

  async toggleDefault(item, options = {}) {
    const sourceMode = await this.getSourceMode();
    return this.withAddonLibraryEvent(item, sourceMode, () => this.toggleDefaultInternal(item, { ...options, sourceMode }));
  }

  async toggleDefaultInternal(item, options = {}) {
    const profileId = ProfileManager.getActiveProfileId();
    const sourceMode = options.sourceMode || (await this.getSourceMode());
    const mdbListScope = sourceMode === LibrarySourceMode.MDBLIST ? MdbListAccount.scope() : null;
    if (mdbListScope && mdbListScope.profileId !== String(profileId))
      throw Object.assign(new Error("Profile changed"), { code: "mdblist_scope_changed" });
    const snapshot = await this.getMembershipSnapshot(item, { sourceMode });
    if (mdbListScope) MdbListAccount.check(mdbListScope);
    const currentMembership = snapshot?.listMembership || {};
    const localKeys = new Set(localLibraryStatusTabs().map((tab) => tab.key));
    const providerMembership = Object.fromEntries(
      Object.entries(currentMembership).filter(([key]) => !localKeys.has(key))
    );
    let desiredMembership;

    if (sourceMode === LibrarySourceMode.MDBLIST) {
      desiredMembership = { ...providerMembership, ["mdblist:watchlist"]: providerMembership["mdblist:watchlist"] !== true };
    } else if (sourceMode === LibrarySourceMode.TRAKT) {
      desiredMembership = {
        ...providerMembership,
        [WATCHLIST_KEY]: providerMembership[WATCHLIST_KEY] !== true
      };
    } else if (sourceMode === LibrarySourceMode.SIMKL) {
      const hasMembership = Object.values(providerMembership).some(Boolean);
      desiredMembership = Object.fromEntries(
        Object.keys(providerMembership).map((key) => [key, !hasMembership && key === SIMKL_DEFAULT_LIST_KEY])
      );
      if (!Object.keys(desiredMembership).length && !hasMembership) {
        desiredMembership = { [SIMKL_DEFAULT_LIST_KEY]: true };
      }
    } else {
      // Android toggleDefault: remove when saved, otherwise add with the status
      // its watch history implies (savedLibraryRepository.save picks it).
      const wasSaved = Object.values(currentMembership).some(Boolean);
      const itemId = item.itemId || item.id || "";
      if (wasSaved) {
        desiredMembership = localLibraryMembership(null);
        await savedLibraryRepository.remove(itemId);
        return { sourceMode, desiredMembership, isSavedInLibrary: false, requiresRemovalConfirmation: false };
      }
      await savedLibraryRepository.save(normalizeSavedItem(item));
      const addedStatus = effectiveLibraryStatus(
        await savedLibraryRepository.getItem(
          itemId,
          undefined,
          item.itemType || item.type || "movie"
        )
      );
      return {
        sourceMode,
        desiredMembership: localLibraryMembership(addedStatus),
        isSavedInLibrary: true,
        addedStatus,
        requiresRemovalConfirmation: false
      };
    }

    try {
      await this.applyMembershipChangesInternal(item, { desiredMembership }, { ...options, sourceMode });
    } catch (error) {
      if (error?.code === "SIMKL_DESTRUCTIVE_REMOVAL_REQUIRED") {
        return {
          sourceMode,
          desiredMembership,
          isSavedInLibrary: true,
          requiresRemovalConfirmation: true
        };
      }
      throw error;
    }

    return {
      sourceMode,
      desiredMembership,
      isSavedInLibrary: Object.values(desiredMembership).some(Boolean),
      requiresRemovalConfirmation: false
    };
  }

  async applyMembershipChanges(item, changes, options = {}) {
    const sourceMode = options?.sourceMode || (await this.getSourceMode());
    return this.withAddonLibraryEvent(item, sourceMode, () =>
      this.applyMembershipChangesInternal(item, changes, { ...options, sourceMode })
    );
  }

  async applyLocalStatus(item, status = null) {
    const itemId = item.itemId || item.id || "";
    if (!itemId) return false;
    const contentType = item.itemType || item.type || "movie";
    const existing = await savedLibraryRepository.getItem(itemId, undefined, contentType);
    if (!status) {
      if (!existing) return false;
      await savedLibraryRepository.remove(itemId);
      return true;
    }
    if (!existing) {
      await savedLibraryRepository.save({
        ...normalizeSavedItem(item),
        status,
        statusUpdatedAt: Date.now()
      });
      return true;
    }
    return savedLibraryRepository.setStatus(itemId, status, undefined, {
      contentType
    });
  }

  async applyMembershipChangesInternal(item, changes, options = {}) {
    const sourceMode = options?.sourceMode || (await this.getSourceMode());
    let desiredMembership = { ...(changes?.desiredMembership || {}) };
    const localKeys = localLibraryStatusTabs().map((tab) => tab.key);
    const hasLocalStatusKey = localKeys.some((key) =>
      Object.prototype.hasOwnProperty.call(desiredMembership, key)
    );
    // Keep older callers that still send the single "local" destination working.
    if (
      !hasLocalStatusKey &&
      Object.prototype.hasOwnProperty.call(desiredMembership, "local")
    ) {
      const existing = await savedLibraryRepository.getItem(item?.itemId || item?.id || "");
      const desiredLocal = desiredMembership.local === true;
      const status = desiredLocal
        ? existing
          ? effectiveLibraryStatus(existing)
          : effectiveLibraryStatus({})
        : null;
      desiredMembership = {
        ...desiredMembership,
        ...localLibraryMembership(status)
      };
      delete desiredMembership.local;
    }
    const hasLocalDesired = localKeys.some((key) =>
      Object.prototype.hasOwnProperty.call(desiredMembership, key)
    );
    if (hasLocalDesired) {
      await this.applyLocalStatus(item, selectedLocalStatus(desiredMembership));
    }
    if (sourceMode === LibrarySourceMode.LOCAL) return;

    const providerDesired = Object.fromEntries(
      Object.entries(desiredMembership).filter(([key]) => !localKeys.includes(key))
    );
    if (sourceMode === LibrarySourceMode.MDBLIST) {
      const mdblistDesired = Object.fromEntries(
        Object.entries(providerDesired).filter(([key]) => String(key).startsWith("mdblist:"))
      );
      if (!Object.keys(mdblistDesired).length) return;
      return MdbListLibrary.applyMembershipChanges(item, {
        ...changes,
        desiredMembership: mdblistDesired
      });
    }
    if (sourceMode === LibrarySourceMode.SIMKL) {
      const simklDesired = Object.fromEntries(
        Object.entries(providerDesired).filter(([key]) => String(key).startsWith("simkl:"))
      );
      if (!Object.keys(simklDesired).length) return;
      await SimklSyncService.applyMembershipChanges(
        item,
        { ...changes, desiredMembership: simklDesired },
        options
      );
      return;
    }

    const traktDesired = Object.fromEntries(
      Object.entries(providerDesired).filter(
        ([key]) => key === WATCHLIST_KEY || String(key).startsWith(PERSONAL_KEY_PREFIX)
      )
    );
    if (!Object.keys(traktDesired).length) return;
    const currentSnapshot = await this.getMembershipSnapshot(item, { sourceMode });
    let remoteState = await readRemoteState();

    for (const [listKey, desired] of Object.entries(traktDesired)) {
      const before = currentSnapshot.listMembership?.[listKey] === true;
      const after = desired === true;
      if (before === after) {
        continue;
      }
      const body = buildTraktMutationBody(item);
      if (listKey === WATCHLIST_KEY) {
        await authorizedTraktRequest(after ? "/sync/watchlist" : "/sync/watchlist/remove", {
          method: "POST",
          body,
          errorMessage: after ? "Could not add item to Trakt watchlist" : "Could not remove item from Trakt watchlist"
        });
        remoteState.watchlist = after
          ? [
              toRemoteListItem(item, { listedAt: Date.now() }),
              ...(remoteState.watchlist || []).filter(
                (entry) =>
                  !(
                    String(entry.contentId) === String(item.itemId || item.id || "") &&
                    String(entry.contentType || "movie") === String(item.itemType || item.type || "movie")
                  )
              )
            ]
          : (remoteState.watchlist || []).filter(
              (entry) =>
                !(
                  String(entry.contentId) === String(item.itemId || item.id || "") &&
                  String(entry.contentType || "movie") === String(item.itemType || item.type || "movie")
                )
            );
        continue;
      }
      const listId = String(listKey).replace(PERSONAL_KEY_PREFIX, "");
      await authorizedTraktRequest(`/users/me/lists/${encodeURIComponent(listId)}/items${after ? "" : "/remove"}`, {
        method: "POST",
        body,
        errorMessage: after ? "Could not add item to Trakt list" : "Could not remove item from Trakt list"
      });
      remoteState = after ? upsertPersonalItem(remoteState, listKey, item) : removePersonalItem(remoteState, listKey, item);
    }

    await writeRemoteState(remoteState);
  }

  async getListWriterMode() {
    const profileId = ProfileManager.getActiveProfileId();
    const mode = await this.getSourceMode();
    if (ProfileManager.getActiveProfileId() !== profileId)
      throw Object.assign(new Error("Profile changed"), { code: "mdblist_scope_changed" });
    if (![LibrarySourceMode.TRAKT, LibrarySourceMode.MDBLIST].includes(mode))
      throw new Error("This provider does not support list management");
    return mode;
  }

  async createPersonalList(name, description, privacy) {
    if ((await this.getListWriterMode()) === LibrarySourceMode.MDBLIST) return MdbListLibrary.createList(name, description, privacy);
    const { payload } = await authorizedTraktRequest("/users/me/lists", {
      method: "POST",
      body: {
        name: String(name || "Untitled"),
        description: description || null,
        privacy: privacy || LibraryListPrivacy.PRIVATE
      },
      errorMessage: "Could not create Trakt list"
    });
    const created = toPersonalList(payload);
    if (!created) {
      throw new Error("Trakt returned an invalid list");
    }
    const state = await readRemoteState();
    state.lists = [...state.lists.filter((list) => list.key !== created.key), created];
    state.listItems[created.key] = state.listItems[created.key] || [];
    await writeRemoteState(state);
    return created.key;
  }

  async updatePersonalList(listId, name, description, privacy) {
    if ((await this.getListWriterMode()) === LibrarySourceMode.MDBLIST)
      return MdbListLibrary.updateList(listId, name, description, privacy);
    const { payload } = await authorizedTraktRequest(`/users/me/lists/${encodeURIComponent(String(listId))}`, {
      method: "PUT",
      body: {
        name: String(name || "Untitled"),
        description: description || null,
        privacy: privacy || LibraryListPrivacy.PRIVATE
      },
      errorMessage: "Could not update Trakt list"
    });
    const updated = toPersonalList(payload);
    const state = await readRemoteState();
    state.lists = state.lists.map((list) => {
      if (String(list.traktListId || list.key).replace(PERSONAL_KEY_PREFIX, "") !== String(listId)) {
        return list;
      }
      return {
        ...list,
        ...(updated || {}),
        key: list.key,
        title: String(updated?.title || name || list.title || "Untitled"),
        description: updated?.description ?? description ?? null,
        privacy: updated?.privacy || privacy || list.privacy || LibraryListPrivacy.PRIVATE
      };
    });
    await writeRemoteState(state);
  }

  async deletePersonalList(listId) {
    if ((await this.getListWriterMode()) === LibrarySourceMode.MDBLIST) return MdbListLibrary.deleteList(listId);
    await authorizedTraktRequest(`/users/me/lists/${encodeURIComponent(String(listId))}`, {
      method: "DELETE",
      errorMessage: "Could not delete Trakt list"
    });
    const state = await readRemoteState();
    const match = state.lists.find((list) => {
      return String(list.traktListId || list.key).replace(PERSONAL_KEY_PREFIX, "") === String(listId);
    });
    if (!match) {
      return;
    }
    state.lists = state.lists.filter((list) => list.key !== match.key);
    delete state.listItems[match.key];
    await writeRemoteState(state);
  }

  async reorderPersonalLists(orderedListIds = []) {
    if ((await this.getListWriterMode()) === LibrarySourceMode.MDBLIST) throw new Error("MDBList does not support list reordering");
    const rank = orderedListIds
      .map((id) => Number(String(id).replace(PERSONAL_KEY_PREFIX, "")))
      .filter((id) => Number.isFinite(id) && id > 0);
    if (!rank.length) return;
    await authorizedTraktRequest("/users/me/lists/reorder", {
      method: "POST",
      body: { rank },
      errorMessage: "Could not reorder Trakt lists"
    });
    const state = await readRemoteState();
    const byId = new Map(state.lists.map((list) => [String(list.traktListId || list.key).replace(PERSONAL_KEY_PREFIX, ""), list]));
    const reordered = orderedListIds.map((id) => byId.get(String(id).replace(PERSONAL_KEY_PREFIX, ""))).filter(Boolean);
    const untouched = state.lists.filter((list) => !reordered.some((entry) => entry.key === list.key));
    state.lists = [...reordered, ...untouched];
    await writeRemoteState(state);
  }

  /**
   * Android TraktLibraryService: the library is read again only when Trakt's watchlist or lists
   * activity changed; otherwise the stored copy stays and only its check time moves on.
   */
  async refreshTraktWhenChanged(state) {
    const marker = await readTraktLibraryActivityMarker();
    if (marker && state.syncedAt > 0 && marker === state.activityMarker) {
      const current = await readRemoteState();
      current.syncedAt = Date.now();
      await writeRemoteState(current);
      return true;
    }
    const refreshed = await this.refreshNow();
    if (refreshed && marker) {
      const current = await readRemoteState();
      current.activityMarker = marker;
      await writeRemoteState(current);
    }
    return refreshed;
  }

  async refreshNow() {
    const sourceMode = await this.getSourceMode();
    if (sourceMode === LibrarySourceMode.MDBLIST) {
      await MdbListLibrary.snapshot({ force: true });
      return true;
    }
    if (sourceMode === LibrarySourceMode.TRAKT) {
      if (!TraktAuthService.isAuthenticated()) return false;
      try {
        const [watchlistItems, personal] = await Promise.all([TraktAuthService.fetchWatchlist({ limit: 200 }), fetchTraktPersonalState()]);
        const rawItems = watchlistItems.map(toSavedItemFromTraktWatchlist).filter(Boolean);
        const state = createEmptyRemoteState();
        state.syncedAt = Date.now();
        state.watchlist = rawItems;
        state.lists = personal.lists;
        personal.lists.forEach((list, index) => {
          state.listItems[list.key] = personal.itemGroups[index] || [];
        });
        await writeRemoteState(state);
        return true;
      } catch (error) {
        console.warn("[LIB] Trakt library fetch failed", error);
        return false;
      }
    }
    if (sourceMode === LibrarySourceMode.SIMKL) {
      try {
        return await SimklSyncService.refresh({ force: true });
      } catch (error) {
        console.warn("[LIB] Simkl library fetch failed", error);
        return false;
      }
    }
    if (!AuthManager.isAuthenticated) {
      return false;
    }
    try {
      await SavedLibrarySyncService.pull();
      return true;
    } catch (error) {
      if (!isMissingResourceError(error)) {
        console.warn("LibraryRepository refreshNow failed", error);
      }
      return false;
    }
  }
}
