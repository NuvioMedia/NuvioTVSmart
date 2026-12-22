import { LocalStore } from "../../../core/storage/localStore.js";

import { SETTINGS_UI_STATE_KEY } from "./settingsScreenHelpers-01-settings-ui-state-key.js";

export function createDefaultExpandedState(sectionId) {
  if (sectionId === "layout") {
    return {
      homeLayout: false,
      homeContent: false,
      sidebar: false,
      continueWatching: false,
      detailPage: false,
      focusedPoster: false,
      posterCard: false,
      cardDepth: false,
      streams: false,
      customPosters: false
    };
  }

  if (sectionId === "playback") {
    return {
      upNext: false,
      skip: false,
      interface: false,
      stream: false,
      audio: false,
      subtitles: false,
      buffer: false,
      p2p: false
    };
  }

  return {};
}

export function normalizeExpandedState(sectionId, value) {
  const defaults = createDefaultExpandedState(sectionId);
  if (!value || typeof value !== "object") {
    return { ...defaults };
  }

  const normalized = { ...defaults };
  Object.keys(defaults).forEach((key) => {
    normalized[key] = Boolean(value[key]);
  });
  return normalized;
}

export function normalizeExpandedSections(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    layout: normalizeExpandedState("layout", source.layout),
    playback: normalizeExpandedState("playback", source.playback)
  };
}

export function readSettingsUiState() {
  const state = LocalStore.get(SETTINGS_UI_STATE_KEY, null);
  return {
    activeSection: typeof state?.activeSection === "string" ? state.activeSection : null,
    navIndex: Number.isFinite(state?.navIndex) ? state.navIndex : null,
    railScrollTop: Number.isFinite(state?.railScrollTop) ? Math.max(0, state.railScrollTop) : 0,
    contentFocusKey: typeof state?.contentFocusKey === "string" ? state.contentFocusKey : null,
    appearanceThemeFocusKey: typeof state?.appearanceThemeFocusKey === "string" ? state.appearanceThemeFocusKey : null,
    integrationView: typeof state?.integrationView === "string" ? state.integrationView : "hub",
    expandedSections: normalizeExpandedSections(state?.expandedSections)
  };
}

export function isAppearanceThemeFocusKey(focusKey) {
  return String(focusKey || "").startsWith("appearance:theme:");
}
