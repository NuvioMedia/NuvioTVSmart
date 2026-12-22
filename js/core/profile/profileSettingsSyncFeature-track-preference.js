import { TrackPreferencesStore } from "../../data/local/trackPreferencesStore.js";

import { normalizeFeaturePayload } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const track_preference = {
  export(profileId) {
    return TrackPreferencesStore.exportFeaturePayload(profileId);
  },
  project(rawFeature = {}) {
    return normalizeFeaturePayload(rawFeature);
  },
  import(profileId, rawFeature = {}) {
    return TrackPreferencesStore.importFeaturePayload(normalizeFeaturePayload(rawFeature), profileId);
  }
};
