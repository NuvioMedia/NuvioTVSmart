import { StreamBadgeSettingsStore } from "../../data/local/streamBadgeSettingsStore.js";

import { parseStreamBadgeRulesFromPayload, normalizeStreamBadgeRules } from "../../core/streams/streamBadgeRules.js";

import { normalizeFeaturePayload, booleanOrNull, booleanFromAnyKey } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const stream_badge_settings = {
  export(profileId) {
    const settings = StreamBadgeSettingsStore.getForProfile(profileId);
    const rules = normalizeStreamBadgeRules(settings.rules);
    return {
      stream_badge_rules: rules.imports.length ? JSON.stringify(rules) : "",
      show_file_size_badges: settings.showFileSizeBadges !== false,
      show_addon_logo: settings.showAddonLogo !== false,
      show_badges_in_player: settings.showInPlayer === true,
      player_badge_source: settings.playerBadgeSource || "",
      stream_badge_placement: settings.badgePlacement === "TOP" ? "TOP" : "BOTTOM"
    };
  },
  project(rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const projected = {};
    projected.stream_badge_rules = String(raw.stream_badge_rules || "").trim();
    projected.show_file_size_badges = booleanFromAnyKey(raw, ["show_file_size_badges"]) ?? true;
    projected.show_addon_logo = booleanFromAnyKey(raw, ["show_addon_logo"]) ?? true;
    projected.show_badges_in_player = booleanFromAnyKey(raw, ["show_badges_in_player"]) ?? false;
    projected.player_badge_source = String(raw.player_badge_source || "").trim();
    projected.stream_badge_placement =
      String(raw.stream_badge_placement || raw.badge_placement || raw.badgePlacement || "")
        .trim()
        .toUpperCase() === "TOP"
        ? "TOP"
        : "BOTTOM";
    return projected;
  },
  import(profileId, rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const partial = {};
    if (raw.stream_badge_rules != null) {
      const normalizedRules = parseStreamBadgeRulesFromPayload(raw.stream_badge_rules, "Pasted badge rules");
      partial.rules = normalizedRules || { imports: [] };
    }
    if (booleanOrNull(raw.show_file_size_badges) != null) {
      partial.showFileSizeBadges = Boolean(raw.show_file_size_badges);
    }
    if (booleanOrNull(raw.show_addon_logo) != null) {
      partial.showAddonLogo = Boolean(raw.show_addon_logo);
    }
    if (booleanOrNull(raw.show_badges_in_player) != null) partial.showInPlayer = Boolean(raw.show_badges_in_player);
    if (raw.player_badge_source != null) partial.playerBadgeSource = String(raw.player_badge_source).trim();
    const badgePlacement = String(raw.stream_badge_placement ?? raw.badge_placement ?? raw.badgePlacement ?? "")
      .trim()
      .toUpperCase();
    if (badgePlacement === "TOP" || badgePlacement === "BOTTOM") {
      partial.badgePlacement = badgePlacement;
    }
    if (!Object.keys(partial).length) {
      return false;
    }
    StreamBadgeSettingsStore.setForProfile(profileId, partial, { silentSync: true });
    return true;
  }
};
