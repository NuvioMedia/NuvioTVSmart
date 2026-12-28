import { I18n } from "../../i18n/index.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import {
  watchedItemIdentityValues,
  watchedItemMediaType,
  watchedItemsShareIdentity
} from "../../data/repository/watchedIdentity.js";
import { isItemInLibrary } from "../../core/tracking/libraryBadgeIndex.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function watchedBadgeLabel() {
  return I18n.t("episodes_cd_watched", {}, { fallback: "Watched" });
}

function watchedTitleIdentityKey(identity, mediaType) {
  return mediaType ? `${mediaType}\u0000${identity}` : identity;
}

// Android WatchedSeriesStateHolder: a watched mark still being saved shows its badge at once.
// It changes only what is displayed, so a failure just reveals the saved state again.
const pendingToggles = new Set();

function pendingToggleFor(item) {
  const profileId = ProfileManager.getActiveProfileId();
  return (
    Array.from(pendingToggles).find(
      (toggle) => toggle.profileId === profileId && watchedItemsShareIdentity(toggle.item, item)
    ) || null
  );
}

/** Null while an earlier mark of the same title is still being saved. */
export function beginWatchedToggle(item, watched) {
  if (pendingToggleFor(item)) return null;
  const toggle = { item, watched, profileId: ProfileManager.getActiveProfileId() };
  pendingToggles.add(toggle);
  return toggle;
}

export function finishWatchedToggle(toggle) {
  pendingToggles.delete(toggle);
}

function watchedTitleKeys(item) {
  const mediaType = watchedItemMediaType(item);
  return Array.from(watchedItemIdentityValues(item)).map((value) =>
    watchedTitleIdentityKey(value, mediaType)
  );
}

export function buildWatchedTitleIdSet(watchedItems = []) {
  const titleIds = new Set();
  (Array.isArray(watchedItems) ? watchedItems : [])
    .filter((item) => item?.season == null && item?.episode == null)
    .forEach((item) => {
      watchedTitleKeys(item).forEach((key) => titleIds.add(key));
    });
  // The sets are compared to decide whether a screen has to draw its badges again.
  const profileId = ProfileManager.getActiveProfileId();
  pendingToggles.forEach((toggle) => {
    if (toggle.profileId !== profileId) return;
    watchedTitleKeys(toggle.item).forEach((key) =>
      titleIds[toggle.watched ? "add" : "delete"](key)
    );
  });
  return titleIds;
}

export function isTitleItemWatched(item = {}, watchedTitleIds = null) {
  if (pendingToggles.size) {
    const pending = pendingToggleFor(item);
    if (pending) return pending.watched;
  }
  if (!watchedTitleIds || typeof watchedTitleIds.has !== "function") {
    return false;
  }
  const mediaType = watchedItemMediaType(item);
  const identities = Array.from(watchedItemIdentityValues(item));
  if (mediaType) {
    return identities.some(
      (id) => watchedTitleIds.has(watchedTitleIdentityKey(id, mediaType)) || watchedTitleIds.has(id)
    );
  }
  return identities.some(
    (id) =>
      watchedTitleIds.has(id) ||
      watchedTitleIds.has(watchedTitleIdentityKey(id, "movie")) ||
      watchedTitleIds.has(watchedTitleIdentityKey(id, "series"))
  );
}

export function renderWatchedBadgeGlyph(className = "title-watched-badge-svg") {
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z" fill="currentColor"/></svg>`;
}

export function renderTitleWatchedBadge({
  className = "title-watched-badge",
  iconClassName = "title-watched-badge-svg"
} = {}) {
  return `<span class="${className}" aria-label="${escapeHtml(watchedBadgeLabel())}">${renderWatchedBadgeGlyph(iconClassName)}</span>`;
}

function libraryBadgeLabel() {
  return I18n.t("cd_in_library", {}, { fallback: "In library" });
}

export function renderTitleLibraryBadge({ className = "title-library-badge" } = {}) {
  return `<span class="${className}" aria-label="${escapeHtml(libraryBadgeLabel())}"><svg class="title-library-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2Z" fill="currentColor"/></svg></span>`;
}

// Android ContentCard: the watched check wins; otherwise a library title shows
// the bookmark badge.
export function renderTitleStatusBadge(item = {}, watchedTitleIds = null, libraryBadgeEnabled) {
  if (isTitleItemWatched(item, watchedTitleIds)) {
    return renderTitleWatchedBadge();
  }
  return isItemInLibrary(item, libraryBadgeEnabled) ? renderTitleLibraryBadge() : "";
}

/** Redraws only the status badges of a rendered poster grid, keeping its cards and their focus. */
export function updateRenderedTitleBadges(container, items, watchedTitleIds) {
  container?.querySelectorAll(".seeall-card.focusable").forEach((card) => {
    const item = items?.[Number(card.dataset.itemIndex)];
    const posterWrap = card.querySelector(".seeall-card-poster-wrap");
    if (!item || !posterWrap) {
      return;
    }
    const badge = posterWrap.querySelector(".title-watched-badge, .title-library-badge");
    const markup = renderTitleStatusBadge(item, watchedTitleIds);
    if (!markup) {
      badge?.remove();
      return;
    }
    const wantedClass = markup.includes("title-library-badge")
      ? "title-library-badge"
      : "title-watched-badge";
    if (!badge?.classList.contains(wantedClass)) {
      badge?.remove();
      posterWrap.insertAdjacentHTML("beforeend", markup);
    }
  });
}
