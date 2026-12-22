import { isWatchPartySectionVisible } from "./settingsWatchPartySection.js";

import { SessionStore } from "../../../core/storage/sessionStore.js";

import { ProfileManager } from "../../../core/profile/profileManager.js";

import { SupabaseApi } from "../../../data/remote/supabase/supabaseApi.js";

import { getScrollMax, getScrollPosition } from "./settingsScreenHelpers-07-normalize-tmdb-language-code.js";
import { SECTION_META } from "./settingsScreenHelpers-03-clamp-subtitle-text-opacity.js";
import { arePluginsSupported } from "./settingsScreenHelpers-04-row-icons.js";

function toggleIndicatorState(frame, container, backward, forward) {
  if (container._settingsCanScrollBackward !== backward) {
    container._settingsCanScrollBackward = backward;
    frame.classList.toggle("can-scroll-backward", backward);
  }
  if (container._settingsCanScrollForward !== forward) {
    container._settingsCanScrollForward = forward;
    frame.classList.toggle("can-scroll-forward", forward);
  }
}

function settingsIndicatorFrame(container) {
  // Only the scroll containers that own an indicator may update it. Nested
  // scrollers (group card fill, supporters list, dialogs) must not drive the
  // outer content frame, or their metrics would hide the wrong chevrons.
  if (container.classList?.contains("settings-content")) {
    return container.closest?.(".settings-content-frame") || null;
  }
  if (container.classList?.contains("settings-trakt-scroll-area")) {
    return container.closest?.(".settings-trakt-scroll-frame") || null;
  }
  if (container.classList?.contains("settings-theme-row")) {
    return container.closest?.(".settings-horizontal-scroll-frame") || null;
  }
  return null;
}

export function updateSettingsScrollIndicators(container, metrics = null) {
  if (!container) {
    return;
  }

  const frame = settingsIndicatorFrame(container);
  if (!frame) {
    return;
  }

  container._settingsIndicatorFrame = frame;
  const horizontal = container.classList.contains("settings-theme-row");
  const axis = horizontal ? "x" : "y";
  const maxScroll = Number.isFinite(metrics?.maxScroll) ? metrics.maxScroll : getScrollMax(container, axis);
  const position = Number.isFinite(metrics?.position) ? metrics.position : getScrollPosition(container, axis);
  toggleIndicatorState(frame, container, position > 1, maxScroll > 1 && position < maxScroll - 1);
}

export function updateSettingsScrollIndicatorsSoon(container) {
  if (!container) {
    return;
  }
  requestAnimationFrame(() => updateSettingsScrollIndicators(container));
}

export function bindSettingsScrollIndicators(root) {
  if (!root) {
    return;
  }

  root.querySelectorAll?.(".settings-content, .settings-theme-row, .settings-trakt-scroll-area").forEach((container) => {
    if (!container.settingsScrollIndicatorBound) {
      container.settingsScrollIndicatorBound = true;
      container.addEventListener(
        "scroll",
        () => {
          if (container._settingsSpringActiveY || container._settingsSpringActiveX) {
            return;
          }
          updateSettingsScrollIndicators(container);
        },
        {
          passive: true
        }
      );
    }
    updateSettingsScrollIndicatorsSoon(container);
  });
}

export function settingsScrollIndicatorMarkup(axis = "vertical") {
  if (axis === "horizontal") {
    return `
      <span class="settings-scroll-indicator settings-scroll-indicator-left" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false"><path d="M14.6 7.4 10 12l4.6 4.6" /></svg>
      </span>
      <span class="settings-scroll-indicator settings-scroll-indicator-right" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false"><path d="m9.4 7.4 4.6 4.6-4.6 4.6" /></svg>
      </span>
    `;
  }
  return `
    <span class="settings-scroll-indicator settings-scroll-indicator-up" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false"><path d="M7.4 14.6 12 10l4.6 4.6" /></svg>
    </span>
    <span class="settings-scroll-indicator settings-scroll-indicator-down" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false"><path d="m7.4 9.4 4.6 4.6 4.6-4.6" /></svg>
    </span>
  `;
}

export function decodeJwtPayload(token) {
  try {
    const [, payload] = String(token || "").split(".");
    if (!payload) {
      return null;
    }
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function getSessionEmail() {
  const payload = decodeJwtPayload(SessionStore.accessToken);
  return String(payload?.email || payload?.user_metadata?.email || "").trim() || null;
}

export async function fetchAccountSyncOverview() {
  const response = await SupabaseApi.rpc("get_sync_overview", {}, true);
  const source = response && typeof response === "object" && !Array.isArray(response) ? response : {};
  const addons = source.addons && typeof source.addons === "object" ? source.addons : {};
  const plugins = source.plugins && typeof source.plugins === "object" ? source.plugins : {};
  const libraryItems = source.library_items && typeof source.library_items === "object" ? source.library_items : {};
  const watchProgress = source.watch_progress && typeof source.watch_progress === "object" ? source.watch_progress : {};
  const watchedItems = source.watched_items && typeof source.watched_items === "object" ? source.watched_items : {};
  const remoteProfiles = source.profiles && typeof source.profiles === "object" ? source.profiles : {};
  const profiles = await ProfileManager.getProfiles();
  const allProfileIds = Array.from(
    new Set([
      ...Object.keys(addons),
      ...Object.keys(plugins),
      ...Object.keys(libraryItems),
      ...Object.keys(watchProgress),
      ...Object.keys(watchedItems),
      ...Object.keys(remoteProfiles)
    ])
  )
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0)
    .sort((left, right) => left - right);

  const readCount = (bucket, id) => {
    const value = Number(bucket[String(id)] || 0);
    return Number.isFinite(value) ? value : 0;
  };
  const total = (bucket) =>
    Object.values(bucket).reduce((sum, value) => {
      const count = Number(value || 0);
      return sum + (Number.isFinite(count) ? count : 0);
    }, 0);

  return {
    profileCount: Object.keys(remoteProfiles).length,
    totalAddons: total(addons),
    totalPlugins: total(plugins),
    totalLibrary: total(libraryItems),
    totalWatchProgress: total(watchProgress),
    totalWatchedItems: total(watchedItems),
    perProfile: allProfileIds.map((profileId) => {
      const profileIdString = String(profileId);
      const localProfile = profiles.find(
        (profile) => String(profile?.id) === profileIdString || String(profile?.profileIndex) === profileIdString
      );
      const remoteProfile = remoteProfiles[profileIdString] || {};
      return {
        profileId,
        profileName: localProfile?.name || remoteProfile.name || `Profile ${profileId}`,
        avatarColorHex: localProfile?.avatarColorHex || remoteProfile.color || "#1E88E5",
        addons: readCount(addons, profileId),
        plugins: readCount(plugins, profileId),
        library: readCount(libraryItems, profileId),
        watchProgress: readCount(watchProgress, profileId),
        watchedItems: readCount(watchedItems, profileId)
      };
    })
  };
}

export function getVisibleSections(model) {
  const isPrimaryProfileActive = String(model?.activeProfileId || "1") === "1";
  return SECTION_META.filter((section) => {
    if (section.hideFromNav) {
      return false;
    }
    if (section.id === "plugins" && !arePluginsSupported()) {
      return false;
    }
    if (section.id === "account" || section.id === "profiles") {
      return isPrimaryProfileActive;
    }
    if (section.id === "watchParty") {
      return isWatchPartySectionVisible();
    }
    return true;
  });
}

export function getSettingsSectionById(sectionId) {
  return SECTION_META.find((section) => section.id === sectionId) || null;
}
