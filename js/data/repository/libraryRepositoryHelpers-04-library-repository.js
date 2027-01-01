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
  return Object.fromEntries(localLibraryStatusTabs().map((tab) => [tab.key, Boolean(status) && tab.status === status]));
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

import { AuthManager } from "../../core/auth/authManager.js";

import { SavedLibrarySyncService } from "../../core/profile/savedLibrarySyncService.js";

import { ProfileManager } from "../../core/profile/profileManager.js";

import { savedLibraryRepository } from "./savedLibraryRepository.js";

import { TraktAuthService } from "./traktAuthService.js";

import { TraktLibrarySourceMode, TraktSettingsStore } from "../local/traktSettingsStore.js";

import { SimklAuthService } from "./simklAuthService.js";

import { SimklSyncService } from "./simklSyncService.js";

import {
  readRemoteState,
  TRAKT_LIBRARY_CACHE_TTL_MS,
  TRAKT_LIBRARY_FULL_REFRESH_MS,
  resolveRemoteStoreKey,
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

async function readTraktLibraryActivity() {
  const activities = await TraktAuthService.fetchLastActivities().catch(() => null);
  return {
    watchlist: activities?.watchlist?.updated_at || "",
    lists: activities?.lists?.updated_at || ""
  };
}

// An activity that could not be read does not count as a change (Android isChanged).
function traktActivityChanged(stored, current) {
  return Boolean(current) && current !== stored;
}

export class LibraryRepository {
  constructor() {
    this.traktRefreshPromise = null;
    this.traktMutationVersion = 0;
  }

  async writeTraktMutation(state) {
    this.traktMutationVersion += 1;
    await writeRemoteState(state);
  }

  // Android ensureAvailable: with `wait` off, a stored copy answers now and refreshes behind.
  async ensureFreshTraktState({ wait = true } = {}) {
    const revision = ProfileManager.getActiveProfileRevision?.();
    const key = await resolveRemoteStoreKey();
    const state = await readRemoteState(key);
    if (revision !== ProfileManager.getActiveProfileRevision?.()) return;
    if (Date.now() - state.syncedAt <= TRAKT_LIBRARY_CACHE_TTL_MS) {
      return;
    }
    if (!this.traktRefreshPromise || this.traktRefreshKey !== key || this.traktRefreshRevision !== revision) {
      this.traktRefreshKey = key;
      this.traktRefreshRevision = revision;
      const task = this.refreshTraktWhenChanged(state, key, revision).finally(() => {
        if (this.traktRefreshPromise === task) this.traktRefreshPromise = null;
      });
      this.traktRefreshPromise = task;
    }
    if (!wait && state.syncedAt > 0) return;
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

  async getListTabs({ sourceMode = null, wait = true } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    if (resolvedSourceMode === LibrarySourceMode.MDBLIST) return MdbListLibrary.tabs();
    if (resolvedSourceMode === LibrarySourceMode.LOCAL) {
      return localLibraryListTabs();
    }
    if (resolvedSourceMode === LibrarySourceMode.SIMKL) {
      return SimklSyncService.getLibraryTabs();
    }
    await this.ensureFreshTraktState({ wait });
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
  async getMembershipListTabs({ sourceMode = null, wait = true } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    const localTabs = localLibraryStatusTabs();
    if (resolvedSourceMode === LibrarySourceMode.LOCAL) {
      return localTabs;
    }
    const providerTabs = await this.getListTabs({ sourceMode: resolvedSourceMode, wait });
    return [...localTabs, ...(Array.isArray(providerTabs) ? providerTabs : [])];
  }

  async getItems({ hydrate = true, sourceMode = null, wait = true } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    if (resolvedSourceMode === LibrarySourceMode.MDBLIST) {
      const entries = await MdbListLibrary.entries();
      return hydrate ? hydrateEntries(entries) : entries;
    }
    if (resolvedSourceMode === LibrarySourceMode.TRAKT) {
      await this.ensureFreshTraktState({ wait });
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

  async getMembershipSnapshot(item, { sourceMode = null, wait = true } = {}) {
    const resolvedSourceMode = sourceMode || (await this.getSourceMode());
    const contentId = String(item?.itemId || item?.id || item?.contentId || "").trim();
    const contentType = String(item?.itemType || item?.type || item?.contentType || "").trim();
    const saved = contentId ? await savedLibraryRepository.getItem(contentId, undefined, contentType || null).catch(() => null) : null;
    const localMembership = localLibraryMembership(saved ? effectiveLibraryStatus(saved) : null);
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
      this.getItems({ sourceMode: resolvedSourceMode, hydrate: false, wait }),
      this.getListTabs({ sourceMode: resolvedSourceMode, wait })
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
      membershipHasSavedItem((await this.getMembershipSnapshot(item, { sourceMode }).catch(() => null))?.listMembership, sourceMode);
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
    const providerMembership = Object.fromEntries(Object.entries(currentMembership).filter(([key]) => !localKeys.has(key)));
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
        await savedLibraryRepository.getItem(itemId, undefined, item.itemType || item.type || "movie")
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
    const hasLocalStatusKey = localKeys.some((key) => Object.prototype.hasOwnProperty.call(desiredMembership, key));
    // Keep older callers that still send the single "local" destination working.
    if (!hasLocalStatusKey && Object.prototype.hasOwnProperty.call(desiredMembership, "local")) {
      const existing = await savedLibraryRepository.getItem(item?.itemId || item?.id || "");
      const desiredLocal = desiredMembership.local === true;
      const status = desiredLocal ? (existing ? effectiveLibraryStatus(existing) : effectiveLibraryStatus({})) : null;
      desiredMembership = {
        ...desiredMembership,
        ...localLibraryMembership(status)
      };
      delete desiredMembership.local;
    }
    const hasLocalDesired = localKeys.some((key) => Object.prototype.hasOwnProperty.call(desiredMembership, key));
    if (hasLocalDesired) {
      await this.applyLocalStatus(item, selectedLocalStatus(desiredMembership));
    }
    if (sourceMode === LibrarySourceMode.LOCAL) return;

    const providerDesired = Object.fromEntries(Object.entries(desiredMembership).filter(([key]) => !localKeys.includes(key)));
    if (sourceMode === LibrarySourceMode.MDBLIST) {
      const mdblistDesired = Object.fromEntries(Object.entries(providerDesired).filter(([key]) => String(key).startsWith("mdblist:")));
      if (!Object.keys(mdblistDesired).length) return;
      return MdbListLibrary.applyMembershipChanges(item, {
        ...changes,
        desiredMembership: mdblistDesired
      });
    }
    if (sourceMode === LibrarySourceMode.SIMKL) {
      const simklDesired = Object.fromEntries(Object.entries(providerDesired).filter(([key]) => String(key).startsWith("simkl:")));
      if (!Object.keys(simklDesired).length) return;
      await SimklSyncService.applyMembershipChanges(item, { ...changes, desiredMembership: simklDesired }, options);
      return;
    }

    const traktDesired = Object.fromEntries(
      Object.entries(providerDesired).filter(([key]) => key === WATCHLIST_KEY || String(key).startsWith(PERSONAL_KEY_PREFIX))
    );
    if (!Object.keys(traktDesired).length) return;
    const currentSnapshot = await this.getMembershipSnapshot(item, { sourceMode });
    this.traktMutationVersion += 1;
    let remoteState = await readRemoteState();

    for (const [listKey, desired] of Object.entries(traktDesired)) {
      const before = currentSnapshot.listMembership?.[listKey] === true;
      const after = desired === true;
      // The chooser may have shown an older copy: a list the user did not touch keeps its state.
      const shown = changes?.initialMembership?.[listKey];
      if (before === after || shown === after) {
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

    await this.writeTraktMutation(remoteState);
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
    created.updatedAt = null;
    const state = await readRemoteState();
    state.lists = [...state.lists.filter((list) => list.key !== created.key), created];
    state.listItems[created.key] = state.listItems[created.key] || [];
    await this.writeTraktMutation(state);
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
        // The stored items are from the previous read, so the next refresh must fetch them.
        updatedAt: null,
        title: String(updated?.title || name || list.title || "Untitled"),
        description: updated?.description ?? description ?? null,
        privacy: updated?.privacy || privacy || list.privacy || LibraryListPrivacy.PRIVATE
      };
    });
    await this.writeTraktMutation(state);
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
    await this.writeTraktMutation(state);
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
    await this.writeTraktMutation(state);
  }

  /**
   * Android TraktLibraryService: only the watchlist or the lists whose Trakt activity changed are
   * read again, everything once a day. Otherwise only the check time of the stored copy moves on.
   */
  async refreshTraktWhenChanged(state, key = null, revision = ProfileManager.getActiveProfileRevision?.()) {
    const storeKey = key || (await resolveRemoteStoreKey());
    const activity = await readTraktLibraryActivity();
    if (revision !== ProfileManager.getActiveProfileRevision?.()) return false;
    const full = !state.syncedAt || Date.now() - state.fullRefreshAt >= TRAKT_LIBRARY_FULL_REFRESH_MS;
    if (state.syncedAt && TraktAuthService.isActivityLimited()) return false;
    const watchlist = full || traktActivityChanged(state.watchlistUpdatedAt, activity.watchlist);
    const lists = full || traktActivityChanged(state.listsUpdatedAt, activity.lists);
    if (!watchlist && !lists) {
      if ((await resolveRemoteStoreKey()) !== storeKey) return false;
      const current = await readRemoteState(storeKey);
      if (revision !== ProfileManager.getActiveProfileRevision?.()) return false;
      current.syncedAt = Date.now();
      await writeRemoteState(current, storeKey);
      return true;
    }
    return this.fetchTraktLibrary({ storeKey, activity, full, watchlist, lists });
  }

  async fetchTraktLibrary({ storeKey, activity, full, watchlist, lists }) {
    if (!TraktAuthService.isAuthenticated()) return false;
    try {
      const revision = ProfileManager.getActiveProfileRevision?.();
      const mutationVersion = this.traktMutationVersion;
      const previous = await readRemoteState(storeKey);
      if (revision !== ProfileManager.getActiveProfileRevision?.()) return false;
      const [watchlistItems, personal] = await Promise.all([
        watchlist ? TraktAuthService.fetchWatchlist({ limit: 200 }) : null,
        lists ? fetchTraktPersonalState(full ? null : previous) : null
      ]);
      // A profile switch or a change made meanwhile makes this read obsolete; the next check repeats it.
      if (
        (await resolveRemoteStoreKey()) !== storeKey ||
        revision !== ProfileManager.getActiveProfileRevision?.() ||
        this.traktMutationVersion !== mutationVersion
      ) {
        return false;
      }
      const state = {
        ...previous,
        syncedAt: Date.now(),
        watchlistUpdatedAt: activity.watchlist || previous.watchlistUpdatedAt,
        listsUpdatedAt: activity.lists || previous.listsUpdatedAt,
        fullRefreshAt: full ? Date.now() : previous.fullRefreshAt
      };
      if (watchlistItems) {
        state.watchlist = watchlistItems.map(toSavedItemFromTraktWatchlist).filter(Boolean);
      }
      if (personal) {
        state.lists = personal.lists;
        state.listItems = Object.fromEntries(personal.lists.map((list, index) => [list.key, personal.itemGroups[index] || []]));
      }
      await writeRemoteState(state, storeKey);
      return true;
    } catch (error) {
      console.warn("[LIB] Trakt library fetch failed", error);
      return false;
    }
  }

  async refreshNow() {
    const revision = ProfileManager.getActiveProfileRevision?.();
    const selected = TraktSettingsStore.get().librarySourceMode;
    const sourceMode = await this.getSourceMode();
    const current = () =>
      revision === ProfileManager.getActiveProfileRevision?.() && selected === TraktSettingsStore.get().librarySourceMode;
    if (!current()) return false;
    if (sourceMode === LibrarySourceMode.MDBLIST) {
      await MdbListLibrary.snapshot({ force: true });
      return true;
    }
    if (sourceMode === LibrarySourceMode.TRAKT) {
      const storeKey = await resolveRemoteStoreKey();
      if (!current()) return false;
      const activity = await readTraktLibraryActivity();
      if (!current()) return false;
      return this.fetchTraktLibrary({
        storeKey,
        activity,
        full: true,
        watchlist: true,
        lists: true
      });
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
