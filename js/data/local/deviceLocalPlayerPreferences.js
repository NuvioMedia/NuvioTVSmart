import { LocalStore } from "../../core/storage/localStore.js";
import { DEFAULT_ASPECT_MODE, normalizeAspectMode } from "../../core/player/playerAspect.js";

const KEY = "deviceLocalPlayerPreferences";

export const WEBOS_PLAYBACK_BUFFER_OPTIONS = [0, 64, 128, 256];

// Seconds of Android's Initial Buffer. 0 leaves the start to the TV.
export const WEBOS_INITIAL_BUFFER_OPTIONS = [0, 5, 10, 20, 30];

// Android MemoryBudget MIN_CONNECTIONS..MAX_CONNECTIONS.
export const WEBOS_PARALLEL_CONNECTION_OPTIONS = [2, 3, 4];

export function normalizeWebOsPlaybackBufferMb(value) {
  const number = Number(value);
  return number === 64 || number === 128 || number === 256 ? number : 0;
}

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
  },

  // webOS progressive read-ahead buffer size, local to this TV because the RAM
  // budget depends on the device. Auto (0) keeps the native player pipeline.
  getWebOsPlaybackBufferMb() {
    return normalizeWebOsPlaybackBufferMb(readPreferences().webOsPlaybackBufferMb);
  },

  setWebOsPlaybackBufferMb(mb) {
    const next = normalizeWebOsPlaybackBufferMb(mb);
    LocalStore.set(KEY, { ...readPreferences(), webOsPlaybackBufferMb: next });
    return next;
  },

  getWebOsInitialBufferSeconds() {
    const seconds = Number(readPreferences().webOsInitialBufferSeconds);
    return WEBOS_INITIAL_BUFFER_OPTIONS.includes(seconds) ? seconds : 0;
  },

  setWebOsInitialBufferSeconds(seconds) {
    LocalStore.set(KEY, { ...readPreferences(), webOsInitialBufferSeconds: Number(seconds) });
  },

  isWebOsParallelConnectionsEnabled() {
    return readPreferences().webOsParallelConnections === true;
  },

  setWebOsParallelConnectionsEnabled(enabled) {
    LocalStore.set(KEY, { ...readPreferences(), webOsParallelConnections: Boolean(enabled) });
  },

  getWebOsParallelConnectionCount() {
    const count = Number(readPreferences().webOsParallelConnectionCount);
    return WEBOS_PARALLEL_CONNECTION_OPTIONS.includes(count) ? count : 2;
  },

  setWebOsParallelConnectionCount(count) {
    LocalStore.set(KEY, { ...readPreferences(), webOsParallelConnectionCount: Number(count) });
  }
};
