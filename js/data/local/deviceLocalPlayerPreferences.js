import { LocalStore } from "../../core/storage/localStore.js";
import { DEFAULT_ASPECT_MODE, normalizeAspectMode } from "../../core/player/playerAspect.js";

const KEY = "deviceLocalPlayerPreferences";

function readPreferences() {
  const value = LocalStore.get(KEY, {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export const DeviceLocalPlayerPreferences = {
  getAspectMode() {
    return normalizeAspectMode(readPreferences().aspectMode || DEFAULT_ASPECT_MODE);
  },

  setAspectMode(mode) {
    const next = {
      ...readPreferences(),
      aspectMode: normalizeAspectMode(mode)
    };
    LocalStore.set(KEY, next);
    return next.aspectMode;
  },

  // Android DeviceLocalPlayerPreferences: the Advanced setting makes the HUD button available in
  // stream info, and the button turns the HUD itself on and off. Both stay on this TV.
  isPlayerStatsHudButtonEnabled() {
    return readPreferences().playerStatsHudEnabled === true;
  },

  setPlayerStatsHudButtonEnabled(enabled) {
    const next = { ...readPreferences(), playerStatsHudEnabled: Boolean(enabled) };
    if (!enabled) next.playerStatsHudActive = false;
    LocalStore.set(KEY, next);
  },

  isPlayerStatsHudActive() {
    return readPreferences().playerStatsHudActive === true;
  },

  setPlayerStatsHudActive(active) {
    LocalStore.set(KEY, { ...readPreferences(), playerStatsHudActive: Boolean(active) });
  }
};
