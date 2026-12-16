/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";
import { openStreamBadgePhoneConfig } from "./settingsStreamBadgePhone.js";

export function createSettingsScreenMethods09() {
  const {
    StreamBadgeSettingsStore,
    getStreamBadgePreviewSections,
    normalizeStreamBadgeChipColor,
    STREAM_BADGE_IMPORT_LIMIT,
    SECTION_META,
    t,
    escapeHtml
  } = internals;

  return {
    renderIntegrationSection(model) {
      if (this.integrationView && this.integrationView !== "hub") {
        return this.renderIntegrationDetail(model, this.integrationView);
      }
      return this.renderIntegrationHub();
    },
    // Android LayoutStreamsSection, shown as the Layout "Streams" group.
    renderStreamsGroupBody(model) {
      const badgeSettings = model.streamBadgeSettings || StreamBadgeSettingsStore.get();
      const rules = badgeSettings.rules || { imports: [] };
      const imports = Array.isArray(rules.imports) ? rules.imports : [];

      this.actionMap.set("streams:toggle:sizeBadges", () => {
        StreamBadgeSettingsStore.setShowFileSizeBadges(!badgeSettings.showFileSizeBadges);
      });

      this.actionMap.set("streams:toggle:addonLogo", () => {
        StreamBadgeSettingsStore.setShowAddonLogo(!badgeSettings.showAddonLogo);
      });

      const badgePlacement =
        String(badgeSettings.badgePlacement || "BOTTOM")
          .trim()
          .toUpperCase() === "TOP"
          ? "TOP"
          : "BOTTOM";
      const badgePlacementOptions = [
        { id: "BOTTOM", label: t("settings_stream_badge_position_bottom", {}, "Bottom") },
        { id: "TOP", label: t("settings_stream_badge_position_top", {}, "Top") }
      ];
      this.actionMap.set("streams:badgePlacement", () => {
        this.openOptionDialog({
          title: t("settings_stream_badge_position_dialog_title", {}, "Badge position"),
          subtitle: t("settings_stream_badge_position_dialog_description", {}, "Select where stream badges appear on stream cards."),
          options: badgePlacementOptions,
          selectedId: badgePlacement,
          returnFocusKey: "streams:badgePlacement",
          onSelect: (option) => StreamBadgeSettingsStore.setBadgePlacement(option.id)
        });
      });

      const hasBadgeImport = imports.length > 0;
      const playerPackSource = String(badgeSettings.playerBadgeSource || "").trim();
      const playerPack = imports.find(
        (entry) =>
          String(entry?.sourceUrl || "")
            .trim()
            .toLowerCase() === playerPackSource.toLowerCase()
      );
      this.actionMap.set("streams:toggle:playerBadges", () => {
        if (!hasBadgeImport) {
          return;
        }
        StreamBadgeSettingsStore.setShowInPlayer(!badgeSettings.showInPlayer);
      });
      const playerBadgeOptions = [
        { id: "", label: t("settings_stream_player_badges_same", {}, "Same as stream badges") },
        ...imports.map((entry) => ({ id: entry.sourceUrl, label: entry.sourceUrl }))
      ];
      this.actionMap.set("streams:playerBadgeSource", () => {
        this.openOptionDialog({
          title: t("settings_stream_player_badges_title", {}, "Player badges"),
          subtitle: t("settings_stream_player_badges_description", {}, "Choose the badge pack the player uses."),
          options: playerBadgeOptions,
          selectedId: badgeSettings.playerBadgeSource || "",
          returnFocusKey: "streams:playerBadgeSource",
          onSelect: (option) => StreamBadgeSettingsStore.setPlayerBadgeSource(option.id)
        });
      });

      const enabledFilterCount = imports.reduce(
        (total, importItem) =>
          total + (Array.isArray(importItem?.filters) ? importItem.filters.filter((filter) => filter?.isEnabled !== false).length : 0),
        0
      );
      // Android: the badge URLs are edited on the phone through a QR.
      this.actionMap.set("streams:configure", () => {
        void openStreamBadgePhoneConfig(this, "streams:configure");
      });

      return `
              ${this.renderSectionLabel(t("settings_stream_badges_section"))}
              ${this.renderToggleRow({
                focusKey: "streams:toggle:sizeBadges",
                title: t("settings_stream_size_badges_title"),
                subtitle: t("settings_stream_size_badges_description"),
                checked: badgeSettings.showFileSizeBadges !== false
              })}
              ${this.renderActionRow({
                focusKey: "streams:badgePlacement",
                title: t("settings_stream_badge_position_title"),
                value: badgePlacementOptions.find((option) => option.id === badgePlacement)?.label || badgePlacementOptions[0].label
              })}
              ${this.renderActionRow({
                focusKey: "streams:configure",
                title: t("settings_stream_badge_urls_title"),
                subtitle: hasBadgeImport
                  ? t("settings_fusion_badges_summary", [imports.length, STREAM_BADGE_IMPORT_LIMIT, enabledFilterCount])
                  : t("settings_fusion_badges_empty")
              })}
              ${this.renderToggleRow({
                focusKey: "streams:toggle:playerBadges",
                title: t("settings_stream_badges_in_player_title"),
                subtitle: t("settings_stream_badges_in_player_description"),
                checked: badgeSettings.showInPlayer === true,
                disabled: !hasBadgeImport
              })}
              ${
                badgeSettings.showInPlayer === true && hasBadgeImport
                  ? this.renderActionRow({
                      focusKey: "streams:playerBadgeSource",
                      title: t("settings_stream_player_badges_title"),
                      subtitle: playerPack?.sourceUrl || playerBadgeOptions[0].label
                    })
                  : ""
              }
              ${this.renderSectionLabel(t("settings_stream_display_section"))}
              ${this.renderToggleRow({
                focusKey: "streams:toggle:addonLogo",
                title: t("settings_stream_addon_logo_title"),
                subtitle: t("settings_stream_addon_logo_description"),
                checked: badgeSettings.showAddonLogo === true
              })}
        `;
    }
  };
}
