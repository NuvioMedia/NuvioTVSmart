import { ExperienceModeStore } from "../../data/local/experienceModeStore.js";

import { normalizeFeaturePayload, booleanOrNull } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const experience_settings = {
  export(profileId) {
    const settings = ExperienceModeStore.getForProfile(profileId);
    return {
      ...(settings.mode ? { mode: settings.mode } : {}),
      addon_setup_skipped: Boolean(settings.addonSetupSkipped)
    };
  },
  project(rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const mode = String(raw.mode || "")
      .trim()
      .toUpperCase();
    return {
      ...(mode === "ESSENTIAL" || mode === "ADVANCED" ? { mode } : {}),
      ...(booleanOrNull(raw.addon_setup_skipped) != null ? { addon_setup_skipped: Boolean(raw.addon_setup_skipped) } : {})
    };
  },
  import(profileId, rawFeature = {}) {
    const projected = this.project(rawFeature);
    if (!Object.keys(projected).length) return false;
    ExperienceModeStore.setForProfile(
      profileId,
      {
        ...(projected.mode ? { mode: projected.mode } : {}),
        ...(Object.prototype.hasOwnProperty.call(projected, "addon_setup_skipped")
          ? { addonSetupSkipped: projected.addon_setup_skipped }
          : {})
      },
      { silentSync: true }
    );
    return true;
  }
};
