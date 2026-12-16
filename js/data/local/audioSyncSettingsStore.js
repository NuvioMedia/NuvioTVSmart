import { LocalStore } from "../../core/storage/localStore.js";

const KEY = "audioSyncSettings";
export const AUDIO_SYNC_SAMPLING_MODES = ["OFF", "LOW", "HIGH"];
const DEFAULTS = Object.freeze({
  fallbackEnabled: false,
  samplingMode: "LOW"
});

function normalize(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const mode = String(source.samplingMode || DEFAULTS.samplingMode).trim().toUpperCase();
  return {
    fallbackEnabled: source.fallbackEnabled === true,
    samplingMode: AUDIO_SYNC_SAMPLING_MODES.includes(mode) ? mode : DEFAULTS.samplingMode
  };
}

export const AudioSyncSettingsStore = {
  get() {
    return normalize(LocalStore.get(KEY, DEFAULTS));
  },
  set(partial = {}) {
    const next = normalize({ ...this.get(), ...(partial || {}) });
    LocalStore.set(KEY, next);
    return next;
  },
  setFallbackEnabled(enabled) {
    return this.set({ fallbackEnabled: Boolean(enabled) });
  },
  setSamplingMode(mode) {
    return this.set({ samplingMode: String(mode || "").toUpperCase() });
  }
};
