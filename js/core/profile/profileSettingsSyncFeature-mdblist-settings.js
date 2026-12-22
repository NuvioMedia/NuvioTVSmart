import { normalizeMdbListRatingOrder } from "../../data/local/mdbListSettingsStore.js";

import { MdbListSettingsStore } from "../../data/local/mdbListSettingsStore.js";

import { normalizeFeaturePayload, booleanOrNull } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const mdblist_settings = {
  export(profileId) {
    const settings = MdbListSettingsStore.getForProfile(profileId);
    return {
      mdblist_enabled: Boolean(settings.enabled),
      mdblist_show_on_hero: Boolean(settings.showOnHero),
      mdblist_rating_order: settings.ratingOrder.join(","),
      mdblist_api_key: String(settings.apiKey || "").trim(),
      mdblist_show_trakt: settings.showTrakt !== false,
      mdblist_show_imdb: settings.showImdb !== false,
      mdblist_show_tmdb: settings.showTmdb !== false,
      mdblist_show_letterboxd: settings.showLetterboxd !== false,
      mdblist_show_tomatoes: settings.showTomatoes !== false,
      mdblist_show_audience: settings.showAudience !== false,
      mdblist_show_metacritic: settings.showMetacritic !== false,
      mdblist_show_mal: settings.showMal !== false
    };
  },
  project(rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const projected = {};
    if (raw.mdblist_rating_order != null) projected.mdblist_rating_order = normalizeMdbListRatingOrder(raw.mdblist_rating_order).join(",");
    if (booleanOrNull(raw.mdblist_enabled) != null) {
      projected.mdblist_enabled = Boolean(raw.mdblist_enabled);
    }
    if (raw.mdblist_api_key != null) {
      projected.mdblist_api_key = String(raw.mdblist_api_key || "").trim();
    }
    [
      "mdblist_show_on_hero",
      "mdblist_show_trakt",
      "mdblist_show_imdb",
      "mdblist_show_tmdb",
      "mdblist_show_letterboxd",
      "mdblist_show_tomatoes",
      "mdblist_show_audience",
      "mdblist_show_metacritic",
      "mdblist_show_mal"
    ].forEach((key) => {
      if (booleanOrNull(raw[key]) != null) {
        projected[key] = Boolean(raw[key]);
      }
    });
    return projected;
  },
  import(profileId, rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const partial = {};
    if (booleanOrNull(raw.mdblist_show_on_hero) != null) partial.showOnHero = Boolean(raw.mdblist_show_on_hero);
    if (raw.mdblist_rating_order != null) partial.ratingOrder = normalizeMdbListRatingOrder(raw.mdblist_rating_order);
    if (booleanOrNull(raw.mdblist_enabled) != null) {
      partial.enabled = Boolean(raw.mdblist_enabled);
    }
    if (raw.mdblist_api_key != null) {
      partial.apiKey = String(raw.mdblist_api_key || "").trim();
    }
    if (booleanOrNull(raw.mdblist_show_trakt) != null) {
      partial.showTrakt = Boolean(raw.mdblist_show_trakt);
    }
    if (booleanOrNull(raw.mdblist_show_imdb) != null) {
      partial.showImdb = Boolean(raw.mdblist_show_imdb);
    }
    if (booleanOrNull(raw.mdblist_show_tmdb) != null) {
      partial.showTmdb = Boolean(raw.mdblist_show_tmdb);
    }
    if (booleanOrNull(raw.mdblist_show_letterboxd) != null) {
      partial.showLetterboxd = Boolean(raw.mdblist_show_letterboxd);
    }
    if (booleanOrNull(raw.mdblist_show_tomatoes) != null) {
      partial.showTomatoes = Boolean(raw.mdblist_show_tomatoes);
    }
    if (booleanOrNull(raw.mdblist_show_audience) != null) {
      partial.showAudience = Boolean(raw.mdblist_show_audience);
    }
    if (booleanOrNull(raw.mdblist_show_metacritic) != null) {
      partial.showMetacritic = Boolean(raw.mdblist_show_metacritic);
    }
    if (booleanOrNull(raw.mdblist_show_mal) != null) {
      partial.showMal = Boolean(raw.mdblist_show_mal);
    }
    if (!Object.keys(partial).length) {
      return false;
    }
    MdbListSettingsStore.setForProfile(profileId, partial, { silentSync: true });
    return true;
  }
};
