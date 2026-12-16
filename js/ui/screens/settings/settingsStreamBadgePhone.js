import { StreamBadgeSettingsStore } from "../../../data/local/streamBadgeSettingsStore.js";
import {
  normalizeStreamBadgeRules,
  STREAM_BADGE_IMPORT_LIMIT
} from "../../../core/streams/streamBadgeRules.js";
import { I18n } from "../../../i18n/index.js";
import { openPhoneConfig } from "./phoneConfigSession.js";
import { buildStreamBadgePage } from "./phonePages/streamBadgePage.js";

const rulesOf = () => normalizeStreamBadgeRules(StreamBadgeSettingsStore.get().rules);
const error = (message) => ({ status: 400, json: { error: message } });

/** Android StreamBadgeConfigServer routes, on the TV's own store. */
export async function handleStreamBadgePhoneRequest({ method, path, body }) {
  const payload = body || {};
  if (method === "GET" && path === "/api/settings") {
    const settings = StreamBadgeSettingsStore.get();
    return {
      json: {
        settings: {
          streamBadgeRules: rulesOf(),
          showFileSizeBadges: settings.showFileSizeBadges !== false,
          badgePlacement:
            String(settings.badgePlacement || "BOTTOM").toUpperCase() === "TOP" ? "TOP" : "BOTTOM"
        }
      }
    };
  }
  if (method === "POST" && path === "/api/settings") {
    if (payload.streamBadgeRules)
      StreamBadgeSettingsStore.set({ rules: normalizeStreamBadgeRules(payload.streamBadgeRules) });
    if (typeof payload.showFileSizeBadges === "boolean")
      StreamBadgeSettingsStore.setShowFileSizeBadges(payload.showFileSizeBadges);
    if (/^(TOP|BOTTOM)$/i.test(String(payload.badgePlacement || ""))) {
      StreamBadgeSettingsStore.setBadgePlacement(String(payload.badgePlacement).toUpperCase());
    }
    return { json: { status: "saved" } };
  }
  if (method === "POST" && path === "/api/badges/import") {
    const sourceUrl = String(payload.sourceUrl || "").trim();
    const pasted = String(payload.payload || "");
    if (!sourceUrl && !pasted.trim()) return error(I18n.t("web_stream_badge_error_url_required"));
    if (!pasted.trim() && !/^https?:\/\//i.test(sourceUrl))
      return error(I18n.t("web_stream_badge_error_url_scheme"));
    const known = rulesOf().imports.some(
      (item) => String(item.sourceUrl).toLowerCase() === sourceUrl.toLowerCase()
    );
    if (!known && rulesOf().imports.length >= STREAM_BADGE_IMPORT_LIMIT) {
      return error(I18n.t("web_stream_badge_error_import_limit", [STREAM_BADGE_IMPORT_LIMIT]));
    }
    const result = await StreamBadgeSettingsStore.importStreamBadgeRulesFromUrl(
      pasted.trim() || sourceUrl
    );
    if (result.status !== "success")
      return error(result.message || I18n.t("web_stream_badge_import_error"));
    return { json: { status: "imported", streamBadgeRules: rulesOf() } };
  }
  if (method === "POST" && path === "/api/badges/active") {
    StreamBadgeSettingsStore.setActiveStreamBadgeRulesSource(String(payload.sourceUrl || ""));
    return { json: { status: "saved", streamBadgeRules: rulesOf() } };
  }
  if (method === "POST" && path === "/api/badges/delete") {
    StreamBadgeSettingsStore.deleteStreamBadgeRulesSource(String(payload.sourceUrl || ""));
    return { json: { status: "deleted", streamBadgeRules: rulesOf() } };
  }
  return { status: 404, json: { error: "Not found" } };
}

/** Android LayoutSettingsViewModel.startStreamBadgeQrMode. */
export function openStreamBadgePhoneConfig(screen, returnFocusKey) {
  return openPhoneConfig(screen, {
    buildPage: buildStreamBadgePage,
    extra: { STREAM_BADGE_IMPORT_LIMIT },
    title: I18n.t("settings_stream_badge_urls_title"),
    instruction: I18n.t("stream_badge_qr_instruction"),
    returnFocusKey,
    handle: handleStreamBadgePhoneRequest,
    onClose: () => void screen.render?.({ refreshModel: true })
  });
}
