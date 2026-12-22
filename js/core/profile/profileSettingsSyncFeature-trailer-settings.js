import { LayoutPreferences } from "../../data/local/layoutPreferences.js";

import { PlayerSettingsStore } from "../../data/local/playerSettingsStore.js";

import { normalizeFeaturePayload, booleanOrNull, numberOrNull } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const trailer_settings = {
  export(profileId) {
    const settings = PlayerSettingsStore.getForProfile(profileId);
    const layout = LayoutPreferences.getForProfile(profileId);
    return {
      trailer_enabled: Boolean(settings.trailerAutoplay),
      trailer_delay_seconds: Math.min(15, Math.max(0, Number(settings.trailerDelaySeconds ?? 7) || 0)),
      trailer_subtitles_enabled: settings.trailerSubtitles === true,
      trailer_play_in_background: layout.trailerPlayInBackground === true,
      trailer_pause_on_scroll: layout.trailerPauseOnScroll !== false
    };
  },
  project(rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const projected = {};
    if (booleanOrNull(raw.trailer_enabled) != null) {
      projected.trailer_enabled = Boolean(raw.trailer_enabled);
    }
    if (numberOrNull(raw.trailer_delay_seconds) != null)
      projected.trailer_delay_seconds = Math.min(15, Math.max(0, Math.trunc(Number(raw.trailer_delay_seconds))));
    if (booleanOrNull(raw.trailer_subtitles_enabled) != null) {
      projected.trailer_subtitles_enabled = Boolean(raw.trailer_subtitles_enabled);
    }
    ["trailer_play_in_background", "trailer_pause_on_scroll"].forEach((key) => {
      if (booleanOrNull(raw[key]) != null) projected[key] = Boolean(raw[key]);
    });
    return projected;
  },
  import(profileId, rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const layoutPartial = {};
    if (booleanOrNull(raw.trailer_play_in_background) != null) {
      layoutPartial.trailerPlayInBackground = Boolean(raw.trailer_play_in_background);
    }
    if (booleanOrNull(raw.trailer_pause_on_scroll) != null) {
      layoutPartial.trailerPauseOnScroll = Boolean(raw.trailer_pause_on_scroll);
    }
    if (Object.keys(layoutPartial).length) {
      LayoutPreferences.setForProfile(profileId, layoutPartial, { silentSync: true });
    }
    if (
      booleanOrNull(raw.trailer_enabled) == null &&
      numberOrNull(raw.trailer_delay_seconds) == null &&
      booleanOrNull(raw.trailer_subtitles_enabled) == null
    ) {
      return Object.keys(layoutPartial).length > 0;
    }
    PlayerSettingsStore.setForProfile(
      profileId,
      {
        ...(booleanOrNull(raw.trailer_enabled) != null ? { trailerAutoplay: Boolean(raw.trailer_enabled) } : {}),
        ...(numberOrNull(raw.trailer_delay_seconds) != null ? { trailerDelaySeconds: Number(raw.trailer_delay_seconds) } : {}),
        ...(booleanOrNull(raw.trailer_subtitles_enabled) != null ? { trailerSubtitles: Boolean(raw.trailer_subtitles_enabled) } : {})
      },
      { silentSync: true }
    );
    return true;
  }
};
