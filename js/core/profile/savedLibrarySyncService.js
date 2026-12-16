import { AuthManager } from "../auth/authManager.js";
import { SupabaseApi } from "../../data/remote/supabase/supabaseApi.js";
import { savedLibraryRepository } from "../../data/repository/savedLibraryRepository.js";
import { ProfileManager } from "./profileManager.js";
import { isSyncBackoffActive } from "../sync/syncBackoffPolicy.js";
import { getSyncClientId } from "../sync/syncClientIdentity.js";
import { libraryStatusFromWire } from "../library/libraryStatusRules.js";

const PULL_RPC = "sync_pull_library";
// Android TV pushes only the queued items and deletions, never the whole list,
// so a library edited on another device (statuses included) is not overwritten.
const PUSH_ITEMS_RPC = "sync_push_library_items";
const DELETE_ITEMS_RPC = "sync_delete_library_items";
const PULL_PAGE_SIZE = 500;
const MUTATION_BATCH_SIZE = 500;
const VALID_POSTER_SHAPES = new Set(["POSTER", "LANDSCAPE", "SQUARE"]);

function normalizePosterShape(value) {
  const shape = String(value || "")
    .trim()
    .toUpperCase();
  return VALID_POSTER_SHAPES.has(shape) ? shape : "POSTER";
}

function resolveProfileId(profileId = null) {
  const raw = Number(profileId ?? ProfileManager.getActiveProfileId() ?? 1);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.trunc(raw);
  }
  return 1;
}

function mapRemoteItem(row = {}) {
  const contentId = row.content_id || row.contentId || row.id || "";
  const updatedAtRaw =
    row.added_at ||
    row.addedAt ||
    row.updated_at ||
    row.updatedAt ||
    row.created_at ||
    row.createdAt ||
    null;
  const updatedAt = Number(updatedAtRaw);
  return {
    contentId,
    contentType: row.content_type || row.contentType || "movie",
    title: row.name || row.title || "Untitled",
    poster: row.poster || null,
    posterShape: normalizePosterShape(row.poster_shape || row.posterShape),
    background: row.background || null,
    description: row.description || "",
    releaseInfo: row.release_info || row.releaseInfo || "",
    imdbRating: row.imdb_rating ?? row.imdbRating ?? null,
    genres: Array.isArray(row.genres) ? row.genres : [],
    addonBaseUrl: row.addon_base_url || row.addonBaseUrl || null,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    status: libraryStatusFromWire(row.status),
    statusUpdatedAt: Number(row.status_updated_at ?? row.statusUpdatedAt) || 0
  };
}

function toRemoteItem(item = {}) {
  return {
    content_id: item.contentId,
    content_type: item.contentType || "movie",
    name: item.title || item.name || "Untitled",
    poster: item.poster || null,
    poster_shape: normalizePosterShape(item.posterShape || item.poster_shape),
    background: item.background || null,
    description: item.description || "",
    release_info: item.releaseInfo || "",
    imdb_rating: item.imdbRating == null ? null : Number(item.imdbRating),
    genres: Array.isArray(item.genres) ? item.genres : [],
    addon_base_url: item.addonBaseUrl || null,
    added_at: Number(item.updatedAt || item.addedAt || Date.now()),
    status: libraryStatusFromWire(item.status),
    status_updated_at: libraryStatusFromWire(item.status) ? Number(item.statusUpdatedAt) || 0 : null
  };
}

function deleteKeyFromPending(key = "") {
  const separator = String(key).indexOf("::");
  if (separator <= 0) return null;
  return { content_type: key.slice(0, separator), content_id: key.slice(separator + 2) };
}

async function forEachBatch(list, run) {
  for (let index = 0; index < list.length; index += MUTATION_BATCH_SIZE) {
    await run(list.slice(index, index + MUTATION_BATCH_SIZE));
  }
}

export const SavedLibrarySyncService = {
  async pull(profileId = null) {
    const resolvedProfileId = resolveProfileId(profileId);
    let localItems = [];
    try {
      if (isSyncBackoffActive()) {
        return savedLibraryRepository.getAll(1000, resolvedProfileId);
      }
      if (!AuthManager.isAuthenticated) {
        return [];
      }
      localItems = await savedLibraryRepository.getAll(1000, resolvedProfileId);
      const rows = [];
      for (let offset = 0; ; offset += PULL_PAGE_SIZE) {
        const page = await SupabaseApi.rpc(
          PULL_RPC,
          {
            p_profile_id: resolvedProfileId,
            p_limit: PULL_PAGE_SIZE,
            p_offset: offset
          },
          true
        );
        if (!Array.isArray(page)) {
          const error = new Error("Saved library sync returned an invalid page");
          error.code = "INVALID_SYNC_PAGE";
          throw error;
        }
        const pageRows = page;
        rows.push(...pageRows);
        if (pageRows.length < PULL_PAGE_SIZE) {
          break;
        }
      }
      const remoteItems = (rows || [])
        .map((row) => mapRemoteItem(row))
        .filter((item) => Boolean(item.contentId));
      if (!remoteItems.length && localItems.length) {
        // An empty cloud library: upload this TV's items (the old full push did this).
        await savedLibraryRepository.markAllPending(resolvedProfileId);
        await this.push(resolvedProfileId);
        return savedLibraryRepository.getAll(1000, resolvedProfileId);
      }
      await savedLibraryRepository.replaceAll(remoteItems, resolvedProfileId);
      // Android applies the remote snapshot first and then pushes the local
      // changes it preserved, so a bookmark saved before its push landed is
      // never dropped by a later pull.
      if (savedLibraryRepository.hasPendingChanges(resolvedProfileId)) {
        await this.push(resolvedProfileId);
      }
      return savedLibraryRepository.getAll(1000, resolvedProfileId);
    } catch (error) {
      console.warn("Saved library sync pull failed", error);
      return localItems;
    }
  },

  async push(profileId = null) {
    try {
      if (isSyncBackoffActive()) {
        return false;
      }
      if (!AuthManager.isAuthenticated) {
        return false;
      }
      const resolvedProfileId = resolveProfileId(profileId);
      const syncState = savedLibraryRepository.getSyncState(resolvedProfileId);
      const upserts = syncState.items.filter((item) => item.pendingUpsert === true);
      const deletes = syncState.pendingDeletes.map(deleteKeyFromPending).filter(Boolean);
      if (!upserts.length && !deletes.length) {
        savedLibraryRepository.acknowledgePush(syncState.revision, resolvedProfileId);
        return true;
      }
      const originClientId = getSyncClientId();
      await forEachBatch(upserts, (batch) =>
        SupabaseApi.rpc(
          PUSH_ITEMS_RPC,
          {
            p_profile_id: resolvedProfileId,
            p_items: batch.map(toRemoteItem),
            p_origin_client_id: originClientId
          },
          true
        )
      );
      await forEachBatch(deletes, (batch) =>
        SupabaseApi.rpc(
          DELETE_ITEMS_RPC,
          { p_profile_id: resolvedProfileId, p_keys: batch, p_origin_client_id: originClientId },
          true
        )
      );
      savedLibraryRepository.acknowledgePush(syncState.revision, resolvedProfileId);
      return true;
    } catch (error) {
      console.warn("Saved library sync push failed", error);
      return false;
    }
  }
};
