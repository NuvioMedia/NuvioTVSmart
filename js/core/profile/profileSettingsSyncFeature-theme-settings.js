import { accentColorForTheme, ThemeStore } from "../../data/local/themeStore.js";
import { encodeCustomThemeColors, parseCustomThemeColors } from "../util/customThemeColors.js";

import { normalizeFeaturePayload, stringOrNull, booleanOrNull } from "./profileSettingsSyncServiceHelpers-01-pull-rpc.js";

export const theme_settings = {
  export(profileId) {
    const theme = ThemeStore.getForProfile(profileId);
    return {
      selected_theme: String(theme.themeName || "WHITE").toUpperCase(),
      custom_theme_colors: encodeCustomThemeColors(theme.customThemeColors),
      selected_font: String(theme.fontFamily || "INTER").toUpperCase(),
      amoled_mode: Boolean(theme.amoledMode),
      amoled_surfaces_mode: Boolean(theme.amoledSurfacesMode),
      settings_ui_style: String(theme.settingsUiStyle || "CLASSIC").toUpperCase()
    };
  },
  project(rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const projected = {};
    if (stringOrNull(raw.selected_theme)) {
      projected.selected_theme = String(raw.selected_theme).toUpperCase();
    }
    const customColors = parseCustomThemeColors(raw.custom_theme_colors);
    if (customColors) projected.custom_theme_colors = customColors.join(",");
    if (stringOrNull(raw.selected_font)) {
      projected.selected_font = String(raw.selected_font).toUpperCase();
    }
    if (booleanOrNull(raw.amoled_mode) != null) {
      projected.amoled_mode = Boolean(raw.amoled_mode);
    }
    if (booleanOrNull(raw.amoled_surfaces_mode) != null) {
      projected.amoled_surfaces_mode = Boolean(raw.amoled_surfaces_mode);
    }
    if (stringOrNull(raw.settings_ui_style)) projected.settings_ui_style = String(raw.settings_ui_style).toUpperCase();
    return projected;
  },
  import(profileId, rawFeature = {}) {
    const raw = normalizeFeaturePayload(rawFeature);
    const partial = {};
    const currentTheme = ThemeStore.getForProfile(profileId);
    const customColors = parseCustomThemeColors(raw.custom_theme_colors);
    if (customColors) partial.customThemeColors = encodeCustomThemeColors(customColors);
    if (stringOrNull(raw.selected_theme)) {
      const selectedTheme = String(raw.selected_theme).toUpperCase();
      partial.themeName = selectedTheme;
      partial.accentColor =
        selectedTheme === "CUSTOM"
          ? customColors?.[1] || parseCustomThemeColors(currentTheme.customThemeColors)?.[1] || accentColorForTheme("WHITE")
          : accentColorForTheme(selectedTheme);
    } else if (customColors && String(currentTheme.themeName || "").toUpperCase() === "CUSTOM") {
      partial.accentColor = customColors[1];
    }
    if (stringOrNull(raw.selected_font)) {
      partial.fontFamily = String(raw.selected_font).toUpperCase();
    }
    if (booleanOrNull(raw.amoled_mode) != null) {
      partial.amoledMode = Boolean(raw.amoled_mode);
    }
    if (booleanOrNull(raw.amoled_surfaces_mode) != null) {
      partial.amoledSurfacesMode = Boolean(raw.amoled_surfaces_mode);
    }
    if (stringOrNull(raw.settings_ui_style)) partial.settingsUiStyle = String(raw.settings_ui_style).toUpperCase();
    if (!Object.keys(partial).length) {
      return false;
    }
    ThemeStore.setForProfile(profileId, partial, { silentSync: true });
    return true;
  }
};
