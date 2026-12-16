// Ported from Android UsenetSourcesWebPage.kt + UsenetRankingWebPage.kt + assets/usenet/filters.js.
/* eslint-disable */
import { h, jq as j } from "./phonePageHelpers.js";
import {
  DEFAULT_API_PATH,
  DEFAULT_MOVIE_CATEGORIES,
  DEFAULT_TV_CATEGORIES,
  DEFAULT_USENET_ADDON_NAME_FORMAT,
  USENET_INDEXER_RESULT_CHOICES,
  USENET_INDEXER_TIMEOUT_CHOICES,
  USENET_PRIORITIES,
  formatUsenetAddonName
} from "../../../../data/local/usenetSourcesStore.js";

const RANKING_STYLE = `
  .ranking-note { color: rgba(255,255,255,.6); font-size: .85rem; margin: .5rem 0 1rem; }
  .ranking-section { border: 1px solid #282828; border-radius: 16px; margin: 1rem 0; padding: 1rem; }
  .ranking-section > summary { cursor: pointer; font-weight: 650; padding: .2rem 0; }
  .ranking-section[open] > summary { margin-bottom: 1rem; }
  .ranking-savebar { position: sticky; top: .5rem; z-index: 5; background: rgba(0,0,0,.95); padding: .4rem 0; }
  .ranking-rule > summary { cursor: pointer; font-weight: 550; overflow-wrap: anywhere; }
  .ranking-rule[open] > summary { margin-bottom: 1rem; }
  .ranking-card { background: #111; border: 1px solid #292929; border-radius: 12px; padding: .85rem; margin: .7rem 0; }
  .ranking-controls { display: flex; flex-wrap: wrap; gap: .4rem; margin: .4rem 0 .8rem; }
  .ranking-controls button { border: 1px solid #444; background: transparent; color: #ddd; border-radius: 8px; padding: .45rem .7rem; font: inherit; font-size: .8rem; }
  .ranking-condition { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; margin-top: .75rem; border-top: 1px solid #333; padding-top: .75rem; }
  .ranking-condition .wide { grid-column: 1 / -1; }
  textarea { width: 100%; min-height: 180px; padding: .8rem; border: 1px solid #444; border-radius: 12px; background: #090909; color: #eee; font: .85rem/1.6 ui-monospace, monospace; resize: vertical; }
  .ranking-result { padding: .8rem 0; border-bottom: 1px solid #292929; overflow-wrap: anywhere; }
  .ranking-result b { font-size: .88rem; font-weight: 550; }
  .ranking-result small { display: block; color: #aaa; margin-top: .3rem; }
  #rankingDirty { min-height: 1.4rem; font-size: .8rem; color: #e4c06b; margin-bottom: .5rem; }
  #filtersFields summary { cursor: pointer; font-weight: 600; }
  #filtersFields summary span { display: inline-block; border-radius: .4rem; background: #282828; padding: .15rem .45rem; margin: .15rem; font-size: .85rem; }
  #filtersFields details p { color: #aaa; font-size: .85rem; }
  .filter-picks { max-height: 45vh; overflow-y: auto; }
  #rankingImportFile { margin-top: .8rem; }
  @media (max-width: 420px) { .ranking-controls button { flex-grow: 1; } .ranking-condition { grid-template-columns: 1fr; } }
`;

const RANKING_TEXT_KEYS = {
  priority: "usenet_ranking_priorities",
  direction: "usenet_ranking_order",
  action: "usenet_ranking_action",
  conditions: "usenet_ranking_all",
  field: "usenet_ranking_condition_field",
  operator: "usenet_ranking_condition_operator",
  custom: "usenet_ranking_custom",
  draft: "usenet_ranking_draft",
  customDesc: "usenet_ranking_custom_desc",
  name: "usenet_ranking_name",
  up: "usenet_ranking_up",
  down: "usenet_ranking_down",
  remove: "usenet_ranking_remove",
  tierName: "usenet_ranking_tier_name",
  resolutions: "usenet_ranking_resolutions",
  qualities: "usenet_ranking_qualities",
  ruleName: "usenet_ranking_rule_name",
  enabled: "usenet_ranking_enabled",
  all: "usenet_ranking_all",
  any: "usenet_ranking_any",
  boost: "usenet_ranking_boost",
  exclude: "usenet_ranking_exclude",
  require: "usenet_ranking_require",
  score: "usenet_ranking_score",
  minimum: "usenet_ranking_minimum",
  minimumHint: "usenet_ranking_minimum_hint",
  value: "usenet_ranking_value",
  addCondition: "usenet_ranking_add_condition",
  highest: "usenet_ranking_descending",
  lowest: "usenet_ranking_ascending",
  pending: "usenet_ranking_previewing",
  shown: "usenet_ranking_preview_count",
  excluded: "usenet_ranking_excluded",
  more: "usenet_ranking_more",
  unmatched: "usenet_ranking_unmatched",
  invalid: "usenet_ranking_invalid",
  imported: "usenet_ranking_imported"
};

const RANKING_KEYS = {
  TIER: "usenet_ranking_key_tier",
  SCORE: "usenet_ranking_key_score",
  LANGUAGE: "usenet_ranking_key_language",
  RESOLUTION: "usenet_ranking_key_resolution",
  QUALITY: "usenet_ranking_key_quality",
  SIZE: "usenet_ranking_key_size",
  AGE: "usenet_ranking_key_age",
  INDEXER: "usenet_ranking_key_indexer",
  SIZE_PREFERENCE: "usenet_ranking_key_size_preference"
};

const RANKING_FIELDS = {
  TITLE: "usenet_ranking_field_title",
  GROUP: "usenet_ranking_field_group",
  QUALITY: "usenet_ranking_key_quality",
  RESOLUTION: "usenet_ranking_key_resolution",
  CODEC: "usenet_ranking_field_codec",
  VISUAL: "usenet_ranking_field_visual",
  AUDIO: "usenet_ranking_field_audio",
  LANGUAGE: "usenet_ranking_field_language",
  INDEXER: "usenet_ranking_field_indexer",
  SIZE_GB: "usenet_ranking_key_size",
  AGE_DAYS: "usenet_ranking_field_age",
  MEDIA_TYPE: "usenet_ranking_field_media"
};

const RANKING_OPERATORS = {
  IS: "usenet_ranking_is",
  IS_NOT: "usenet_ranking_is_not",
  CONTAINS: "usenet_ranking_contains",
  MATCHES: "usenet_ranking_matches",
  AT_LEAST: "usenet_ranking_at_least",
  AT_MOST: "usenet_ranking_at_most"
};

const FILTER_TEXT_KEYS = {
  quality: "usenet_filter_quality",
  languages: "usenet_filter_languages",
  source: "usenet_filter_source",
  fields: [
    ["required", "usenet_filter_required", "usenet_filter_required_hint"],
    ["excluded", "usenet_filter_excluded", "usenet_filter_excluded_hint"],
    ["included", "usenet_filter_included", "usenet_filter_included_hint"],
    ["preferred", "usenet_filter_preferred", "usenet_filter_preferred_hint"]
  ],
  languageExclude: "usenet_languages_excluded_hint",
  select: "usenet_sort_criteria",
  smallest: "usenet_sort_smallest",
  oldest: "usenet_sort_oldest"
};

const INDEXER_VARIABLES = [
  ["{indexer.customName}", "usenet_indexer_variable_custom_name"],
  [DEFAULT_USENET_ADDON_NAME_FORMAT, "usenet_indexer_variable_name"],
  ["{indexer.aggregator}", "usenet_indexer_variable_aggregator"],
  ["{indexer.host}", "usenet_indexer_variable_host"],
  ["{indexer.url}", "usenet_indexer_variable_url"],
  ["{indexer.tagline}", "usenet_indexer_variable_tagline"]
];

