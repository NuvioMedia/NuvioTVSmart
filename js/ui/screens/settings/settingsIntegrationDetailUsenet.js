/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";
import {
  DEFAULT_API_PATH,
  USENET_INDEXER_RESULT_CHOICES,
  USENET_INDEXER_TIMEOUT_CHOICES,
  USENET_PRIORITIES,
  USENET_SEARCH_MODES,
  USENET_SORTS,
  UsenetSourcesStore,
  formatUsenetAddonName,
  normalizeUsenetIndexer,
  normalizeUsenetProvider,
  usenetIndexerDownloadAgent,
  usenetIndexerSearchAgent,
  usenetProviderServerUrl,
  usenetSourceIsConfigured,
  usenetSourceIsReady
} from "../../../data/local/usenetSourcesStore.js";
import {
  NUVIO_USER_AGENT,
  USENET_PERFORMANCE_PROFILES,
  UsenetSettingsStore
} from "../../../data/local/usenetSettingsStore.js";
import { GROUP_NAME } from "../../../core/usenet/usenetRelease.js";
import { UsenetOutcomeStore } from "../../../core/usenet/builtInUsenetService.js";

const LANGUAGE_CHOICES = [
  ["", "Any"],
  ["en", "English"],
  ["it", "Italian"],
  ["es", "Spanish"],
  ["fr", "French"],
  ["de", "German"],
  ["pt", "Portuguese"],
  ["pl", "Polish"],
  ["cs", "Czech"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["zh", "Chinese"],
  ["he", "Hebrew"],
  ["ar", "Arabic"],
  ["ru", "Russian"],
  ["nl", "Dutch"],
  ["multi", "Multi"],
  ["dual", "Dual audio"],
  ["dubbed", "Dubbed"],
  ["original", "Original"]
];

function formatLabel(value) {
  return String(value || "")
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function renderUsenetIntegrationDetail(model = {}) {
  const { t } = internals;
  const config = UsenetSourcesStore.get();
  const performance = UsenetSettingsStore.get();
  const view = this.usenetView || "hub";
  const focusBackKey = `integration:usenet:back:${view}`;

  this.actionMap.set("integration:usenet:back:hub", () => {
    this.usenetView = "hub";
  });
  this.actionMap.set("integration:usenet:back:providers", () => {
    this.usenetView = "hub";
  });
  this.actionMap.set("integration:usenet:back:indexers", () => {
    this.usenetView = "hub";
  });

  this.actionMap.set("integration:usenet:enabled", () => {
    if (config.enabled) {
      UsenetSourcesStore.update({ enabled: false });
      return;
    }
    if (config.firstUseAccepted) {
      UsenetSourcesStore.update({ enabled: true });
      return;
    }
    this.openOptionDialog({
      title: t("usenet_builtin_notice_title", {}, "Enable built-in Usenet?"),
      subtitle: t(
        "usenet_builtin_notice_message",
        {},
        "Nuvio can search your Usenet indexers and stream NZBs directly using your own providers. You are responsible for the sources you connect."
      ),
      options: [
        { id: "enable", label: t("usenet_builtin_notice_enable", {}, "Enable") },
        { id: "cancel", label: t("common.cancel", {}, "Cancel") }
      ],
      selectedId: "cancel",
      returnFocusKey: "integration:usenet:enabled",
      onSelect: (option) => {
        if (option.id === "enable") {
          UsenetSourcesStore.update({ enabled: true, firstUseAccepted: true });
        }
      }
    });
  });

  this.actionMap.set("integration:usenet:providers", () => {
    this.usenetView = "providers";
  });
  this.actionMap.set("integration:usenet:indexers", () => {
    this.usenetView = "indexers";
  });

  const updateRulePreference = (criterion, value) => {
    UsenetSourcesStore.update((current) => {
      const existing = criterion === "AUDIO_LANGUAGE"
        ? (current.audioLanguageFilters || { preferred: current.preferredAudioLanguage ? [current.preferredAudioLanguage] : [] })
        : (current.subtitleLanguageFilters || { preferred: current.preferredSubtitleLanguage ? [current.preferredSubtitleLanguage] : [] });
      const preferred = value ? [value] : [];
      const filters = { ...existing, preferred, sortEnabled: existing.sortEnabled !== false };
      return {
        ...current,
        ...(criterion === "AUDIO_LANGUAGE"
          ? { audioLanguageFilters: filters, preferredAudioLanguage: null }
          : { subtitleLanguageFilters: filters, preferredSubtitleLanguage: null }),
        sortPriority: value && !(current.sortPriority || []).includes(criterion)
          ? [...(current.sortPriority || []), criterion]
          : current.sortPriority
      };
    });
  };

  if (view === "providers") {
    const providers = config.providers || [];
    this.actionMap.set("integration:usenet:provider:add", () => {
      this.openUsenetProviderStep?.("name", normalizeUsenetProvider({ port: 563, tls: true, connections: 20, priority: 1 }));
    });
    providers.forEach((provider) => {
      this.actionMap.set(`integration:usenet:provider:${provider.id}`, () => {
        this.openOptionDialog({
          title: provider.name || provider.host || "Usenet provider",
          subtitle: usenetProviderServerUrl(provider).replace(/\/\/.*@/, "//***@"),
          options: [
            { id: "edit", label: t("common.edit", {}, "Edit") },
            { id: "toggle", label: provider.enabled ? t("common.disable", {}, "Disable") : t("common.enable", {}, "Enable") },
            { id: "delete", label: t("common.delete", {}, "Delete") },
            { id: "cancel", label: t("common.cancel", {}, "Cancel") }
          ],
          selectedId: "edit",
          returnFocusKey: `integration:usenet:provider:${provider.id}`,
          onSelect: (option) => {
            if (option.id === "edit") {
              this.openUsenetProviderStep?.("name", { ...provider });
              return false;
            }
            if (option.id === "toggle") {
              UsenetSourcesStore.replaceProvider({ ...provider, enabled: !provider.enabled });
            } else if (option.id === "delete") {
              UsenetSourcesStore.removeProvider(provider.id);
            }
          }
        });
      });
    });
    this.bindUsenetProviderWizard?.();
    return `
      ${this.renderSectionHeader({ labelKey: "settings.integration.usenet.label", subtitleKey: "settings.integration.usenet.subtitle" })}
      <div class="settings-group-card settings-group-card-fill">
        <div class="settings-stack">
          ${this.renderActionRow({
            focusKey: "integration:usenet:back:providers",
            title: t("settings.integration.backToIntegrations.title", {}, "Back"),
            subtitle: t("usenet_back_to_sources", {}, "Back to Usenet settings"),
            icon: "back"
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_providers_title", {}, "NNTP providers")}</div>
            <div class="settings-group-subtitle">${t("usenet_providers_subtitle", {}, "Servers used by the local Usenet engine to download NZB articles.")}</div>
          </div>
          ${this.renderActionRow({
            focusKey: "integration:usenet:provider:add",
            title: t("usenet_provider_add", {}, "Add provider"),
            subtitle: t("usenet_provider_add_subtitle", {}, "Host, port, TLS, credentials and connections"),
            value: "+"
          })}
          ${
            providers.length
              ? providers.map((provider) =>
                  this.renderActionRow({
                    focusKey: `integration:usenet:provider:${provider.id}`,
                    title: provider.name || provider.host,
                    subtitle: `${usenetProviderServerUrl(provider).replace(/\/\/.*@/, "//***@")} · ${provider.connections} conn · P${provider.priority}`,
                    value: provider.enabled ? t("common.on", {}, "On") : t("common.off", {}, "Off")
                  })
                ).join("")
              : `<div class="settings-group-heading"><div class="settings-group-subtitle">${t("usenet_no_providers", {}, "No providers yet.")}</div></div>`
          }
        </div>
      </div>
    `;
  }

  if (view === "indexers") {
    const indexers = config.indexers || [];
    this.actionMap.set("integration:usenet:indexer:add", () => {
      this.openUsenetIndexerStep?.("name", normalizeUsenetIndexer({
        apiPath: DEFAULT_API_PATH,
        priority: 1,
        timeoutSeconds: 25,
        searchMode: "AUTO",
        rejectConflictingIds: true
      }));
    });
    indexers.forEach((indexer) => {
      this.actionMap.set(`integration:usenet:indexer:${indexer.id}`, () => {
        this.openOptionDialog({
          title: indexer.name || "Usenet indexer",
          subtitle: indexer.apiUrl,
          options: [
            { id: "edit", label: t("common.edit", {}, "Edit") },
            { id: "verify", label: t("usenet_indexer_verify", {}, "Test connection") },
            { id: "toggle", label: indexer.enabled ? t("common.disable", {}, "Disable") : t("common.enable", {}, "Enable") },
            { id: "delete", label: t("common.delete", {}, "Delete") },
            { id: "cancel", label: t("common.cancel", {}, "Cancel") }
          ],
          selectedId: "edit",
          returnFocusKey: `integration:usenet:indexer:${indexer.id}`,
          onSelect: async (option) => {
            if (option.id === "edit") {
              this.openUsenetIndexerStep?.("name", { ...indexer });
              return false;
            }
            if (option.id === "toggle") {
              UsenetSourcesStore.replaceIndexer({ ...indexer, enabled: !indexer.enabled });
              return true;
            }
            if (option.id === "delete") {
              UsenetSourcesStore.removeIndexer(indexer.id);
              return true;
            }
            if (option.id === "verify") {
              try {
                const { DEFAULT_NEWZNAB_CLIENT } = await import("../../../core/usenet/newznabClient.js");
                await DEFAULT_NEWZNAB_CLIENT.verify(indexer);
                this.usenetIndexerMessage = t("usenet_indexer_verify_ok", { name: indexer.name }, `${indexer.name}: connection OK`);
              } catch (error) {
                this.usenetIndexerMessage = t("usenet_indexer_verify_failed", { name: indexer.name }, `${indexer.name}: connection failed`);
              }
              return true;
            }
          }
        });
      });
    });
    this.bindUsenetIndexerWizard?.();
    return `
      ${this.renderSectionHeader({ labelKey: "settings.integration.usenet.label", subtitleKey: "settings.integration.usenet.subtitle" })}
      <div class="settings-group-card settings-group-card-fill">
        <div class="settings-stack">
          ${this.renderActionRow({
            focusKey: "integration:usenet:back:indexers",
            title: t("settings.integration.backToIntegrations.title", {}, "Back"),
            subtitle: t("usenet_back_to_sources", {}, "Back to Usenet settings"),
            icon: "back"
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_indexers_title", {}, "Newznab indexers")}</div>
            <div class="settings-group-subtitle">${
              this.usenetIndexerMessage
                ? this.usenetIndexerMessage
                : t("usenet_indexers_subtitle", {}, "Search endpoints used for movie and series NZBs.")
            }</div>
          </div>
          ${this.renderActionRow({
            focusKey: "integration:usenet:indexer:add",
            title: t("usenet_indexer_add", {}, "Add indexer"),
            subtitle: t("usenet_indexer_add_subtitle", {}, "API URL, key, categories, priority, timeout and limits"),
            value: "+"
          })}
          ${
            indexers.length
              ? indexers.map((indexer) =>
                  this.renderActionRow({
                    focusKey: `integration:usenet:indexer:${indexer.id}`,
                    title: indexer.name || indexer.apiUrl,
                    subtitle: `${indexer.apiUrl}${indexer.apiPath ? indexer.apiPath : ""} · P${indexer.priority} · ${indexer.searchMode || "AUTO"}`,
                    value: indexer.enabled ? t("common.on", {}, "On") : t("common.off", {}, "Off")
                  })
                ).join("")
              : `<div class="settings-group-heading"><div class="settings-group-subtitle">${t("usenet_no_indexers", {}, "No indexers yet.")}</div></div>`
          }
        </div>
      </div>
    `;
  }

  const setSource = (updater) => UsenetSourcesStore.update(updater);
  const setPerformance = (partial) => UsenetSettingsStore.setPartial(partial);
  const choiceRow = (focusKey, titleKey, fallback, current, choices, onPick) => {
    const selected = choices.find((choice) => String(choice.id) === String(current));
    this.actionMap.set(focusKey, () => {
      this.openOptionDialog({
        title: t(titleKey, {}, fallback),
        options: choices.map((choice) => ({ id: String(choice.id), label: choice.label })),
        selectedId: String(current),
        returnFocusKey: focusKey,
        onSelect: (option) => onPick(option.id)
      });
    });
    return this.renderActionRow({
      focusKey,
      title: t(titleKey, {}, fallback),
      subtitle: selected ? selected.label : String(current ?? "")
    });
  };

  this.actionMap.set("integration:usenet:sort", () => {
    this.openOptionDialog({
      title: t("usenet_sort_title", {}, "Sort results"),
      options: USENET_SORTS.map((id) => ({ id, label: formatLabel(id) })),
      selectedId: config.sort,
      returnFocusKey: "integration:usenet:sort",
      onSelect: (option) => setSource({ sort: option.id })
    });
  });
  this.actionMap.set("integration:usenet:minResolution", () => {
    this.openOptionDialog({
      title: t("usenet_min_resolution", {}, "Minimum resolution"),
      options: [
        { id: "0", label: t("usenet_any", {}, "Any") },
        ...[480, 720, 1080, 2160].map((value) => ({ id: String(value), label: `${value}p` }))
      ],
      selectedId: String(config.minResolution),
      returnFocusKey: "integration:usenet:minResolution",
      onSelect: (option) => setSource({ minResolution: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:maxSize", () => {
    this.openOptionDialog({
      title: t("usenet_max_size", {}, "Maximum size"),
      options: [
        { id: "0", label: t("usenet_no_limit", {}, "No limit") },
        ...[1, 2, 5, 10, 20, 50, 100].map((value) => ({ id: String(value), label: `${value} GB` }))
      ],
      selectedId: String(config.maxSizeGb),
      returnFocusKey: "integration:usenet:maxSize",
      onSelect: (option) => setSource({ maxSizeGb: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:maxAge", () => {
    this.openOptionDialog({
      title: t("usenet_max_age", {}, "Maximum age"),
      options: [
        { id: "0", label: t("usenet_no_limit", {}, "No limit") },
        ...[1, 2, 5, 7, 14, 30, 60, 90].map((value) => ({ id: String(value), label: `${value} d` }))
      ],
      selectedId: String(config.maxAgeDays),
      returnFocusKey: "integration:usenet:maxAge",
      onSelect: (option) => setSource({ maxAgeDays: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:maxResults", () => {
    this.openOptionDialog({
      title: t("usenet_max_results", {}, "Results shown"),
      options: [
        { id: "0", label: t("usenet_all_results", {}, "All results") },
        ...[10, 20, 30, 50, 100, 200, 500].map((value) => ({ id: String(value), label: `${value}` }))
      ],
      selectedId: String(config.maxResults),
      returnFocusKey: "integration:usenet:maxResults",
      onSelect: (option) => setSource({ maxResults: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:indexerResults", () => {
    this.openOptionDialog({
      title: t("usenet_indexer_results_title", {}, "Indexer fetch limit"),
      subtitle: t("usenet_indexer_results_subtitle", {}, "How many items each indexer may return; zero fetches every page."),
      options: [
        { id: "0", label: t("usenet_auto", {}, "Auto") },
        ...USENET_INDEXER_RESULT_CHOICES.map((value) => ({ id: String(value), label: `${value}` }))
      ],
      selectedId: String(config.indexerResultsLimit),
      returnFocusKey: "integration:usenet:indexerResults",
      onSelect: (option) => setSource({ indexerResultsLimit: Number(option.id) })
    });
  });
  const toggleKeys = [
    ["indexerFallback", "usenet_indexer_fallback", "Indexer priority fallback", "Use lower priority indexers only when higher ones found nothing."],
    ["hideDuplicates", "usenet_hide_duplicates", "Hide duplicates", "Show a release found by several indexers once."],
    ["showReleaseNames", "usenet_show_release_names", "Show release names", "Show each release name above its details."],
    ["useStreamFormatter", "usenet_use_stream_formatter", "Use stream formatter", "Use the Debrid stream name and description templates."],
    ["availableFirst", "usenet_available_first", "Available first", "List releases that played recently before others."],
    ["progressiveResults", "usenet_progressive_results", "Progressive results", "Show each indexer's answer as it arrives."],
    ["excludeLowQuality", "usenet_exclude_low_quality", "Exclude low quality", "Hide CAM, TS, TC and screener releases."],
    ["excludeFullDisc", "usenet_exclude_full_disc", "Exclude full disc", "Hide whole Blu-ray and DVD releases."]
  ];
  toggleKeys.forEach(([field, key, fallback, subtitle]) => {
    this.actionMap.set(`integration:usenet:${field}`, () => {
      setSource((current) => ({ ...current, [field]: !current[field] }));
    });
  });
  const togglePerformanceKeys = [
    ["prewarmOnLaunch", "usenet_prewarm_on_launch", "Prewarm on launch", "Start the local Usenet engine at launch."],
    ["fastMkvStartup", "usenet_fast_mkv_startup", "Fast MKV startup", "Start playback before the whole NZB header is parsed."],
    ["fastNzbFetch", "usenet_fast_nzb_fetch", "Fast NZB fetch", "Use the faster NZB download path."],
    ["prefetchResults", "usenet_prefetch_results", "Prefetch results", "Open the highlighted release before it is selected."],
    ["cacheNzb", "usenet_cache_nzb", "Cache NZB files", "Keep downloaded NZB files in the local cache."],
    ["allowPrivateNetwork", "usenet_allow_private_network", "Allow private network", "Allow indexers on private addresses."],
    ["holeFilling", "usenet_hole_filling", "Hole filling", "Fill missing articles from other providers."],
    ["fallbackEnabled", "usenet_fallback_enabled", "Fallback providers", "Retry failed releases with lower priority providers."]
  ];
  togglePerformanceKeys.forEach(([field, key, fallback, subtitle]) => {
    this.actionMap.set(`integration:usenet:perf:${field}`, () => {
      setPerformance({ [field]: !performance[field] });
    });
  });
  this.actionMap.set("integration:usenet:addonNameFormat", () => {
    this.openTextDialog({
      title: t("usenet_addon_name_format", {}, "Source name format"),
      value: config.addonNameFormat,
      returnFocusKey: "integration:usenet:addonNameFormat",
      onSubmit: (value) => {
        setSource({ addonNameFormat: String(value || "").trim() || "{indexer.name}" });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:customAddonName", () => {
    this.openTextDialog({
      title: t("usenet_custom_addon_name", {}, "Custom source name"),
      value: config.customAddonName || "",
      returnFocusKey: "integration:usenet:customAddonName",
      onSubmit: (value) => {
        setSource({ customAddonName: String(value || "").trim() });
        return true;
      }
    });
  });
  const openLanguageDialog = (field) => {
    const currentFilters = field === "audioLanguageFilters" ? config.audioLanguageFilters : config.subtitleLanguageFilters;
    const current = currentFilters?.preferred?.[0] ||
      (field === "audioLanguageFilters" ? config.preferredAudioLanguage : config.preferredSubtitleLanguage) || "";
    this.openOptionDialog({
      title:
        field === "audioLanguageFilters"
          ? t("usenet_audio_language_title", {}, "Preferred audio language")
          : t("usenet_subtitle_language_title", {}, "Preferred subtitle language"),
      options: LANGUAGE_CHOICES.map(([id, label]) => ({ id, label })),
      selectedId: String(current || ""),
      returnFocusKey: `integration:usenet:${field}`,
      onSelect: (option) => updateRulePreference(field === "audioLanguageFilters" ? "AUDIO_LANGUAGE" : "SUBTITLE_LANGUAGE", option.id)
    });
  };
  this.actionMap.set("integration:usenet:audioLanguageFilters", () => openLanguageDialog("audioLanguageFilters"));
  this.actionMap.set("integration:usenet:subtitleLanguageFilters", () => openLanguageDialog("subtitleLanguageFilters"));

  this.actionMap.set("integration:usenet:performanceProfile", () => {
    this.openOptionDialog({
      title: t("usenet_performance_profile", {}, "Performance profile"),
      subtitle: t("usenet_performance_profile_subtitle", {}, "Memory target used by the local Usenet engine."),
      options: USENET_PERFORMANCE_PROFILES.map((id) => ({ id, label: formatLabel(id) })),
      selectedId: performance.profile,
      returnFocusKey: "integration:usenet:performanceProfile",
      onSelect: (option) => setPerformance({ profile: option.id })
    });
  });
  this.actionMap.set("integration:usenet:readAhead", () => {
    this.openOptionDialog({
      title: t("usenet_read_ahead", {}, "Read ahead"),
      options: [0, 8, 16, 32, 64, 128].map((value) => ({ id: String(value), label: value ? `${value} MB` : t("usenet_auto", {}, "Auto") })),
      selectedId: String(performance.readAhead),
      returnFocusKey: "integration:usenet:readAhead",
      onSelect: (option) => setPerformance({ readAhead: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:maxConnections", () => {
    this.openOptionDialog({
      title: t("usenet_max_connections", {}, "Max connections"),
      options: [0, 10, 20, 40, 60, 100].map((value) => ({ id: String(value), label: value ? String(value) : t("usenet_auto", {}, "Auto") })),
      selectedId: String(performance.maxConnections),
      returnFocusKey: "integration:usenet:maxConnections",
      onSelect: (option) => setPerformance({ maxConnections: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:fallbackMaxAttempts", () => {
    this.openOptionDialog({
      title: t("usenet_fallback_attempts", {}, "Fallback attempts"),
      options: [1, 3, 5, 10].map((value) => ({ id: String(value), label: String(value) })),
      selectedId: String(performance.fallbackMaxAttempts),
      returnFocusKey: "integration:usenet:fallbackMaxAttempts",
      onSelect: (option) => setPerformance({ fallbackMaxAttempts: Number(option.id) })
    });
  });
  this.actionMap.set("integration:usenet:searchUserAgent", () => {
    this.openTextDialog({
      title: t("usenet_search_user_agent", {}, "Search User-Agent"),
      value: performance.searchUserAgent || "",
      placeholder: NUVIO_USER_AGENT,
      returnFocusKey: "integration:usenet:searchUserAgent",
      onSubmit: (value) => {
        const text = String(value || "").trim();
        if (text && text !== NUVIO_USER_AGENT && !/^[\x20-\x7e]{1,256}$/.test(text)) {
          if (this.textDialog) {
            this.textDialog.statusMessage = t("usenet_invalid_user_agent", {}, "Invalid User-Agent");
            this.textDialog.statusKind = "error";
          }
          return false;
        }
        setPerformance({ searchUserAgent: text === NUVIO_USER_AGENT ? "" : text });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:downloadUserAgent", () => {
    this.openTextDialog({
      title: t("usenet_download_user_agent", {}, "Download User-Agent"),
      value: performance.downloadUserAgent || "",
      placeholder: NUVIO_USER_AGENT,
      returnFocusKey: "integration:usenet:downloadUserAgent",
      onSubmit: (value) => {
        const text = String(value || "").trim();
        if (text && text !== NUVIO_USER_AGENT && !/^[\x20-\x7e]{1,256}$/.test(text)) {
          if (this.textDialog) {
            this.textDialog.statusMessage = t("usenet_invalid_user_agent", {}, "Invalid User-Agent");
            this.textDialog.statusKind = "error";
          }
          return false;
        }
        setPerformance({ downloadUserAgent: text === NUVIO_USER_AGENT ? "" : text });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:clearStats", () => {
    UsenetOutcomeStore.clear();
  });

  const outcomes = UsenetOutcomeStore.all();
  const outcomeValues = Object.values(outcomes);
  const played = outcomeValues.filter((entry) => entry?.played).length;
  const failed = outcomeValues.filter((entry) => entry?.failed).length;
  const providerCount = config.providers.filter((provider) => provider.enabled).length;
  const indexerCount = config.indexers.filter((indexer) => indexer.enabled).length;
  const audioPreferred = config.audioLanguageFilters?.preferred?.[0] || config.preferredAudioLanguage || "";
  const subtitlePreferred = config.subtitleLanguageFilters?.preferred?.[0] || config.preferredSubtitleLanguage || "";
  const languageLabel = (value) => LANGUAGE_CHOICES.find(([id]) => id === String(value || ""))?.[1] || "Any";

  return `
      ${this.renderSectionHeader({ labelKey: "settings.integration.usenet.label", subtitleKey: "settings.integration.usenet.subtitle" })}
      <div class="settings-group-card settings-group-card-fill">
        <div class="settings-stack">
          ${this.renderActionRow({
            focusKey: "integration:back",
            title: t("settings.integration.backToIntegrations.title", {}, "Back to integrations"),
            subtitle: t("settings.integration.backToIntegrations.subtitle", {}, "Return to the integrations hub."),
            icon: "back"
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_settings_title", {}, "Built-in Usenet")}</div>
            <div class="settings-group-subtitle">${
              usenetSourceIsReady(config)
                ? t("usenet_ready_status", { providers: providerCount, indexers: indexerCount }, `Ready · ${providerCount} provider(s), ${indexerCount} indexer(s)`)
                : usenetSourceIsConfigured(config)
                  ? t("usenet_configured_off_status", {}, "Configured, but disabled or missing an enabled provider/indexer.")
                  : t("usenet_not_configured_status", {}, "Add a provider and an indexer to search Usenet.")
            }</div>
          </div>
          ${this.renderToggleRow({
            focusKey: "integration:usenet:enabled",
            title: t("usenet_enable_title", {}, "Enable built-in Usenet"),
            subtitle: t("usenet_enable_subtitle", {}, "Search connected indexers and show their releases among your streams."),
            checked: Boolean(config.enabled)
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_sources_section", {}, "Sources")}</div>
          </div>
          ${this.renderActionRow({
            focusKey: "integration:usenet:providers",
            title: t("usenet_providers_title", {}, "NNTP providers"),
            subtitle: t("usenet_providers_row_subtitle", {}, "Servers that download NZB articles."),
            value: String(providerCount)
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:indexers",
            title: t("usenet_indexers_title", {}, "Newznab indexers"),
            subtitle: t("usenet_indexers_row_subtitle", {}, "Search endpoints for movies and series."),
            value: String(indexerCount)
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_search_section", {}, "Search & filters")}</div>
          </div>
          ${choiceRow("integration:usenet:sort", "usenet_sort_title", "Sort results", config.sort, USENET_SORTS.map((id) => ({ id, label: formatLabel(id) })), (value) => setSource({ sort: value }))}
          ${this.renderActionRow({
            focusKey: "integration:usenet:audioLanguageFilters",
            title: t("usenet_audio_language_title", {}, "Preferred audio language"),
            subtitle: t("usenet_audio_language_subtitle", {}, "Ranks releases with this audio track above others."),
            value: languageLabel(audioPreferred)
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:subtitleLanguageFilters",
            title: t("usenet_subtitle_language_title", {}, "Preferred subtitle language"),
            subtitle: t("usenet_subtitle_language_subtitle", {}, "Ranks releases with this subtitle language above others."),
            value: languageLabel(subtitlePreferred)
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:minResolution",
            title: t("usenet_min_resolution", {}, "Minimum resolution"),
            value: config.minResolution ? `${config.minResolution}p` : t("usenet_any", {}, "Any")
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:maxSize",
            title: t("usenet_max_size", {}, "Maximum size"),
            value: config.maxSizeGb ? `${config.maxSizeGb} GB` : t("usenet_no_limit", {}, "No limit")
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:maxAge",
            title: t("usenet_max_age", {}, "Maximum age"),
            value: config.maxAgeDays ? `${config.maxAgeDays} d` : t("usenet_no_limit", {}, "No limit")
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:maxResults",
            title: t("usenet_max_results", {}, "Results shown"),
            value: config.maxResults === 0 ? t("usenet_all_results", {}, "All results") : String(config.maxResults)
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:indexerResults",
            title: t("usenet_indexer_results_title", {}, "Indexer fetch limit"),
            value: config.indexerResultsLimit === 0 ? t("usenet_auto", {}, "Auto") : String(config.indexerResultsLimit)
          })}
          ${toggleKeys.map(([field, key, fallback, subtitle]) =>
            this.renderToggleRow({
              focusKey: `integration:usenet:${field}`,
              title: t(key, {}, fallback),
              subtitle,
              checked: Boolean(config[field])
            })
          ).join("")}
          ${this.renderActionRow({
            focusKey: "integration:usenet:addonNameFormat",
            title: t("usenet_addon_name_format", {}, "Source name format"),
            subtitle: t("usenet_addon_name_format_subtitle", {}, "Variables: {indexer.name}, {indexer.customName}, {indexer.host}, {indexer.url}"),
            value: config.addonNameFormat
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:customAddonName",
            title: t("usenet_custom_addon_name", {}, "Custom source name"),
            subtitle: t("usenet_custom_addon_name_subtitle", {}, "Shows all Usenet results in one source with this name."),
            value: config.customAddonName || GROUP_NAME
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_performance_section", {}, "Playback & performance")}</div>
          </div>
          ${choiceRow("integration:usenet:performanceProfile", "usenet_performance_profile", "Performance profile", performance.profile, USENET_PERFORMANCE_PROFILES.map((id) => ({ id, label: formatLabel(id) })), (value) => setPerformance({ profile: value }))}
          ${this.renderActionRow({
            focusKey: "integration:usenet:readAhead",
            title: t("usenet_read_ahead", {}, "Read ahead"),
            value: performance.readAhead ? `${performance.readAhead} MB` : t("usenet_auto", {}, "Auto")
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:maxConnections",
            title: t("usenet_max_connections", {}, "Max connections"),
            value: performance.maxConnections ? String(performance.maxConnections) : t("usenet_auto", {}, "Auto")
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:fallbackMaxAttempts",
            title: t("usenet_fallback_attempts", {}, "Fallback attempts"),
            value: String(performance.fallbackMaxAttempts)
          })}
          ${togglePerformanceKeys.map(([field, key, fallback, subtitle]) =>
            this.renderToggleRow({
              focusKey: `integration:usenet:perf:${field}`,
              title: t(key, {}, fallback),
              subtitle,
              checked: Boolean(performance[field])
            })
          ).join("")}
          ${this.renderActionRow({
            focusKey: "integration:usenet:searchUserAgent",
            title: t("usenet_search_user_agent", {}, "Search User-Agent"),
            subtitle: NUVIO_USER_AGENT,
            value: performance.searchUserAgent || t("usenet_auto", {}, "Auto")
          })}
          ${this.renderActionRow({
            focusKey: "integration:usenet:downloadUserAgent",
            title: t("usenet_download_user_agent", {}, "Download User-Agent"),
            subtitle: NUVIO_USER_AGENT,
            value: performance.downloadUserAgent || t("usenet_auto", {}, "Auto")
          })}
          <div class="settings-group-heading">
            <div class="settings-group-title">${t("usenet_diagnostics_section", {}, "Diagnostics")}</div>
            <div class="settings-group-subtitle">${t("usenet_diagnostics_counts", { played, failed }, `Recent releases: ${played} played, ${failed} unavailable.`)}</div>
          </div>
          ${this.renderActionRow({
            focusKey: "integration:usenet:clearStats",
            title: t("usenet_clear_stats", {}, "Clear release history"),
            subtitle: t("usenet_clear_stats_subtitle", {}, "Forget which releases played or failed.")
          })}
        </div>
      </div>
    `;
}

export function bindUsenetProviderWizard() {
  if (this.__usenetProviderWizardBound) {
    this.openUsenetProviderStep = this.__openUsenetProviderStep;
    return;
  }
  const stepDefs = (draft) => [
    {
      key: "name",
      type: "text",
      title: "Provider name",
      value: draft.name || "",
      apply: (value) => {
        draft.name = String(value || "").trim();
        if (!draft.name) throw new Error("Name is required");
      }
    },
    {
      key: "host",
      type: "text",
      title: "Server host",
      value: draft.host || "",
      apply: (value) => {
        draft.host = String(value || "").trim();
        if (!draft.host) throw new Error("Host is required");
      }
    },
    {
      key: "port",
      type: "option",
      title: "Port",
      options: [563, 119, 443, 80, 8119].map((value) => ({ id: String(value), label: String(value) })),
      value: draft.port,
      apply: (value) => {
        draft.port = Number(value) || 563;
      }
    },
    {
      key: "tls",
      type: "option",
      title: "Encryption",
      options: [{ id: "true", label: "TLS (nntps)" }, { id: "false", label: "Plain (nntp)" }],
      value: String(draft.tls !== false),
      apply: (value) => {
        draft.tls = value === "true";
      }
    },
    {
      key: "username",
      type: "text",
      title: "Username (optional)",
      value: draft.username || "",
      allowEmpty: true,
      apply: (value) => {
        draft.username = String(value || "");
      }
    },
    {
      key: "password",
      type: "text",
      secret: true,
      title: "Password (optional)",
      value: draft.password || "",
      allowEmpty: true,
      apply: (value) => {
        draft.password = String(value || "");
      }
    },
    {
      key: "connections",
      type: "option",
      title: "Connections",
      options: [5, 10, 20, 40, 50].map((value) => ({ id: String(value), label: String(value) })),
      value: draft.connections,
      apply: (value) => {
        draft.connections = Number(value) || 20;
      }
    },
    {
      key: "priority",
      type: "option",
      title: "Priority",
      options: USENET_PRIORITIES.map((value) => ({ id: String(value), label: String(value) })),
      value: draft.priority,
      apply: (value) => {
        draft.priority = Number(value) || 1;
      }
    }
  ];
  const finish = (draft) => {
    try {
      UsenetSourcesStore.replaceProvider(draft);
      this.usenetView = "providers";
      return true;
    } catch (error) {
      if (this.textDialog) {
        this.textDialog.statusMessage = String(error?.message || error);
        this.textDialog.statusKind = "error";
      }
      return false;
    }
  };
  const openStep = (draft, index) => {
    const steps = stepDefs(draft);
    if (index >= steps.length) {
      return finish(draft);
    }
    const step = steps[index];
    const returnFocusKey = "integration:usenet:providers";
    if (step.type === "option") {
      this.openOptionDialog({
        title: step.title,
        options: step.options,
        selectedId: String(step.value ?? ""),
        returnFocusKey,
        onSelect: (option) => {
          step.apply(option.id);
          if (index + 1 >= steps.length) {
            const done = finish(draft);
            if (!done) this.openUsenetProviderStep("name", draft);
            return done;
          }
          this.openOptionDialog({
            title: steps[index + 1].title,
            ...(steps[index + 1].type === "option"
              ? { options: steps[index + 1].options }
              : {})
          });
          // Re-open through the text/option chain; returning false keeps rendering the new dialog.
          this.openUsenetProviderStep(steps[index + 1].key, draft);
          return false;
        }
      });
    } else {
      this.openTextDialog({
        title: step.title,
        value: step.value || "",
        secret: Boolean(step.secret),
        returnFocusKey,
        onSubmit: (value) => {
          try {
            step.apply(value);
          } catch (error) {
            if (this.textDialog) {
              this.textDialog.statusMessage = String(error?.message || error);
              this.textDialog.statusKind = "error";
            }
            return false;
          }
          if (index + 1 >= steps.length) return finish(draft);
          this.openUsenetProviderStep(steps[index + 1].key, draft);
          return false;
        }
      });
    }
    return true;
  };
  const start = (stepKey, draftInput) => {
    const draft = { ...draftInput };
    const steps = stepDefs(draft);
    const index = Math.max(0, steps.findIndex((step) => step.key === stepKey));
    // When a step is chosen, run its dialog directly; the next callback continues from index + 1.
    const step = steps[index];
    if (step.type === "option") {
      this.openOptionDialog({
        title: step.title,
        options: step.options,
        selectedId: String(step.value ?? ""),
        returnFocusKey: "integration:usenet:providers",
        onSelect: (option) => {
          step.apply(option.id);
          if (index + 1 >= steps.length) return finish(draft);
          this.optionDialog = null;
          this.openUsenetProviderStep(steps[index + 1].key, draft);
          return false;
        }
      });
    } else {
      this.openTextDialog({
        title: step.title,
        value: step.value || "",
        secret: Boolean(step.secret),
        returnFocusKey: "integration:usenet:providers",
        onSubmit: (value) => {
          try {
            step.apply(value);
          } catch (error) {
            if (this.textDialog) {
              this.textDialog.statusMessage = String(error?.message || error);
              this.textDialog.statusKind = "error";
            }
            return false;
          }
          if (index + 1 >= steps.length) return finish(draft);
          this.textDialog = null;
          if (steps[index + 1].type === "text") this.optionDialog = null;
          this.openUsenetProviderStep(steps[index + 1].key, draft);
          return false;
        }
      });
    }
  };
  this.__openUsenetProviderStep = start;
  this.openUsenetProviderStep = start;
  this.__usenetProviderWizardBound = true;
}

export function bindUsenetIndexerWizard() {
  if (this.__usenetIndexerWizardBound) {
    this.openUsenetIndexerStep = this.__openUsenetIndexerStep;
    return;
  }
  const stepDefs = (draft) => [
    {
      key: "name",
      type: "text",
      title: "Indexer name",
      value: draft.name || "",
      apply: (value) => {
        draft.name = String(value || "").trim();
        if (!draft.name) throw new Error("Name is required");
      }
    },
    {
      key: "apiUrl",
      type: "text",
      title: "API URL",
      value: draft.apiUrl || "",
      apply: (value) => {
        draft.apiUrl = String(value || "").trim();
        if (!draft.apiUrl) throw new Error("API URL is required");
      }
    },
    {
      key: "apiKey",
      type: "text",
      title: "API key",
      value: draft.apiKey || "",
      secret: true,
      apply: (value) => {
        draft.apiKey = String(value || "").trim();
      }
    },
    {
      key: "apiPath",
      type: "text",
      title: "API path",
      value: draft.apiPath || DEFAULT_API_PATH,
      allowEmpty: true,
      apply: (value) => {
        draft.apiPath = String(value || "").trim();
      }
    },
    {
      key: "priority",
      type: "option",
      title: "Priority",
      options: USENET_PRIORITIES.map((value) => ({ id: String(value), label: String(value) })),
      value: draft.priority,
      apply: (value) => {
        draft.priority = Number(value) || 1;
      }
    },
    {
      key: "movieCategories",
      type: "text",
      title: "Movie categories",
      value: draft.movieCategories || "",
      allowEmpty: true,
      apply: (value) => {
        draft.movieCategories = String(value || "").trim();
      }
    },
    {
      key: "tvCategories",
      type: "text",
      title: "TV categories",
      value: draft.tvCategories || "",
      allowEmpty: true,
      apply: (value) => {
        draft.tvCategories = String(value || "").trim();
      }
    },
    {
      key: "timeoutSeconds",
      type: "option",
      title: "Timeout",
      options: [{ id: "25", label: "25 s" }, ...USENET_INDEXER_TIMEOUT_CHOICES.map((value) => ({ id: String(value), label: `${value} s` }))],
      value: draft.timeoutSeconds || 25,
      apply: (value) => {
        draft.timeoutSeconds = Number(value) || 25;
      }
    },
    {
      key: "fetchResultsLimit",
      type: "option",
      title: "Fetch limit",
      options: [{ id: "", label: "Global" }, ...USENET_INDEXER_RESULT_CHOICES.map((value) => ({ id: String(value), label: String(value) }))],
      value: draft.fetchResultsLimit == null ? "" : String(draft.fetchResultsLimit),
      apply: (value) => {
        draft.fetchResultsLimit = value === "" ? null : Number(value);
      }
    },
    {
      key: "searchMode",
      type: "option",
      title: "Search mode",
      options: USENET_SEARCH_MODES.map((value) => ({ id: value, label: formatLabel(value) })),
      value: draft.searchMode || "AUTO",
      apply: (value) => {
        draft.searchMode = value;
      }
    },
    {
      key: "searchUserAgent",
      type: "text",
      title: "Search User-Agent (optional)",
      value: draft.searchUserAgent || "",
      allowEmpty: true,
      apply: (value) => {
        draft.searchUserAgent = String(value || "").trim();
      }
    },
    {
      key: "downloadUserAgent",
      type: "text",
      title: "Download User-Agent (optional)",
      value: draft.downloadUserAgent || "",
      allowEmpty: true,
      apply: (value) => {
        draft.downloadUserAgent = String(value || "").trim();
      }
    }
  ];
  const finish = (draft) => {
    try {
      UsenetSourcesStore.replaceIndexer(draft);
      this.usenetView = "indexers";
      return true;
    } catch (error) {
      if (this.textDialog) {
        this.textDialog.statusMessage = String(error?.message || error);
        this.textDialog.statusKind = "error";
      }
      return false;
    }
  };
  const start = (stepKey, draftInput) => {
    const draft = { ...draftInput };
    const steps = stepDefs(draft);
    const index = Math.max(0, steps.findIndex((step) => step.key === stepKey));
    const step = steps[index];
    if (step.type === "option") {
      this.openOptionDialog({
        title: step.title,
        options: step.options,
        selectedId: String(step.value ?? ""),
        returnFocusKey: "integration:usenet:indexers",
        onSelect: (option) => {
          step.apply(option.id);
          if (index + 1 >= steps.length) return finish(draft);
          this.optionDialog = null;
          this.openUsenetIndexerStep(steps[index + 1].key, draft);
          return false;
        }
      });
    } else {
      this.openTextDialog({
        title: step.title,
        value: step.value || "",
        secret: Boolean(step.secret),
        returnFocusKey: "integration:usenet:indexers",
        onSubmit: (value) => {
          try {
            step.apply(value);
          } catch (error) {
            if (this.textDialog) {
              this.textDialog.statusMessage = String(error?.message || error);
              this.textDialog.statusKind = "error";
            }
            return false;
          }
          if (index + 1 >= steps.length) return finish(draft);
          this.textDialog = null;
          if (steps[index + 1].type === "text") this.optionDialog = null;
          this.openUsenetIndexerStep(steps[index + 1].key, draft);
          return false;
        }
      });
    }
  };
  this.__openUsenetIndexerStep = start;
  this.openUsenetIndexerStep = start;
  this.__usenetIndexerWizardBound = true;
}
