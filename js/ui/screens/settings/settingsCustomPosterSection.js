import { ProfileManager } from "../../../core/profile/profileManager.js";
import { openCustomPosterPhoneConfig } from "./customPosterPhoneConfig.js";
import { Platform } from "../../../platform/index.js";
import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import {
  CUSTOM_POSTER_SCREENS,
  toggleCustomPosterScreen
} from "../../../core/poster/customPosterScreens.js";
import { I18n } from "../../../i18n/index.js";
const t = (key, fallback) => I18n.t(key, {}, fallback);
const escape = (value) =>
  String(value || "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
export function renderCustomPosterSettings() {
  const settings = LayoutPreferences.get();
  const pid = ProfileManager.getActiveProfileId();
  const mount = this.settingsMountToken;
  const current = () =>
    this.isMounted &&
    this.activeSection === "layout" &&
    this.settingsMountToken === mount &&
    ProfileManager.getActiveProfileId() === pid;
  const phoneSupported = Platform.isTv();
  this.actionMap.set("layout:customPosterPhone", async () => {
    if (!current() || this.customPosterPhoneStarting) return;
    this.customPosterPhoneStarting = true;
    this.customPosterPhoneError = false;
    try {
      await openCustomPosterPhoneConfig(this);
    } catch (_) {
      if (current()) this.customPosterPhoneError = true;
    } finally {
      this.customPosterPhoneStarting = false;
    }
  });
  this.actionMap.set("layout:customPosterClear", () => {
    if (!current()) return;
    LayoutPreferences.set({
      customPosterUrlPattern: "",
      customPosterEnabledScreens: CUSTOM_POSTER_SCREENS
    });
    // The Clear row goes away with the pattern.
    this.contentFocusKey = phoneSupported
      ? "layout:customPosterPhone"
      : "layout:toggle:customPosters";
  });
  const screens = CUSTOM_POSTER_SCREENS.filter((screen) => screen !== "tv_recommendations");
  screens.forEach((screen) => {
    this.actionMap.set(`layout:customPosterScreen:${screen}`, () => {
      if (!current()) return;
      LayoutPreferences.set({
        customPosterEnabledScreens: toggleCustomPosterScreen(
          LayoutPreferences.get().customPosterEnabledScreens,
          screen
        )
      });
    });
  });
  const active = Boolean(settings.customPosterUrlPattern);
  const enabledScreens = settings.customPosterEnabledScreens || CUSTOM_POSTER_SCREENS;
  // Android: note, the active pattern, the phone QR row, then Clear and the screens.
  return (
    `<p class="settings-section-note">${escape(t("layout_custom_poster_description"))}</p>` +
    (active
      ? `<div class="settings-custom-poster-pattern">${escape(settings.customPosterUrlPattern)}</div>`
      : "") +
    (phoneSupported
      ? this.renderActionRow({
          focusKey: "layout:customPosterPhone",
          title: t("layout_custom_poster_qr"),
          subtitle: this.customPosterPhoneError
            ? t("web_custom_poster_error_connection")
            : active
              ? t("layout_custom_poster_active")
              : ""
        })
      : "") +
    (active
      ? this.renderActionRow({
          focusKey: "layout:customPosterClear",
          title: t("layout_custom_poster_clear")
        }) +
        `<div class="settings-section-label">${t("settings_card_depth_apply_to", "Apply to")}</div>` +
        screens
          .map((screen) =>
            this.renderToggleRow({
              focusKey: `layout:customPosterScreen:${screen}`,
              title: t(`layout_custom_poster_screen_${screen}`),
              checked: enabledScreens.includes(screen)
            })
          )
          .join("")
      : "")
  );
}