export function buildUsenetSourcesPage({ t, dirAttrs }) {
  const txt = (key) => t(key);
  const L = {
    appName: t("app_name"),
    sourcesTitle: t("usenet_sources_title"),
    sourcesTitleShort: t("usenet_sources_title"),
    intro: t("usenet_phone_intro"),
    tabsProviders: t("usenet_phone_providers"),
    tabsIndexers: t("usenet_phone_indexers"),
    tabsRanking: t("usenet_ranking_tab"),
    tabsFormatter: t("usenet_phone_formatter"),
    addProvider: t("usenet_add_provider"),
    addIndexer: t("usenet_add_indexer"),
    save: t("action_save"),
    cancel: t("action_cancel"),
    advanced: t("settings_advanced")
  };

  const priorities = USENET_PRIORITIES.map((value) => {
    const label =
      value === 1
        ? t("usenet_priority_highest", [value])
        : value === 5
          ? t("usenet_priority_lowest", [value])
          : String(value);
    return `<option value="${value}">${h(label)}</option>`;
  }).join("");

  const fetchLimits = [-1, 0, ...USENET_INDEXER_RESULT_CHOICES]
    .map((limit) => {
      const label =
        limit === -1
          ? txt("usenet_fetch_default")
          : limit === 0
            ? txt("usenet_fetch_unlimited")
            : String(limit);
      return `<option value="${limit}">${h(label)}</option>`;
    })
    .join("");

  const timeouts = [-1, ...USENET_INDEXER_TIMEOUT_CHOICES]
    .map((seconds) => {
      const label =
        seconds === -1 ? t("usenet_indexer_timeout_default", [25]) : t("usenet_seconds", [seconds]);
      return `<option value="${seconds}">${h(label)}</option>`;
    })
    .join("");

  const exampleCustomName = txt("usenet_indexer_example_custom_name");
  const exampleTagline = txt("usenet_indexer_example_tagline");
  const exampleMetadata = {
    name: "altHUB",
    aggregator: "NZBHydra2",
    host: "hydra.example.com",
    url: "https://hydra.example.com",
    tagline: exampleTagline
  };
  const formatVariables = INDEXER_VARIABLES.map(([token, descriptionKey]) => {
    const example =
      token === "{indexer.customName}"
        ? formatUsenetAddonName(token, exampleCustomName, exampleMetadata)
        : formatUsenetAddonName(token, exampleCustomName, exampleMetadata);
    return `<option value="${h(token)}" data-example="${h(example)}">${h(token)} · ${h(t(descriptionKey))}</option>`;
  }).join("");

  return `<!DOCTYPE html>
<html ${dirAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>${h(L.appName)} - ${h(L.sourcesTitle)}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #000; color: #fff; line-height: 1.5; }
  .page { max-width: 600px; margin: 0 auto; padding: 0 1.25rem 5rem; }
  .header { text-align: center; padding: 2.5rem 0 2rem; border-bottom: 1px solid rgba(255,255,255,0.05); margin-bottom: 2rem; }
  .header img { height: 36px; margin-bottom: 0.5rem; filter: brightness(0) invert(1); opacity: 0.9; }
  .header p { font-size: 0.875rem; font-weight: 300; color: rgba(255,255,255,0.4); }
  .intro { color: rgba(255,255,255,0.5); font-size: 0.875rem; font-weight: 300; margin-bottom: 2rem; }
  .tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem; margin-bottom: 1.5rem; }
  .tab { border: 1px solid rgba(255,255,255,0.12); border-radius: 999px; background: transparent; color: rgba(255,255,255,0.58);
    font: inherit; font-size: 0.875rem; font-weight: 600; padding: 0.8rem 0.4rem; cursor: pointer; }
  .tab.active { background: #fff; border-color: #fff; color: #000; }
  .item { display: block; width: 100%; text-align: start; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
    border-radius: 16px; padding: 0.9rem 1rem; margin-bottom: 0.6rem; color: #fff; font: inherit; cursor: pointer; }
  .item b { display: block; font-weight: 600; }
  .item span { color: rgba(255,255,255,0.45); font-size: 0.8rem; word-break: break-all; }
  .empty { color: rgba(255,255,255,0.35); font-size: 0.875rem; margin-bottom: 1rem; }
  form { display: none; margin-top: 1rem; }
  form.open { display: block; }
  fieldset { border: 0; min-width: 0; }
  .form-title { font-weight: 700; margin-bottom: 1rem; }
  .hint { color: rgba(255,255,255,0.42); font-size: 0.8rem; font-weight: 300; margin: -0.5rem 0 1rem; }
  label { display: block; font-size: 0.72rem; font-weight: 500; color: rgba(255,255,255,0.4); letter-spacing: 0.08em;
    text-transform: uppercase; margin: 0 0 0.4rem; }
  input, select { width: 100%; background: transparent; border: 1px solid rgba(255,255,255,0.15); border-radius: 12px;
    padding: 0.75rem 0.85rem; color: #fff; font: inherit; font-size: 1rem; margin-bottom: 1rem; }
  input:focus, select:focus { outline: none; border-color: rgba(255,255,255,0.5); }
  select option { color: #000; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
  .check { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 1rem; text-transform: none; letter-spacing: 0;
    font-size: 0.9rem; color: rgba(255,255,255,0.75); }
  #iAdvanced summary { cursor: pointer; padding: 0.6rem 0; }
  .check input { width: auto; margin: 0; accent-color: #fff; }
  .actions { display: flex; gap: 0.6rem; margin-top: 0.5rem; }
  .btn { flex: 1; background: transparent; border: 1px solid rgba(255,255,255,0.25); border-radius: 100px; padding: 0.8rem 1rem;
    color: #fff; font: inherit; font-size: 0.875rem; font-weight: 500; cursor: pointer; }
  .btn.primary { background: #fff; color: #000; border-color: #fff; }
  .btn:disabled { opacity: 0.4; }
  .preview { display: block; padding: 0.75rem 0.85rem; border-radius: 12px; background: rgba(255,255,255,0.07);
    color: rgba(255,255,255,0.75); font-size: 0.875rem; overflow-wrap: anywhere; margin-bottom: 1rem; }
  .add { width: 100%; margin-top: 0.4rem; }
  .status { min-height: 1.5rem; margin-top: 1rem; font-size: 0.875rem; text-align: center; color: rgba(135,239,172,0.95); }
  .status.error { color: rgba(207,102,121,0.95); }
${RANKING_STYLE}
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <img src="/logo.png" alt="">
    <p>${h(L.sourcesTitle)}</p>
  </div>
  <div class="intro">${h(L.intro)}</div>
  <div class="tabs">
    <button class="tab active" type="button" data-tab="providers">${h(L.tabsProviders)}</button>
    <button class="tab" type="button" data-tab="indexers">${h(L.tabsIndexers)}</button>
    <button class="tab" type="button" data-tab="ranking">${h(L.tabsRanking)}</button>
    <button class="tab" type="button" data-tab="formatter">${h(L.tabsFormatter)}</button>
  </div>

  <div id="panel-providers">
    <div id="providerList"></div>
    <button class="btn add" type="button" id="addProvider">${h(L.addProvider)}</button>
    <form id="providerForm" autocomplete="off">
      <div class="form-title" id="providerTitle"></div>
      <label for="pName">${h(txt("usenet_source_name"))}</label>
      <input id="pName" required>
      <label for="pHost">${h(txt("usenet_provider_host"))}</label>
      <input id="pHost" autocapitalize="none" spellcheck="false" inputmode="url" required>
      <div class="row">
        <div><label for="pPort">${h(txt("usenet_provider_port"))}</label><input id="pPort" type="number" inputmode="numeric" min="1" max="65535"></div>
        <div><label for="pConnections">${h(txt("usenet_provider_connections"))}</label><input id="pConnections" type="number" inputmode="numeric" min="1" max="4096"></div>
      </div>
      <label class="check"><input type="checkbox" id="pTls"> ${h(txt("usenet_provider_tls"))}</label>
      <label for="pUser">${h(txt("usenet_provider_username"))}</label>
      <input id="pUser" autocapitalize="none" spellcheck="false">
      <label for="pPassword">${h(txt("usenet_provider_password"))}</label>
      <input id="pPassword" type="password" autocomplete="new-password">
      <label for="pPriority">${h(txt("usenet_priority"))}</label>
      <select id="pPriority">${priorities}</select>
      <div class="hint">${h(txt("usenet_provider_priority_hint"))}</div>
      <div class="actions">
        <button class="btn" type="button" data-cancel>${h(L.cancel)}</button>
        <button class="btn" type="button" id="testProvider">${h(txt("usenet_provider_test"))}</button>
        <button class="btn primary" type="submit">${h(L.save)}</button>
      </div>
    </form>
  </div>

  <div id="panel-indexers" hidden>
    <div id="indexerList"></div>
    <button class="btn add" type="button" id="addIndexer">${h(L.addIndexer)}</button>
    <form id="indexerForm" autocomplete="off">
      <div class="form-title" id="indexerTitle"></div>
      <div class="hint" style="margin-top:0">${h(txt("usenet_indexer_hint"))}</div>
      <label for="iName">${h(txt("usenet_source_name"))}</label>
      <input id="iName" required>
      <label for="iUrl">${h(txt("usenet_indexer_url"))}</label>
      <input id="iUrl" type="url" autocapitalize="none" spellcheck="false" placeholder="https://indexer.example" required>
      <label for="iPath">${h(txt("usenet_indexer_api_path"))}</label>
      <input id="iPath" autocapitalize="none" spellcheck="false" placeholder="${DEFAULT_API_PATH}">
      <label for="iKey">${h(txt("usenet_indexer_key"))}</label>
      <input id="iKey" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false">
      <label for="iFetchLimit">${h(txt("usenet_fetch_limit"))}</label>
      <select id="iFetchLimit">${fetchLimits}</select>
      <div class="hint">${h(txt("usenet_fetch_limit_description"))}</div>
      <label for="iPriority">${h(txt("usenet_priority"))}</label>
      <select id="iPriority">${priorities}</select>
      <div class="hint">${h(txt("usenet_indexer_priority_hint"))}</div>
      <label for="iSearchMode">${h(txt("usenet_search_mode"))}</label>
      <select id="iSearchMode">
        <option value="AUTO">${h(txt("usenet_search_auto"))}</option>
        <option value="FORCED_QUERY">${h(txt("usenet_search_forced_query"))}</option>
        <option value="BOTH">${h(txt("usenet_search_both"))}</option>
      </select>
      <div class="hint">${h(txt("usenet_search_mode_hint"))}</div>
      <details id="iAdvanced">
        <summary>${h(L.advanced)}</summary>
        <label class="check"><input type="checkbox" id="iRejectConflicts" aria-describedby="iRejectHint"> ${h(txt("usenet_reject_conflicting_ids"))}</label>
        <div class="hint" id="iRejectHint">${h(txt("usenet_reject_conflicting_ids_hint"))}</div>
        <label class="check"><input type="checkbox" id="iStrictTitle" aria-describedby="iStrictHint"> ${h(txt("usenet_strict_title_matching"))}</label>
        <div class="hint" id="iStrictHint">${h(txt("usenet_strict_title_matching_hint"))}</div>
        <label for="iMovieCats">${h(txt("usenet_indexer_movie_categories"))}</label>
        <input id="iMovieCats" autocapitalize="none" spellcheck="false" placeholder="${DEFAULT_MOVIE_CATEGORIES}">
        <label for="iTvCats">${h(txt("usenet_indexer_tv_categories"))}</label>
        <input id="iTvCats" autocapitalize="none" spellcheck="false" placeholder="${DEFAULT_TV_CATEGORIES}">
        <div class="hint">${h(t("usenet_indexer_categories_hint", [DEFAULT_MOVIE_CATEGORIES, DEFAULT_TV_CATEGORIES]))}</div>
        <label for="iTimeout">${h(txt("usenet_indexer_timeout"))}</label>
        <select id="iTimeout">${timeouts}</select>
        <div class="hint">${h(txt("usenet_indexer_timeout_description"))}</div>
        <label for="iSearchUa">${h(txt("usenet_search_user_agent"))}</label>
        <input id="iSearchUa" autocapitalize="none" spellcheck="false" maxlength="256"
          placeholder="${h(txt("usenet_user_agent_use_global"))}">
        <div class="hint">${h(txt("usenet_indexer_search_user_agent_description"))}</div>
        <label for="iDownloadUa">${h(txt("usenet_download_user_agent"))}</label>
        <input id="iDownloadUa" autocapitalize="none" spellcheck="false" maxlength="256"
          placeholder="${h(txt("usenet_user_agent_use_global"))}">
        <div class="hint">${h(txt("usenet_indexer_download_user_agent_description"))}</div>
      </details>
      <div class="actions">
        <button class="btn" type="button" data-cancel>${h(L.cancel)}</button>
        <button class="btn" type="button" id="testIndexer">${h(txt("usenet_test_indexer"))}</button>
        <button class="btn primary" type="submit">${h(L.save)}</button>
      </div>
    </form>
  </div>

  <div id="panel-ranking" hidden>
    <p class="ranking-note">${h(txt("usenet_ranking_intro"))}</p>
    <label for="rankingPreset">${h(txt("usenet_ranking_title"))}</label>
    <select id="rankingPreset"></select>
    <p class="ranking-note" id="rankingDescription"></p>
    <div id="rankingQuickPreferences">
      <label for="rankingPreferredLanguage">${h(txt("usenet_ranking_language"))}</label>
      <select id="rankingPreferredLanguage"></select>
      <p class="ranking-note">${h(txt("usenet_ranking_language_hint"))}</p>
    </div>
    <div class="ranking-savebar">
      <div id="rankingDirty" role="status" aria-live="polite"></div>
      <button class="btn primary add" type="button" id="saveRanking">${h(L.save)}</button>
    </div>
    <details class="ranking-section">
      <summary>${h(txt("usenet_filters"))}</summary>
      <label for="filtersCategory">${h(txt("usenet_filter_category"))}</label>
      <select id="filtersCategory"></select><div id="filtersFields"></div>
      <h3 id="filterOrderTitle">${h(txt("usenet_language_order"))}</h3><div id="filterOrder"></div>
    </details>
    <details class="ranking-section">
      <summary>${h(txt("usenet_sort_priority"))}</summary>
      <p class="ranking-note">${h(txt("usenet_sort_criteria_hint"))}</p>
      <details id="priorityChoices" class="ranking-card"></details>
      <div id="filterPriority"></div><div id="filterDirections"></div>
    </details>
    <details class="ranking-section" id="rankingCustomize">
      <summary>${h(txt("usenet_ranking_customize"))}</summary>
      <label for="rankingName">${h(txt("usenet_ranking_name"))}</label><input id="rankingName" data-ranking-path="name" maxlength="80">
      <label for="rankingLanguages">${h(txt("usenet_ranking_languages"))}</label>
      <input id="rankingLanguages" data-ranking-path="preferredLanguages" data-kind="languages" autocapitalize="none" spellcheck="false" placeholder="en, ja">
      <p class="ranking-note">${h(txt("usenet_ranking_languages_hint"))}</p>
      <div class="row">
        <div><label for="rankingMovieSize">${h(txt("usenet_ranking_movie_size"))}</label><input id="rankingMovieSize" data-ranking-path="preferredMovieSizeGb" data-kind="number" type="number" min="0" max="1000" step="0.1" inputmode="decimal"></div>
        <div><label for="rankingEpisodeSize">${h(txt("usenet_ranking_episode_size"))}</label><input id="rankingEpisodeSize" data-ranking-path="preferredEpisodeSizeGb" data-kind="number" type="number" min="0" max="1000" step="0.1" inputmode="decimal"></div>
      </div>
      <p class="ranking-note">${h(txt("usenet_ranking_size_hint"))}</p>
      <label for="rankingBucket">${h(txt("usenet_ranking_bucket"))}</label><input id="rankingBucket" data-ranking-path="topPerBucket" data-kind="number" type="number" min="0" max="20" step="1" inputmode="numeric">
      <p class="ranking-note">${h(txt("usenet_ranking_bucket_hint"))}</p>
      <details class="ranking-section"><summary>${h(txt("usenet_ranking_priorities"))}</summary>
        <p class="ranking-note">${h(txt("usenet_ranking_priorities_hint"))}</p><div id="rankingSort"></div>
        <button class="btn add" type="button" data-ranking-add="sort">${h(txt("usenet_ranking_add_priority"))}</button>
      </details>
      <details class="ranking-section"><summary>${h(txt("usenet_ranking_tiers"))}</summary>
        <p class="ranking-note">${h(txt("usenet_ranking_tiers_hint"))}</p><div id="rankingTiers"></div>
        <button class="btn add" type="button" data-ranking-add="tiers">${h(txt("usenet_ranking_add_tier"))}</button>
      </details>
      <details class="ranking-section"><summary>${h(txt("usenet_ranking_rules"))}</summary>
        <p class="ranking-note">${h(txt("usenet_ranking_rules_hint"))}</p><div id="rankingRules"></div>
        <button class="btn add" type="button" data-ranking-add="rules">${h(txt("usenet_ranking_add_rule"))}</button>
        <p class="ranking-note">${h(txt("usenet_ranking_values_hint"))}</p>
      </details>
    </details>
    <details class="ranking-section"><summary>${h(txt("usenet_ranking_preview"))}</summary>
      <p class="ranking-note">${h(txt("usenet_ranking_preview_hint"))}</p>
      <label for="rankingMedia">${h(txt("usenet_ranking_field_media"))}</label>
      <select id="rankingMedia"><option value="movie">${h(txt("usenet_ranking_movies"))}</option><option value="series">${h(txt("usenet_ranking_episodes"))}</option></select>
      <textarea id="rankingSamples" aria-label="${h(txt("usenet_ranking_preview"))}" spellcheck="false">Movie.2025.2160p.UHD.BluRay.REMUX.HDR.TrueHD.Atmos-FraMeSToR | 65 | 120
Movie.2025.1080p.BluRay.REMUX-CiNEPHiLES | 18 | 90
Movie.2025.2160p.WEB-DL.DDP.HDR-FLUX | 16 | 20
Movie.2025.2160p.WEB-DL-Unknown | 8 | 100
Movie.2025.1080p.WEB-DL.HEVC-NTb | 4 | 5
Movie.2025.720p.WEBRip-Other | 1 | 2</textarea>
      <button class="btn add" type="button" id="previewRanking">${h(txt("usenet_ranking_preview"))}</button>
      <div id="rankingResults" aria-live="polite"></div>
    </details>
    <details class="ranking-section"><summary>${h(txt("usenet_ranking_import_export"))}</summary>
      <p class="ranking-note">${h(txt("usenet_ranking_import_hint"))}</p>
      <button class="btn" type="button" id="exportRanking">${h(txt("usenet_ranking_export"))}</button>
      <label for="rankingImportFile" style="margin-top:1rem">${h(txt("usenet_ranking_import"))}</label>
      <input id="rankingImportFile" type="file" accept=".json,application/json">
    </details>
  </div>

  <div id="panel-formatter" hidden>
    <form id="formatterForm" class="open" autocomplete="off">
      <fieldset id="formatterFields" disabled>
        <label for="customAddonName">${h(txt("usenet_custom_addon_name"))}</label>
        <input id="customAddonName" aria-describedby="customAddonNameHint">
        <div class="hint" id="customAddonNameHint">${h(txt("usenet_custom_addon_name_hint"))}</div>
        <label for="addonNameFormat">${h(txt("usenet_addon_name_template"))}</label>
        <input id="addonNameFormat" placeholder="${h(DEFAULT_USENET_ADDON_NAME_FORMAT)}" autocapitalize="off" spellcheck="false" aria-describedby="formatHint">
        <div class="hint" id="formatHint">${h(txt("usenet_addon_name_format_hint"))}</div>
        <label for="formatVariable">${h(txt("usenet_addon_name_insert_variable"))}</label>
        <select id="formatVariable">
          <option value="">${h(txt("usenet_phone_choose_variable"))}</option>
          ${formatVariables}
        </select>
        <output id="formatPreview" class="preview" for="addonNameFormat" aria-live="polite"></output>
        <div class="actions">
          <button class="btn primary" id="saveFormatter" type="submit">${h(L.save)}</button>
        </div>
      </fieldset>
    </form>
  </div>

  <div class="status" id="status"></div>
</div>
<script>
const $ = id => document.getElementById(id);
const statusBox = $('status');
const formatInput = $('addonNameFormat');
const addonNameInput = $('customAddonName');
const formatVariable = $('formatVariable');
const formatExamples = new Map(Array.from(formatVariable.options, option => [option.value, option.dataset.example]));
let sources = { providers: [], indexers: [], addonNameFormat: null };
let editing = { provider: null, indexer: null };

function setStatus(text, error) {
  statusBox.textContent = text || '';
  statusBox.className = error ? 'status error' : 'status';
  if (text) statusBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json; charset=utf-8' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ${j(txt("usenet_phone_unavailable"))});
  return data;
}
function priorityText(p) { return ${j(txt("usenet_priority_value"))}.replace('%1$d', p); }
function state(enabled) { return enabled ? ${j(txt("usenet_source_enabled"))} : ${j(txt("usenet_source_disabled"))}; }
function render() {
  $('providerList').innerHTML = sources.providers.length ? sources.providers.map((p, i) =>
    '<button class="item" type="button" data-provider="' + i + '"><b>' + escapeHtml(p.name) + '</b><span>' +
    escapeHtml(p.host + ':' + p.port) + ' • ' + p.connections + ' • ' + priorityText(p.priority) + ' • ' + state(p.enabled) +
    '</span></button>').join('') : '<div class="empty">' + escapeHtml(${j(txt("usenet_phone_none"))}) + '</div>';
  $('indexerList').innerHTML = sources.indexers.length ? sources.indexers.map((x, i) =>
    '<button class="item" type="button" data-indexer="' + i + '"><b>' + escapeHtml(x.name) + '</b><span>' +
    escapeHtml((x.endpoint || x.apiUrl).split('?')[0]) + ' • ' + priorityText(x.priority) + ' • ' + state(x.enabled) +
    '</span></button>').join('') : '<div class="empty">' + escapeHtml(${j(txt("usenet_phone_none"))}) + '</div>';
  document.querySelectorAll('[data-provider]').forEach(b => b.onclick = () => openProvider(sources.providers[b.dataset.provider]));
  document.querySelectorAll('[data-indexer]').forEach(b => b.onclick = () => openIndexer(sources.indexers[b.dataset.indexer]));
}
async function load() {
  const firstLoad = sources.addonNameFormat === null;
  sources = await api('/api/sources');
  if (firstLoad) {
    formatInput.value = sources.addonNameFormat;
    addonNameInput.value = sources.customAddonName;
    $('formatterFields').disabled = false;
  }
  render();
  previewFormat();
  await loadRanking();
}
function previewFormat() {
  const customName = (sources.indexers.find(indexer => indexer.enabled) || {}).name || ${j(exampleCustomName)};
  const preview = (formatInput.value.trim() || formatInput.placeholder).replace(/\\{[^{}]+\\}/g, token => {
    if (token === '{indexer.customName}' || token === '{indexer}') return customName;
    return formatExamples.get(token) == null ? token : formatExamples.get(token);
  }).trim();
  $('formatPreview').textContent = ${j(txt("usenet_addon_name_preview"))}
    .replace('%1$s', () => preview || formatExamples.get(formatInput.placeholder));
}
function secretHint(input, saved) {
  input.value = '';
  input.placeholder = saved ? ${j(txt("usenet_phone_keep_secret"))} : '';
}
function openProvider(p) {
  editing.provider = p ? p.id : null;
  $('providerTitle').textContent = p ? ${j(txt("usenet_edit_provider"))} : ${j(txt("usenet_add_provider"))};
  $('pName').value = p ? p.name : '';
  $('pHost').value = p ? p.host : '';
  $('pPort').value = p ? p.port : 563;
  $('pConnections').value = p ? p.connections : 20;
  $('pTls').checked = p ? p.tls : true;
  $('pUser').value = p ? p.username : '';
  secretHint($('pPassword'), p && p.hasPassword);
  $('pPriority').value = p ? p.priority : 1;
  $('providerForm').classList.add('open');
  setStatus('');
  $('pName').focus();
}
function openIndexer(x) {
  editing.indexer = x ? x.id : null;
  $('indexerTitle').textContent = x ? ${j(txt("usenet_edit_indexer"))} : ${j(txt("usenet_add_indexer"))};
  $('iName').value = x ? x.name : '';
  $('iUrl').value = x ? x.apiUrl : '';
  $('iPath').value = x ? (x.apiPath || '') : ${j(DEFAULT_API_PATH)};
  secretHint($('iKey'), x && x.hasKey);
  $('iPriority').value = x ? x.priority : 1;
  $('iFetchLimit').value = x ? (x.fetchResultsLimit == null ? -1 : x.fetchResultsLimit) : -1;
  $('iSearchMode').value = (x && x.searchMode) || 'AUTO';
  $('iAdvanced').open = false;
  $('iRejectConflicts').checked = x ? x.rejectConflictingIds !== false : true;
  $('iStrictTitle').checked = x ? Boolean(x.strictTitleMatching) : false;
  $('iMovieCats').value = x ? (x.movieCategories || '') : '';
  $('iTvCats').value = x ? (x.tvCategories || '') : '';
  $('iTimeout').value = x ? (x.timeoutSeconds == null ? -1 : x.timeoutSeconds) : -1;
  $('iSearchUa').value = x ? (x.searchUserAgent || '') : '';
  $('iDownloadUa').value = x ? (x.downloadUserAgent || '') : '';
  $('indexerForm').classList.add('open');
  setStatus('');
  $('iName').focus();
}
function providerValue() {
  return { id: editing.provider, name: $('pName').value, host: $('pHost').value, port: parseInt($('pPort').value, 10) || 0,
    connections: parseInt($('pConnections').value, 10) || 0, tls: $('pTls').checked, username: $('pUser').value,
    password: $('pPassword').value, priority: parseInt($('pPriority').value, 10) };
}
function indexerValue() {
  return { id: editing.indexer, name: $('iName').value, apiUrl: $('iUrl').value, apiPath: $('iPath').value, apiKey: $('iKey').value,
    priority: parseInt($('iPriority').value, 10), searchMode: $('iSearchMode').value, strictTitleMatching: $('iStrictTitle').checked,
    rejectConflictingIds: $('iRejectConflicts').checked, fetchResultsLimit: parseInt($('iFetchLimit').value, 10),
    movieCategories: $('iMovieCats').value, tvCategories: $('iTvCats').value, timeoutSeconds: parseInt($('iTimeout').value, 10),
    searchUserAgent: $('iSearchUa').value, downloadUserAgent: $('iDownloadUa').value };
}
async function run(button, pending, action) {
  button.disabled = true;
  setStatus(pending);
  try { await action(); }
  catch (e) { setStatus(e.message, true); }
  finally { button.disabled = false; }
}
$('pTls').onchange = () => {
  const port = $('pPort');
  if (port.value === '119' || port.value === '563') port.value = $('pTls').checked ? 563 : 119;
};
$('testProvider').onclick = e => run(e.target, ${j(txt("usenet_provider_test_running"))}, async () => {
  const r = await api('/api/providers/test', providerValue());
  setStatus(r.message, !r.ok);
});
$('testIndexer').onclick = e => run(e.target, ${j(txt("usenet_test_running"))}, async () => {
  const r = await api('/api/indexers/test', indexerValue());
  setStatus(r.message, !r.ok);
});
$('providerForm').onsubmit = e => {
  e.preventDefault();
  run(e.submitter || $('providerForm').querySelector('[type=submit]'), ${j(txt("web_status_saving"))}, async () => {
    const r = await api('/api/providers', providerValue());
    $('providerForm').classList.remove('open');
    await load();
    setStatus(r.message);
  });
};
$('indexerForm').onsubmit = e => {
  e.preventDefault();
  run(e.submitter || $('indexerForm').querySelector('[type=submit]'), ${j(txt("web_status_saving"))}, async () => {
    const r = await api('/api/indexers', indexerValue());
    $('indexerForm').classList.remove('open');
    await load();
    setStatus(r.message);
  });
};
formatInput.oninput = previewFormat;
formatVariable.onchange = () => {
  const token = formatVariable.value;
  if (!token) return;
  const start = formatInput.selectionStart;
  const end = formatInput.selectionEnd;
  const space = start === formatInput.value.length && /\\S$/.test(formatInput.value) ? ' ' : '';
  formatInput.setRangeText(space + token, start, end, 'end');
  formatVariable.value = '';
  previewFormat();
};
$('formatterForm').onsubmit = e => {
  e.preventDefault();
  const button = $('saveFormatter');
  if (button.disabled || $('formatterFields').disabled) return;
  const draft = { addonNameFormat: formatInput.value, customAddonName: addonNameInput.value };
  run(button, ${j(txt("web_status_saving"))}, async () => {
    const result = await api('/api/addon-name-format', draft);
    sources.addonNameFormat = result.addonNameFormat;
    sources.customAddonName = result.customAddonName;
    if (formatInput.value === draft.addonNameFormat) formatInput.value = result.addonNameFormat;
    if (addonNameInput.value === draft.customAddonName) addonNameInput.value = result.customAddonName;
    previewFormat();
    setStatus(result.message);
  });
};
document.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => { b.closest('form').classList.remove('open'); setStatus(''); });
$('addProvider').onclick = () => openProvider(null);
$('addIndexer').onclick = () => openIndexer(null);
document.querySelectorAll('.tab').forEach(tab => tab.onclick = () => {
  document.querySelectorAll('.tab').forEach(item => item.classList.toggle('active', item === tab));
  document.querySelectorAll('.tab').forEach(item => {
    $('panel-' + item.dataset.tab).hidden = item !== tab;
  });
  setStatus('');
});

const rankingText = {
${Object.entries(RANKING_TEXT_KEYS)
  .map(([key, id]) => `  ${key}: ${j(txt(id))}`)
  .join(",\n")}
};
const rankingKeys = {
${Object.entries(RANKING_KEYS)
  .map(([key, id]) => `  ${key}: ${j(txt(id))}`)
  .join(",\n")}
};
const rankingFields = {
${Object.entries(RANKING_FIELDS)
  .map(([key, id]) => `  ${key}: ${j(txt(id))}`)
  .join(",\n")}
};
const rankingOperators = {
${Object.entries(RANKING_OPERATORS)
  .map(([key, id]) => `  ${key}: ${j(txt(id))}`)
  .join(",\n")}
};
let rankingState = null, rankingDraft = null, rankingCustomDraft = null, rankingExpandRule = null;
const rankingClone = value => JSON.parse(JSON.stringify(value));
const rankingCsv = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);
function rankingOptions(values, selected) {
 return Object.entries(values).map(([key, label]) => '<option value="' + key + '"' + (String(selected) === key ? ' selected' : '') + '>' + escapeHtml(label) + '</option>').join('');
}
function rankingSelect(path, values, value, kind) {
 const label = path.endsWith('.key') ? rankingText.priority : path.endsWith('.descending') ? rankingText.direction :
  path.endsWith('.action') ? rankingText.action : path.endsWith('.matchAny') ? rankingText.conditions :
  path.endsWith('.field') ? rankingText.field : rankingText.operator;
 return '<select aria-label="' + escapeHtml(label) + '" data-ranking-path="' + path + '"' + (kind ? ' data-kind="' + kind + '"' : '') + '>' + rankingOptions(values, value) + '</select>';
}
function rankingInput(path, label, value, kind, type) {
 const id = 'rank-' + path.replaceAll('.', '-');
 return '<label for="' + id + '">' + escapeHtml(label) + '</label><input id="' + id + '" data-ranking-path="' + path + '"' +
  (kind ? ' data-kind="' + kind + '"' : '') + ' type="' + (type || 'text') + '" value="' + escapeHtml(value == null ? '' : value) + '"' +
  (type === 'number' ? ' step="any" inputmode="decimal"' : ' spellcheck="false"') + '>';
}
function rankingControls(section, index, length) {
 return '<div class="ranking-controls">' +
  '<button type="button" data-ranking-move="' + section + '" data-index="' + index + '" data-offset="-1"' + (index === 0 ? ' disabled' : '') + '>' + escapeHtml(rankingText.up) + '</button>' +
  '<button type="button" data-ranking-move="' + section + '" data-index="' + index + '" data-offset="1"' + (index === length - 1 ? ' disabled' : '') + '>' + escapeHtml(rankingText.down) + '</button>' +
  '<button type="button" data-ranking-remove="' + section + '" data-index="' + index + '">' + escapeHtml(rankingText.remove) + '</button></div>';
}
function rankingRuleSummary(rule) {
 const action = rule.action === 'BOOST' ? rankingText.score + ': ' + rule.score : rule.action === 'REQUIRE' ? rankingText.require : rankingText.exclude;
 return rule.name + ' · ' + action + (rule.enabled ? '' : ' · ' + state(false));
}
function renderRankingLists() {
 const openRules = new Set(Array.from($('rankingRules').querySelectorAll('details[open]')).map(d => Number(d.dataset.ruleIndex)));
 if (rankingExpandRule !== null) { openRules.add(rankingExpandRule); rankingExpandRule = null; }
 $('rankingSort').innerHTML = rankingDraft.sort.map((sort, i, all) => '<div class="ranking-card">' +
  rankingSelect('sort.' + i + '.key', rankingKeys, sort.key) + rankingSelect('sort.' + i + '.descending', {true: rankingText.highest, false: rankingText.lowest}, sort.descending, 'bool-select') +
  rankingControls('sort', i, all.length) + '</div>').join('');
 $('rankingTiers').innerHTML = rankingDraft.tiers.map((tier, i, all) => '<div class="ranking-card">' +
  rankingInput('tiers.' + i + '.name', rankingText.tierName, tier.name) +
  rankingInput('tiers.' + i + '.resolutions', rankingText.resolutions, tier.resolutions.join(', '), 'resolutions') +
  rankingInput('tiers.' + i + '.qualities', rankingText.qualities, tier.qualities.join(', '), 'qualities') +
  rankingControls('tiers', i, all.length) + '</div>').join('');
 $('rankingRules').innerHTML = rankingDraft.rules.map((rule, i, all) => {
  const p = 'rules.' + i + '.';
  const conditions = rule.conditions.map((condition, c) => {
   const path = p + 'conditions.' + c + '.';
   const numeric = ['RESOLUTION', 'SIZE_GB', 'AGE_DAYS'].includes(condition.field);
   const operators = Object.fromEntries(Object.entries(rankingOperators).filter(([key]) =>
    numeric ? ['IS', 'IS_NOT', 'AT_LEAST', 'AT_MOST'].includes(key) : !['AT_LEAST', 'AT_MOST'].includes(key)));
   return '<div class="ranking-condition">' + rankingSelect(path + 'field', rankingFields, condition.field) +
    rankingSelect(path + 'operator', operators, condition.operator) + '<div class="wide">' + rankingInput(path + 'value', rankingText.value, condition.value) +
    '<button class="btn" type="button" data-ranking-condition-remove="' + i + '" data-index="' + c + '">' + escapeHtml(rankingText.remove) + '</button></div></div>';
  }).join('');
  return '<details class="ranking-card ranking-rule" data-rule-index="' + i + '"' + (openRules.has(i) ? ' open' : '') + '><summary>' + escapeHtml(rankingRuleSummary(rule)) + '</summary>' + rankingInput(p + 'name', rankingText.ruleName, rule.name) +
   '<label class="check"><input type="checkbox" data-ranking-path="' + p + 'enabled" data-kind="checkbox"' + (rule.enabled ? ' checked' : '') + '> ' + escapeHtml(rankingText.enabled) + '</label>' +
   rankingSelect(p + 'action', {BOOST: rankingText.boost, EXCLUDE: rankingText.exclude, REQUIRE: rankingText.require}, rule.action) +
   (rule.action === 'BOOST' ? rankingInput(p + 'score', rankingText.score, rule.score, 'number', 'number') : rankingInput(p + 'minimumRemaining', rankingText.minimum, rule.minimumRemaining, 'number', 'number') + '<p class="ranking-note">' + escapeHtml(rankingText.minimumHint) + '</p>') +
   rankingSelect(p + 'matchAny', {false: rankingText.all, true: rankingText.any}, rule.matchAny, 'bool-select') + conditions +
   '<button class="btn add" type="button" data-ranking-condition-add="' + i + '">' + escapeHtml(rankingText.addCondition) + '</button>' + rankingControls('rules', i, all.length) + '</details>';
 }).join('');
}
function renderRanking() {
 if (!rankingState || !rankingDraft) return;
 $('rankingName').value = rankingDraft.name;
 $('rankingLanguages').value = rankingDraft.preferredLanguages.join(', ');
 $('rankingMovieSize').value = rankingDraft.preferredMovieSizeGb;
 $('rankingEpisodeSize').value = rankingDraft.preferredEpisodeSizeGb;
 $('rankingBucket').value = rankingDraft.topPerBucket;
 const preset = rankingState.presets.find(p => p.id === $('rankingPreset').value);
 $('rankingQuickPreferences').hidden = !preset || preset.id === 'ORIGINAL';
 $('rankingDescription').textContent = preset ? preset.description : rankingText.customDesc;
 renderRankingLists();
}
const filterText = {
 quality: ${j(txt("usenet_filter_quality"))},
 languages: ${j(txt("usenet_filter_languages"))},
 source: ${j(txt("usenet_filter_source"))},
 fields: [
${FILTER_TEXT_KEYS.fields.map(([field, title, hint]) => `  [${j(field)}, ${j(txt(title))}, ${j(txt(hint))}]`).join(",\n")}
 ],
 languageExclude: ${j(txt("usenet_languages_excluded_hint"))},
 select: ${j(txt("usenet_sort_criteria"))},
 smallest: ${j(txt("usenet_sort_smallest"))},
 oldest: ${j(txt("usenet_sort_oldest"))}
};
// Android assets/usenet/filters.js.
let filterDraft;
let filtersChanged = false;

function filterElement(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function filterChanged() {
  filtersChanged = true;
  $('rankingDirty').textContent = rankingText.draft;
  $('rankingResults').replaceChildren();
}

function filterCheckbox(parent, label, checked, change) {
  const row = filterElement('label');
  row.className = 'check';
  const box = filterElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.onchange = () => { change(box.checked); filterChanged(); };
  row.append(box, document.createTextNode(label));
  parent.append(row);
}

function orderedFilterList(parent, values, label, change) {
  parent.replaceChildren();
  function move(index, target) {
    const next = values.slice();
    const value = next.splice(index, 1)[0];
    if (target >= 0) next.splice(target, 0, value);
    change(next);
    filterChanged();
  }
  let dragged;
  values.forEach((value, i) => {
    const row = filterElement('div');
    row.className = 'ranking-card';
    row.draggable = true;
    row.ondragstart = event => { dragged = i; event.dataTransfer.setData('text/plain', String(i)); };
    row.ondragend = () => { dragged = undefined; };
    row.ondragover = event => { if (dragged !== undefined) event.preventDefault(); };
    row.ondrop = event => { if (dragged !== undefined) { event.preventDefault(); move(dragged, i); } };
    row.append(filterElement('b', (i + 1) + '. ' + label(value)));
    const controls = filterElement('div');
    controls.className = 'ranking-controls';
    [['up', i - 1, i === 0], ['down', i + 1, i === values.length - 1], ['remove', -1, false]].forEach(([key, target, disabled]) => {
      const text = rankingText[key];
      const button = filterElement('button', text);
      button.type = 'button';
      button.disabled = disabled;
      button.setAttribute('aria-label', text + ' · ' + label(value));
      button.onclick = () => move(i, target);
      controls.append(button);
    });
    row.append(controls);
    parent.append(row);
  });
}

function renderFilterCategory() {
  const key = $('filtersCategory').value;
  const category = rankingState.criteria.find(item => item.key === key);
  const rules = filterDraft.categories[key];
  const fields = $('filtersFields');
  const previouslyOpen = new Set(Array.from(fields.querySelectorAll('details[open]'), node => node.dataset.field));
  fields.replaceChildren();
  const label = value => {
    const option = category.choices.find(item => item.id === value);
    return option ? option.label : value;
  };
  filterText.fields.forEach(([field, title, hint]) => {
    const picker = filterElement('details');
    picker.dataset.field = field;
    picker.className = 'ranking-card';
    picker.open = previouslyOpen.has(field);
    const summary = filterElement('summary');
    function updateSummary() {
      summary.replaceChildren(document.createTextNode(title));
      (rules[field] || []).forEach(value => summary.append(filterElement('span', label(value))));
    }
    updateSummary();
    picker.append(summary, filterElement('p', field === 'excluded' && key.endsWith('_LANGUAGE') ? filterText.languageExclude : hint));
    const choices = filterElement('div');
    choices.className = 'filter-picks';
    picker.append(choices);
    category.choices.forEach(option => {
      filterCheckbox(choices, option.label, (rules[field] || []).includes(option.id), checked => {
        if (field === 'preferred' && checked && !rules.preferred.length && !filterDraft.priority.includes(key))
          filterDraft.priority.push(key);
        rules[field] = checked ? (rules[field] || []).concat(option.id) : (rules[field] || []).filter(v => v !== option.id);
        updateSummary();
        if (field === 'preferred') { renderOrder(); renderFilterPriority(); }
      });
    });
    fields.append(picker);
  });
  function renderOrder() {
    $('filterOrderTitle').hidden = !rules.preferred.length;
    orderedFilterList($('filterOrder'), rules.preferred, label, next => {
      rules.preferred = next;
      renderFilterCategory();
      renderFilterPriority();
    });
  }
  renderOrder();
}

function renderFilterPriority() {
  const order = filterDraft.priority;
  const criteria = rankingState.criteria;
  const choices = $('priorityChoices');
  const summary = filterElement('summary', filterText.select);
  choices.replaceChildren(summary);
  criteria.forEach(item => {
    if (filterDraft.categories[item.key] && !filterDraft.categories[item.key].preferred.length && !order.includes(item.key)) return;
    filterCheckbox(choices, item.name, order.includes(item.key), checked => {
      filterDraft.priority = checked ? order.concat(item.key) : order.filter(key => key !== item.key);
      renderFilterPriority();
    });
  });
  orderedFilterList($('filterPriority'), order, key => criteria.find(item => item.key === key).name, next => {
    filterDraft.priority = next;
    renderFilterPriority();
  });
  const directions = $('filterDirections');
  directions.replaceChildren();
  if (order.includes('SIZE')) filterCheckbox(directions, filterText.smallest, filterDraft.smallestFirst, v => { filterDraft.smallestFirst = v; });
  if (order.includes('AGE')) filterCheckbox(directions, filterText.oldest, filterDraft.oldestFirst, v => { filterDraft.oldestFirst = v; });
}

function loadFilterDraft() {
  filterDraft = rankingClone(rankingState.filters);
  filtersChanged = false;
  const picker = $('filtersCategory');
  const before = picker.value;
  picker.replaceChildren();
  let group;
  rankingState.criteria.filter(item => Object.prototype.hasOwnProperty.call(filterDraft.categories, item.key)).forEach(item => {
    const section = item.key.endsWith('_LANGUAGE') ? filterText.languages : item.key === 'INDEXER' ? filterText.source : filterText.quality;
    if (!group || group.label !== section) {
      group = filterElement('optgroup');
      group.label = section;
      picker.append(group);
    }
    const option = filterElement('option', item.name);
    option.value = item.key;
    group.append(option);
  });
  if (before && filterDraft.categories[before]) picker.value = before;
  picker.onchange = () => { $('filtersFields').replaceChildren(); renderFilterCategory(); };
  renderFilterCategory();
  renderFilterPriority();
}

async function loadRanking() {
 rankingState = await api('/api/ranking');
 loadFilterDraft();
 rankingDraft = rankingClone(rankingState.profile);
 rankingCustomDraft = rankingState.settings.custom ? rankingClone(rankingState.settings.custom) : null;
 $('rankingPreferredLanguage').innerHTML = rankingState.languages.map(l => '<option value="' + l.code + '">' + escapeHtml(l.name) + '</option>').join('');
 $('rankingPreferredLanguage').value = rankingState.settings.preferredLanguage;
 $('rankingPreset').innerHTML = rankingState.presets.map(p => '<option value="' + p.id + '">' + escapeHtml(p.name) + '</option>').join('') + '<option value="CUSTOM">' + escapeHtml(rankingText.custom) + '</option>';
 $('rankingPreset').value = rankingState.settings.preset;
 $('rankingDirty').textContent = '';
 renderRanking();
}
function markRankingDraft() {
 $('rankingPreset').value = 'CUSTOM';
 $('rankingQuickPreferences').hidden = true;
 $('rankingDescription').textContent = rankingText.customDesc;
 $('rankingDirty').textContent = rankingText.draft;
 $('rankingResults').replaceChildren();
}
function rankingSettings() {
 if (!rankingState) throw new Error(rankingText.invalid);
 return { preset: $('rankingPreset').value, custom: $('rankingPreset').value === 'CUSTOM' ? rankingClone(rankingDraft) : rankingState.settings.custom,
  preferredLanguage: $('rankingPreferredLanguage').value };
}
function rankingPresetDraft(selected) {
 const profile = rankingClone(rankingState.presets.find(p => p.id === selected).profile);
 const language = $('rankingPreferredLanguage').value;
 if (selected !== 'ORIGINAL' && language) {
  profile.preferredLanguages = [language];
  profile.sort = [{key:'LANGUAGE', descending:true}].concat(profile.sort.filter(s => s.key !== 'LANGUAGE'));
 }
 return profile;
}
$('rankingPreferredLanguage').onchange = () => {
 if (!rankingState || ['ORIGINAL', 'CUSTOM'].includes($('rankingPreset').value)) return;
 rankingDraft = rankingPresetDraft($('rankingPreset').value);
 $('rankingDirty').textContent = rankingText.draft;
 $('rankingResults').replaceChildren();
 renderRanking();
};
$('rankingPreset').onchange = () => {
 if (!rankingState) return;
 const selected = $('rankingPreset').value;
 if (selected === 'CUSTOM') rankingDraft = rankingClone(rankingCustomDraft || rankingState.presets.find(p => p.id === 'BALANCED').profile);
 else rankingDraft = rankingPresetDraft(selected);
 $('rankingRules').replaceChildren();
 $('rankingDirty').textContent = rankingText.draft;
 $('rankingResults').replaceChildren();
 renderRanking();
};
$('panel-ranking').addEventListener('input', event => {
 const input = event.target;
 const path = input.dataset.rankingPath;
 if (!path || !rankingDraft) return;
 let value = input.value;
 if (input.dataset.kind === 'number') value = value === '' ? 0 : Number(value);
 if (input.dataset.kind === 'checkbox') value = input.checked;
 if (input.dataset.kind === 'bool-select') value = value === 'true';
 if (input.dataset.kind === 'resolutions') value = rankingCsv(value).map(Number);
 if (input.dataset.kind === 'qualities') value = rankingCsv(value).map(s => s.toUpperCase());
 if (input.dataset.kind === 'languages') value = rankingCsv(value).map(s => s.toLowerCase());
 const parts = path.split('.'); let target = rankingDraft;
 parts.slice(0, -1).forEach(key => { target = target[key]; });
 target[parts[parts.length - 1]] = value;
 if (path.endsWith('.field')) {
  const numeric = ['RESOLUTION', 'SIZE_GB', 'AGE_DAYS'].includes(value);
  target.operator = numeric ? 'AT_LEAST' : 'IS';
  target.value = numeric ? '0' : '';
 }
 markRankingDraft();
 if (path.indexOf('rules.') === 0 && (path.endsWith('.name') || path.endsWith('.score') || path.endsWith('.enabled'))) {
  const summary = $('rankingRules').querySelector('details[data-rule-index="' + parts[1] + '"] > summary');
  if (summary) summary.textContent = rankingRuleSummary(rankingDraft.rules[Number(parts[1])]);
 }
 if (path.endsWith('.action') && value === 'BOOST' && !rankingDraft.sort.some(s => s.key === 'SCORE')) {
  rankingDraft.sort.splice(Math.min(1, rankingDraft.sort.length), 0, {key:'SCORE', descending:true});
 }
 rankingCustomDraft = rankingClone(rankingDraft);
 if (path.endsWith('.field') || path.endsWith('.action')) renderRankingLists();
});
$('panel-ranking').addEventListener('click', event => {
 const button = event.target.closest('button');
 if (!button || !rankingDraft) return;
 let changed = false;
 if (button.dataset.rankingMove) {
  const list = rankingDraft[button.dataset.rankingMove], i = Number(button.dataset.index), j = i + Number(button.dataset.offset);
  if (j >= 0 && j < list.length) {
   if (button.dataset.rankingMove === 'rules') {
    const a = $('rankingRules').querySelector('details[data-rule-index="' + i + '"]');
    const b = $('rankingRules').querySelector('details[data-rule-index="' + j + '"]');
    if (a) a.dataset.ruleIndex = j; if (b) b.dataset.ruleIndex = i;
   }
   const swapped = list[j]; list[j] = list[i]; list[i] = swapped; changed = true;
  }
 }
 if (button.dataset.rankingRemove) {
  const index = Number(button.dataset.index);
  if (button.dataset.rankingRemove === 'rules') {
   const node = $('rankingRules').querySelector('details[data-rule-index="' + index + '"]');
   if (node) node.remove();
   $('rankingRules').querySelectorAll('details[data-rule-index]').forEach(row => {
    if (Number(row.dataset.ruleIndex) > index) row.dataset.ruleIndex = Number(row.dataset.ruleIndex) - 1;
   });
  }
  rankingDraft[button.dataset.rankingRemove].splice(index, 1); changed = true;
 }
 if (button.dataset.rankingAdd) {
  const kind = button.dataset.rankingAdd, list = rankingDraft[kind];
  if (kind === 'sort') {
   const key = Object.keys(rankingKeys).find(k => !list.some(s => s.key === k));
   if (key) { list.push({ key, descending: true }); changed = true; }
  } else if (kind === 'tiers' && list.length < 24) {
   if (!rankingDraft.sort.some(s => s.key === 'TIER')) rankingDraft.sort.unshift({key:'TIER', descending:true});
   list.push({name: rankingText.tierName, resolutions: [], qualities: []}); changed = true;
  }
  else if (kind === 'rules' && list.length < 80) {
   if (!rankingDraft.sort.some(s => s.key === 'SCORE')) rankingDraft.sort.splice(Math.min(1, rankingDraft.sort.length), 0, {key:'SCORE', descending:true});
   rankingExpandRule = list.length; list.push({name: rankingText.ruleName, enabled: true, action: 'BOOST', score: 100, matchAny: false, minimumRemaining: 0,
   conditions: [{field: 'GROUP', operator: 'IS', value: ''}]}); changed = true; }
 }
 if (button.dataset.rankingConditionAdd !== undefined) {
  const conditions = rankingDraft.rules[Number(button.dataset.rankingConditionAdd)].conditions;
  if (conditions.length < 8) { conditions.push({field: 'TITLE', operator: 'CONTAINS', value: ''}); changed = true; }
 }
 if (button.dataset.rankingConditionRemove !== undefined) { rankingDraft.rules[Number(button.dataset.rankingConditionRemove)].conditions.splice(Number(button.dataset.index), 1); changed = true; }
 if (changed) { markRankingDraft(); rankingCustomDraft = rankingClone(rankingDraft); renderRankingLists(); }
});
$('saveRanking').onclick = event => run(event.target, ${j(txt("web_status_saving"))}, async () => {
 const settings = rankingSettings();
 const r = await api('/api/ranking', Object.assign({}, settings, { filters: filtersChanged ? filterDraft : null }));
 await loadRanking();
 setStatus(r.message);
});
function rankingSamples() {
 return $('rankingSamples').value.split(/\\r?\\n/).filter(line => line.trim()).map(line => {
  const fields = line.split('|').map(s => s.trim());
  const number = value => { if (!value) return null; const n = Number(value); if (!isFinite(n)) throw new Error(rankingText.invalid); return n; };
  return { title: fields[0], sizeGb: number(fields[1]), ageDays: number(fields[2]), indexer: fields[3] || '' };
 });
}
$('previewRanking').onclick = event => run(event.target, rankingText.pending, async () => {
 const result = await api('/api/ranking/preview', {settings: rankingSettings(), samples: rankingSamples(), filters: filtersChanged ? filterDraft : null, mediaType: $('rankingMedia').value});
 $('rankingResults').innerHTML = '<p class="ranking-note">' + escapeHtml(rankingText.shown) + ': ' + result.results.length + '</p>' + result.results.map((r, i) =>
  '<div class="ranking-result"><b>' + (i + 1) + '. ' + escapeHtml(r.title) + '</b><small>' + escapeHtml(r.tier || rankingText.unmatched) + ' · ' + escapeHtml(rankingText.score) + ': ' + r.score +
  (r.overflow ? ' · ' + escapeHtml(rankingText.more) : '') + '</small>' + (r.matches.length ? '<small>' + escapeHtml(r.matches.join(' · ')) + '</small>' : '') + '</div>').join('') +
  (result.excluded.length ? '<p class="ranking-note">' + escapeHtml(rankingText.excluded) + ': ' + result.excluded.length + '</p>' + result.excluded.map(t => '<div class="ranking-result"><small>' + escapeHtml(t) + '</small></div>').join('') : '');
 setStatus('');
 $('rankingResults').scrollIntoView({block: 'nearest', behavior: 'smooth'});
});
$('exportRanking').onclick = () => {
 if (!rankingDraft) return;
 const profile = { format: 'nuvio.stream-ranking', version: 1, profile: rankingDraft };
 const url = URL.createObjectURL(new Blob([JSON.stringify(profile, null, 2)], {type: 'application/json'}));
 const link = document.createElement('a'); link.href = url; link.download = 'nuvio-sorting-profile.json'; link.click();
 setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('rankingImportFile').onchange = async event => {
 const file = event.target.files[0];
 if (!file) return;
 try {
  if (file.size > 60000) throw new Error(rankingText.invalid);
  const input = JSON.parse(await file.text());
  if (input.format !== 'nuvio.stream-ranking' || input.version !== 1 || !input.profile || !rankingState) throw new Error(rankingText.invalid);
  const settings = {preset: 'CUSTOM', custom: input.profile};
  const normalized = await api('/api/ranking/preview', {settings: settings, samples: [{title: 'Validation sample'}]});
  rankingDraft = rankingClone(normalized.profile);
  markRankingDraft(); rankingCustomDraft = rankingClone(rankingDraft); renderRanking();
  setStatus(rankingText.imported);
 } catch (e) { setStatus(e.message || rankingText.invalid, true); }
 finally { event.target.value = ''; }
};

load().then(() => {
  window.__usenetSourcesReady = true;
  const addOnOpen = new URLSearchParams(location.search).get('a');
  if (addOnOpen === 'provider') openProvider(null);
  if (addOnOpen === 'indexer') { document.querySelector('.tab[data-tab="indexers"]').click(); openIndexer(null); }
  if (addOnOpen === 'ranking') document.querySelector('.tab[data-tab="ranking"]').click();
}).catch(e => setStatus(e.message, true));
</script>
</body>
</html>`;
}
