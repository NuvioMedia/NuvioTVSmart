import { AnimeSkipSettingsStore } from "../../data/local/animeSkipSettingsStore.js";

import { normalizeFeaturePayload, booleanOrNull } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const animeskip_settings = {
  export(profileId) {
    const settings = AnimeSkipSettingsStore.getForProfile(profileId);
    return {
      animeskip_enabled: Boolean(settings.enabled),
      animeskip_client_id: String(settings.clientId || "").trim()
    };
  },
  project(rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const projected = {};
    if (booleanOrNull(raw.animeskip_enabled) != null) {
      projected.animeskip_enabled = Boolean(raw.animeskip_enabled);
    }
    if (raw.animeskip_client_id != null) {
      projected.animeskip_client_id = String(raw.animeskip_client_id || "").trim();
    }
    return projected;
  },
  import(profileId, rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const partial = {};
    if (booleanOrNull(raw.animeskip_enabled) != null) {
      partial.enabled = Boolean(raw.animeskip_enabled);
    }
    if (raw.animeskip_client_id != null) {
      partial.clientId = String(raw.animeskip_client_id || "").trim();
    }
    if (!Object.keys(partial).length) {
      return false;
    }
    AnimeSkipSettingsStore.setForProfile(profileId, partial, { silentSync: true });
    return true;
  }
};
