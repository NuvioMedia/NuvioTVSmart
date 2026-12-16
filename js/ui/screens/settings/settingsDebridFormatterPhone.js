import {
  DebridSettingsStore,
  DEBRID_SETTINGS_DEFAULTS,
  normalizeDebridStreamPreferences
} from "../../../data/local/debridSettingsStore.js";
import { I18n } from "../../../i18n/index.js";
import { openPhoneConfig } from "./phoneConfigSession.js";
import { buildDebridFormatterPage } from "./phonePages/debridFormatterPage.js";

const DETAILED_NAME_TEMPLATE =
  "{stream.resolution::=2160p::or::stream.resolution::=1440p::or::stream.resolution::=1080p::or::stream.resolution::=720p" +
  "::or::stream.quality::exists::or::stream.visualTags::exists::or::stream.tier::exists[\"▶ \"||\"\"]}" +
  "{stream.resolution::=2160p[\"4K\"||\"\"]}{stream.resolution::=1440p[\"QHD\"||\"\"]}" +
  "{stream.resolution::=1080p[\"FHD\"||\"\"]}{stream.resolution::=720p[\"HD\"||\"\"]}" +
  "{stream.quality::exists[\" {stream.quality}\"||\"\"]}{stream.visualTags::exists[\" {stream.visualTags::join(' ')}\"||\"\"]}" +
  "{stream.tier::exists[\" {stream.tier}\"||\"\"]}";

const DETAILED_DESCRIPTION_TEMPLATE = [
  "{stream.title::exists[\"🎬 {stream.title}\"||\"\"]}{stream.year::exists[\" ({stream.year})\"||\"\"]}" +
    "{stream.seasonEpisode::exists[\" {stream.seasonEpisode::join(' ')}\"||\"\"]}{stream.edition::exists[\" · {stream.edition}\"||\"\"]}",
  "{stream.quality::exists[\"📀 {stream.quality}\"||\"\"]}{stream.encode::exists[\" · {stream.encode}\"||\"\"]}" +
    "{stream.network::exists[\" · 📺 {stream.network}\"||\"\"]}",
  "{stream.audioTags::exists[\"🔊 {stream.audioTags::join(' ')}\"||\"\"]}" +
    "{stream.audioChannels::exists[\" {stream.audioChannels::join(' ')}\"||\"\"]}" +
    "{stream.languageEmojis::exists[\" 🌐 {stream.languageEmojis::join(' ')}\"||\"\"]}",
  "{stream.size::>0[\"📦 {stream.size::bytes}\"||\"\"]}{stream.bitrate::exists[\" · {stream.bitrate}\"||\"\"]}" +
    "{stream.age::exists[\" · ⏳ {stream.age}\"||\"\"]}",
  "{service.shortName::exists[\"⚡ {service.shortName}\"||\"\"]}{stream.indexer::exists[\" · 🔎 {stream.indexer}\"||\"\"]}" +
    "{stream.releaseGroup::exists[\" · 🏷️ {stream.releaseGroup}\"||\"\"]}"
].join("\n");

/** Android DebridFormatterConfigServer routes, on the TV's own store. */
export async function handleDebridFormatterPhoneRequest({ method, path, body }) {
  if (method === "GET" && path === "/api/settings") {
    const settings = DebridSettingsStore.get();
    return {
      json: {
        settings: {
          nameTemplate: settings.streamNameTemplate,
          descriptionTemplate: settings.streamDescriptionTemplate,
          streamPreferences: settings.streamPreferences
        },
        defaults: {
          nameTemplate: DEBRID_SETTINGS_DEFAULTS.streamNameTemplate,
          descriptionTemplate: DEBRID_SETTINGS_DEFAULTS.streamDescriptionTemplate,
          streamPreferences: normalizeDebridStreamPreferences({})
        },
        presets: {
          detailed: {
            nameTemplate: DETAILED_NAME_TEMPLATE,
            descriptionTemplate: DETAILED_DESCRIPTION_TEMPLATE
          }
        }
      }
    };
  }
  if (method === "POST" && path === "/api/settings") {
    const payload = body || {};
    if (typeof payload.nameTemplate !== "string" || typeof payload.descriptionTemplate !== "string") {
      return {
        status: 400,
        json: { error: I18n.t("web_debrid_error_templates_required", {}, "Both templates are required") }
      };
    }
    const current = DebridSettingsStore.get();
    const streamPreferences = normalizeDebridStreamPreferences(
      payload.streamPreferences || current.streamPreferences
    );
    DebridSettingsStore.setStreamPreferences(streamPreferences);
    DebridSettingsStore.set({
      streamNameTemplate: payload.nameTemplate,
      streamDescriptionTemplate: payload.descriptionTemplate
    });
    return { json: { status: "saved" } };
  }
  return { status: 404, json: { error: "Not found" } };
}

/** Android DebridSettingsViewModel.startFormatterQrMode. */
export function openDebridFormatterPhoneConfig(screen, returnFocusKey) {
  return openPhoneConfig(screen, {
    buildPage: buildDebridFormatterPage,
    title: I18n.t("debrid_formatter_title"),
    instruction: I18n.t("debrid_formatter_qr_instruction"),
    returnFocusKey,
    handle: handleDebridFormatterPhoneRequest,
    onClose: () => void screen.render?.({ refreshModel: true })
  });
}
