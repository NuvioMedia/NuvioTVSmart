/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";
import {
  DEFAULT_API_PATH,
  USENET_INDEXER_RESULT_CHOICES,
  USENET_INDEXER_TIMEOUT_CHOICES,
  USENET_MAX_LISTED_RESULTS,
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
import { NUVIO_USER_AGENT, USENET_PERFORMANCE_PROFILES, UsenetSettingsStore } from "../../../data/local/usenetSettingsStore.js";
import { GROUP_NAME } from "../../../core/usenet/usenetRelease.js";
import { UsenetProviderTester, usenetProviderTestMessageKey } from "../../../core/usenet/usenetProviderTester.js";
import { UsenetProviderTuner } from "../../../core/usenet/usenetProviderTuner.js";
import { UsenetResolver } from "../../../core/usenet/usenetResolver.js";
import { StatsContent, StatsPeriod, UsenetSourceStats } from "../../../core/usenet/usenetSourceStats.js";
import { buildUsenetDiagnosticsBody, buildUsenetTuneView } from "./settingsUsenetDiagnostics.js";
import { openUsenetPhoneConfig } from "./settingsUsenetPhone.js";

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

function priorityLabel(t, value) {
  return t("usenet_priority_value", [Number(value)], `Priority ${value}`);
}

function reorderBySamePriority(list, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  if (list[target]?.priority !== list[index]?.priority) return list;
  const next = list.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function renderUsenetIntegrationDetail(model = {}) {
  const { t, escapeHtml } = internals;
  bindUsenetProviderWizard.call(this);
  bindUsenetIndexerWizard.call(this);
  const config = UsenetSourcesStore.get();
  const performance = UsenetSettingsStore.get();
  const expanded =
    this.usenetExpanded instanceof Set
      ? this.usenetExpanded
      : new Set([...(config.providers.length ? [] : ["providers"]), ...(config.indexers.length ? [] : ["indexers"])]);
  this.usenetExpanded = expanded;
  const toggleSection = (section) => {
    if (expanded.has(section)) {
      expanded.delete(section);
    } else {
      expanded.add(section);
      if (section === "diagnostics") {
        void UsenetResolver.flushProviderStats?.();
      }
    }
    this.usenetExpanded = new Set(expanded);
  };
  ["providers", "indexers", "search", "playback", "diagnostics"].forEach((section) => {
    this.actionMap.set(`integration:usenet:section:${section}`, () => toggleSection(section));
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
      message: t(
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

  this.actionMap.set("integration:usenet:phone", () => {
    void openUsenetPhoneConfig(this, "integration:usenet:phone");
  });
  this.actionMap.set("integration:usenet:rankingPhone", () => {
    void openUsenetPhoneConfig(this, "integration:usenet:rankingPhone", "ranking");
  });
  const setSource = (updater) => UsenetSourcesStore.update(updater);
  const setPerformance = (partial) => UsenetSettingsStore.setPartial(partial);

  const providers = config.providers || [];
  const indexers = config.indexers || [];
  this.actionMap.set("integration:usenet:provider:add", () => {
    this.openUsenetProviderStep?.("name", normalizeUsenetProvider({ port: 563, tls: true, connections: 20, priority: 1 }));
  });
  providers.forEach((provider, providerIndex) => {
    this.actionMap.set(`integration:usenet:provider:${provider.id}`, () => {
      const canMoveUp = providerIndex > 0 && providers[providerIndex - 1]?.priority === provider.priority;
      const canMoveDown = providerIndex + 1 < providers.length && providers[providerIndex + 1]?.priority === provider.priority;
      const options = [
        { id: "edit", label: t("usenet_source_edit", {}, "Edit") },
        { id: "verify", label: t("usenet_provider_test", {}, "Test provider") },
        { id: "tune", label: t("usenet_provider_tune", {}, "Tune connections") },
        { id: "priority", label: t("usenet_priority", {}, "Priority") },
        { id: "toggle", label: provider.enabled ? t("common.disable", {}, "Disable") : t("common.enable", {}, "Enable") },
        { id: "delete", label: t("usenet_source_delete", {}, "Delete") },
        { id: "cancel", label: t("common.cancel", {}, "Cancel") }
      ];
      if (canMoveUp) options.splice(options.length - 1, 0, { id: "moveUp", label: t("usenet_move_up", {}, "Move up") });
      if (canMoveDown) options.splice(options.length - 1, 0, { id: "moveDown", label: t("usenet_move_down", {}, "Move down") });
      this.openOptionDialog({
        title: provider.name || provider.host || "Usenet provider",
        subtitle: `${provider.host}:${provider.port}`,
        options,
        selectedId: "edit",
        returnFocusKey: `integration:usenet:provider:${provider.id}`,
        onSelect: (option) => {
          if (option.id === "edit") {
            this.openUsenetProviderStep?.("name", { ...provider });
            return false;
          }
          if (option.id === "verify") {
            this.usenetProviderStatuses = this.usenetProviderStatuses || {};
            this.usenetProviderStatuses[provider.id] = t("usenet_provider_test_running", {}, "Connecting…");
            void (async () => {
              let key = "usenet_provider_test_unreachable";
              try {
                const result = await UsenetProviderTester.test(provider, {
                  allowPrivateNetwork: Boolean(UsenetSettingsStore.get()?.allowPrivateNetwork)
                });
                key = usenetProviderTestMessageKey(result.result, result.anonymous);
              } catch (_) {}
              this.usenetProviderStatuses[provider.id] = t(key, {}, "Could not connect.");
              if (this.isMounted && this.activeSection === "integration") {
                void this.render({ refreshModel: false });
              }
            })();
            void this.render({ refreshModel: false });
            return true;
          }
          if (option.id === "tune") {
            openUsenetTuneDialog(this, provider, `integration:usenet:provider:${provider.id}`);
            return false;
          }
          if (option.id === "priority") {
            this.openOptionDialog({
              title: t("usenet_priority", {}, "Priority"),
              subtitle: t("usenet_provider_priority_hint", {}, "Lower numbers are used first."),
              options: USENET_PRIORITIES.map((value) => ({ id: String(value), label: priorityLabel(t, value) })),
              selectedId: String(provider.priority),
              returnFocusKey: `integration:usenet:provider:${provider.id}`,
              onSelect: (choice) => {
                UsenetSourcesStore.replaceProvider({ ...provider, priority: Number(choice.id) || 1 });
              }
            });
            return false;
          }
          if (option.id === "toggle") {
            UsenetSourcesStore.replaceProvider({ ...provider, enabled: !provider.enabled });
          } else if (option.id === "delete") {
            this.openOptionDialog({
              title: t("usenet_source_delete", {}, "Delete"),
              message: t("usenet_delete_confirm", {}, "This source will be removed from this profile."),
              options: [
                { id: "cancel", label: t("action_cancel", {}, "Cancel") },
                { id: "delete", label: t("usenet_source_delete", {}, "Delete") }
              ],
              selectedId: "cancel",
              returnFocusKey: `integration:usenet:provider:${provider.id}`,
              onSelect: (choice) => {
                if (choice.id === "delete") UsenetSourcesStore.removeProvider(provider.id);
              }
            });
            return false;
          } else if (option.id === "moveUp") {
            setSource((current) => ({
              ...current,
              providers: reorderBySamePriority(current.providers, providerIndex, -1)
            }));
          } else if (option.id === "moveDown") {
            setSource((current) => ({
              ...current,
              providers: reorderBySamePriority(current.providers, providerIndex, 1)
            }));
          }
        }
      });
    });
  });

  this.actionMap.set("integration:usenet:indexer:add", () => {
    this.openUsenetIndexerStep?.(
      "name",
      normalizeUsenetIndexer({
        apiPath: DEFAULT_API_PATH,
        priority: 1,
        timeoutSeconds: 25,
        searchMode: "AUTO",
        rejectConflictingIds: true
      })
    );
  });
  indexers.forEach((indexer, indexerIndex) => {
    this.actionMap.set(`integration:usenet:indexer:${indexer.id}`, () => {
      const canMoveUp = indexerIndex > 0 && indexers[indexerIndex - 1]?.priority === indexer.priority;
      const canMoveDown = indexerIndex + 1 < indexers.length && indexers[indexerIndex + 1]?.priority === indexer.priority;
      const options = [
        { id: "edit", label: t("usenet_source_edit", {}, "Edit") },
        { id: "priority", label: t("usenet_priority", {}, "Priority") },
        { id: "verify", label: t("usenet_indexer_verify", {}, "Test connection") },
        { id: "toggle", label: indexer.enabled ? t("common.disable", {}, "Disable") : t("common.enable", {}, "Enable") },
        { id: "delete", label: t("usenet_source_delete", {}, "Delete") },
        { id: "cancel", label: t("common.cancel", {}, "Cancel") }
      ];
      if (canMoveUp) options.splice(options.length - 1, 0, { id: "moveUp", label: t("usenet_move_up", {}, "Move up") });
      if (canMoveDown) options.splice(options.length - 1, 0, { id: "moveDown", label: t("usenet_move_down", {}, "Move down") });
      this.openOptionDialog({
        title: indexer.name || "Usenet indexer",
        subtitle: indexer.apiUrl,
        options,
        selectedId: "edit",
        returnFocusKey: `integration:usenet:indexer:${indexer.id}`,
        onSelect: async (option) => {
          if (option.id === "edit") {
            this.openUsenetIndexerStep?.("name", { ...indexer });
            return false;
          }
          if (option.id === "priority") {
            this.openOptionDialog({
              title: t("usenet_priority", {}, "Priority"),
              subtitle: t("usenet_indexer_priority_hint", {}, "Lower numbers are used first."),
              options: USENET_PRIORITIES.map((value) => ({ id: String(value), label: priorityLabel(t, value) })),
              selectedId: String(indexer.priority),
              returnFocusKey: `integration:usenet:indexer:${indexer.id}`,
              onSelect: (choice) => {
                UsenetSourcesStore.replaceIndexer({ ...indexer, priority: Number(choice.id) || 1 });
              }
            });
            return false;
          }
          if (option.id === "toggle") {
            UsenetSourcesStore.replaceIndexer({ ...indexer, enabled: !indexer.enabled });
            return true;
          }
          if (option.id === "delete") {
            this.openOptionDialog({
              title: t("usenet_source_delete", {}, "Delete"),
              message: t("usenet_delete_confirm", {}, "This source will be removed from this profile."),
              options: [
                { id: "cancel", label: t("action_cancel", {}, "Cancel") },
                { id: "delete", label: t("usenet_source_delete", {}, "Delete") }
              ],
              selectedId: "cancel",
              returnFocusKey: `integration:usenet:indexer:${indexer.id}`,
              onSelect: (choice) => {
                if (choice.id === "delete") UsenetSourcesStore.removeIndexer(indexer.id);
              }
            });
            return false;
          }
          if (option.id === "moveUp") {
            setSource((current) => ({
              ...current,
              indexers: reorderBySamePriority(current.indexers, indexerIndex, -1)
            }));
            return true;
          }
          if (option.id === "moveDown") {
            setSource((current) => ({
              ...current,
              indexers: reorderBySamePriority(current.indexers, indexerIndex, 1)
            }));
            return true;
          }
          if (option.id === "verify") {
            this.usenetIndexerStatuses = this.usenetIndexerStatuses || {};
            this.usenetIndexerStatuses[indexer.id] = t("usenet_test_running", {}, "Testing…");
            void (async () => {
              try {
                const { DEFAULT_NEWZNAB_CLIENT } = await import("../../../core/usenet/newznabClient.js");
                await DEFAULT_NEWZNAB_CLIENT.verify(indexer);
                this.usenetIndexerStatuses[indexer.id] = t("usenet_test_success", {}, "Connection OK");
              } catch (error) {
                this.usenetIndexerStatuses[indexer.id] = t("usenet_test_failed", {}, "Connection failed");
              }
              if (this.isMounted && this.activeSection === "integration") {
                void this.render({ refreshModel: false });
              }
            })();
            void this.render({ refreshModel: false });
            return true;
          }
        }
      });
    });
  });

  this.actionMap.set("integration:usenet:indexerFallback", () => {
    setSource((current) => ({ ...current, indexerFallback: !current.indexerFallback }));
  });
  this.actionMap.set("integration:usenet:hideDuplicates", () => {
    setSource((current) => ({ ...current, hideDuplicates: !current.hideDuplicates }));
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

  const openChoice = ({ title, subtitle = "", options, selectedId, returnFocusKey, onPick, onCancel }) => {
    this.openOptionDialog({
      title,
      subtitle,
      options: options.map((option) => ({ id: String(option.id), label: option.label })),
      selectedId: String(selectedId ?? ""),
      returnFocusKey,
      onSelect: (option) => onPick(option.id),
      onClose: onCancel
    });
  };

  const openFilters = () => {
    const choose = (key, title, values, labelFor, selected) => {
      openChoice({
        title,
        options: values.map((value) => ({ id: value, label: labelFor(value) })),
        selectedId: selected,
        returnFocusKey: "integration:usenet:filters",
        onPick: (id) => {
          if (key === "minResolution") setSource({ minResolution: Number(id) });
          else if (key === "maxSizeGb") setSource({ maxSizeGb: Number(id) });
          else if (key === "maxAgeDays") setSource({ maxAgeDays: Number(id) });
          setTimeout(() => {
            openFilters();
            if (this.isMounted) void this.render({ refreshModel: false });
          }, 0);
          return true;
        },
        onCancel: () => {
          this.contentFocusKey = "integration:usenet:filters";
        }
      });
    };
    const rows = [
      {
        id: "resolution",
        label: t("usenet_min_resolution", {}, "Minimum resolution"),
        value: config.minResolution ? `${config.minResolution}p` : t("usenet_no_limit", {}, "No limit")
      },
      {
        id: "size",
        label: t("usenet_max_size", {}, "Maximum size"),
        value: config.maxSizeGb ? `${config.maxSizeGb} GB` : t("usenet_no_limit", {}, "No limit")
      },
      {
        id: "age",
        label: t("usenet_max_age", {}, "Maximum age"),
        value: config.maxAgeDays ? `${config.maxAgeDays}d` : t("usenet_no_limit", {}, "No limit")
      },
      {
        id: "excludeLowQuality",
        label: t("usenet_exclude_low_quality", {}, "Exclude low quality"),
        value: config.excludeLowQuality ? t("common.on", {}, "On") : t("common.off", {}, "Off")
      },
      {
        id: "excludeFullDisc",
        label: t("usenet_exclude_full_disc", {}, "Exclude full disc"),
        value: config.excludeFullDisc ? t("common.on", {}, "On") : t("common.off", {}, "Off")
      }
    ];
    this.openOptionDialog({
      title: t("usenet_filters", {}, "Filters"),
      options: rows,
      returnFocusKey: "integration:usenet:filters",
      onSelect: (option) => {
        if (option.id === "resolution") {
          choose(
            "minResolution",
            t("usenet_min_resolution", {}, "Minimum resolution"),
            [0, 480, 720, 1080, 2160],
            (value) => (value ? `${value}p` : t("usenet_no_limit", {}, "No limit")),
            config.minResolution
          );
          return false;
        }
        if (option.id === "size") {
          choose(
            "maxSizeGb",
            t("usenet_max_size", {}, "Maximum size"),
            [0, 5, 10, 20, 40, 80, 120, 200],
            (value) => (value ? `${value} GB` : t("usenet_no_limit", {}, "No limit")),
            config.maxSizeGb
          );
          return false;
        }
        if (option.id === "age") {
          choose(
            "maxAgeDays",
            t("usenet_max_age", {}, "Maximum age"),
            [0, 30, 90, 365, 1000, 3000, 5000],
            (value) => (value ? `${value}d` : t("usenet_no_limit", {}, "No limit")),
            config.maxAgeDays
          );
          return false;
        }
        if (option.id === "excludeLowQuality") {
          setSource({ excludeLowQuality: !config.excludeLowQuality });
        } else if (option.id === "excludeFullDisc") {
          setSource({ excludeFullDisc: !config.excludeFullDisc });
        }
        setTimeout(() => {
          openFilters();
          if (this.isMounted) void this.render({ refreshModel: false });
        }, 0);
        return false;
      },
      onClose: () => {
        this.contentFocusKey = "integration:usenet:filters";
      }
    });
  };
  this.actionMap.set("integration:usenet:filters", openFilters);

  const openSortPriority = () => {
    const choose = ({ title, subtitle, options, selectedId, onPick }) => {
      openChoice({
        title,
        subtitle,
        options,
        selectedId,
        returnFocusKey: "integration:usenet:sortPriority",
        onPick: (id) => {
          onPick(id);
          setTimeout(() => {
            openSortPriority();
            if (this.isMounted) void this.render({ refreshModel: false });
          }, 0);
          return true;
        },
        onCancel: () => {
          this.contentFocusKey = "integration:usenet:sortPriority";
        }
      });
    };
    const rows = [
      {
        id: "sort",
        label: t("usenet_sort_results", {}, "Sort results"),
        value: formatLabel(config.sort)
      },
      {
        id: "audio",
        label: t("usenet_audio_language_title", {}, "Preferred audio language"),
        value:
          LANGUAGE_CHOICES.find(
            ([id]) => id === (config.audioLanguageFilters?.preferred?.[0] || config.preferredAudioLanguage || "")
          )?.[1] || "Any"
      },
      {
        id: "subtitle",
        label: t("usenet_subtitle_language_title", {}, "Preferred subtitle language"),
        value:
          LANGUAGE_CHOICES.find(
            ([id]) => id === (config.subtitleLanguageFilters?.preferred?.[0] || config.preferredSubtitleLanguage || "")
          )?.[1] || "Any"
      }
    ];
    this.openOptionDialog({
      title: t("usenet_sort_priority", {}, "Sort priority"),
      subtitle: t("usenet_sort_priority_hint", {}, "Choose how releases are ranked."),
      options: rows,
      returnFocusKey: "integration:usenet:sortPriority",
      onSelect: (option) => {
        if (option.id === "sort") {
          choose({
            title: t("usenet_sort_results", {}, "Sort results"),
            options: USENET_SORTS.map((id) => ({ id, label: formatLabel(id) })),
            selectedId: config.sort,
            onPick: (id) => setSource({ sort: id })
          });
        } else if (option.id === "audio" || option.id === "subtitle") {
          const criterion = option.id === "audio" ? "AUDIO_LANGUAGE" : "SUBTITLE_LANGUAGE";
          const field = option.id === "audio" ? "audioLanguageFilters" : "subtitleLanguageFilters";
          const currentValue =
            option.id === "audio"
              ? config.audioLanguageFilters?.preferred?.[0] || config.preferredAudioLanguage || ""
              : config.subtitleLanguageFilters?.preferred?.[0] || config.preferredSubtitleLanguage || "";
          choose({
            title:
              option.id === "audio"
                ? t("usenet_audio_language_title", {}, "Preferred audio language")
                : t("usenet_subtitle_language_title", {}, "Preferred subtitle language"),
            options: LANGUAGE_CHOICES.map(([id, label]) => ({ id, label })),
            selectedId: currentValue,
            onPick: (value) => {
              UsenetSourcesStore.update((current) => {
                const existing =
                  criterion === "AUDIO_LANGUAGE"
                    ? current.audioLanguageFilters || {
                        preferred: current.preferredAudioLanguage ? [current.preferredAudioLanguage] : []
                      }
                    : current.subtitleLanguageFilters || {
                        preferred: current.preferredSubtitleLanguage ? [current.preferredSubtitleLanguage] : []
                      };
                const preferred = value ? [value] : [];
                const filters = { ...existing, preferred, sortEnabled: existing.sortEnabled !== false };
                return {
                  ...current,
                  ...(criterion === "AUDIO_LANGUAGE"
                    ? { audioLanguageFilters: filters, preferredAudioLanguage: null }
                    : { subtitleLanguageFilters: filters, preferredSubtitleLanguage: null }),
                  sortPriority:
                    value && !(current.sortPriority || []).includes(criterion)
                      ? [...(current.sortPriority || []), criterion]
                      : current.sortPriority
                };
              });
            }
          });
        }
        return false;
      },
      onClose: () => {
        this.contentFocusKey = "integration:usenet:sortPriority";
      }
    });
  };
  this.actionMap.set("integration:usenet:sortPriority", openSortPriority);

  this.actionMap.set("integration:usenet:maxResults", () => {
    const limitFor = (value) => (value === 0 ? t("usenet_no_limit", {}, "No limit") : String(value));
    openChoice({
      title: t("usenet_result_limit", {}, "Results shown"),
      subtitle: t("usenet_result_limit_description", {}, "How many releases the built-in Usenet source lists."),
      options: [0, 10, 25, 50, 100, 200, USENET_MAX_LISTED_RESULTS].map((value) => ({
        id: value,
        label: limitFor(value)
      })),
      selectedId: config.maxResults,
      returnFocusKey: "integration:usenet:maxResults",
      onPick: (id) => {
        setSource({ maxResults: Number(id) });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:indexerResults", () => {
    const autoEffective = config.maxResults === 0 ? USENET_MAX_LISTED_RESULTS : Math.max(200, Number(config.maxResults) || 0);
    openChoice({
      title: t("usenet_indexer_results", {}, "Indexer fetch limit"),
      subtitle: t("usenet_indexer_results_description", {}, "How many items each indexer may return; zero fetches every page."),
      options: [
        {
          id: 0,
          label: t("usenet_indexer_results_auto", [autoEffective], `Auto (${autoEffective})`)
        },
        ...USENET_INDEXER_RESULT_CHOICES.map((value) => ({ id: value, label: String(value) }))
      ],
      selectedId: config.indexerResultsLimit,
      returnFocusKey: "integration:usenet:indexerResults",
      onPick: (id) => {
        setSource({ indexerResultsLimit: Number(id) });
        return true;
      }
    });
  });

  const sourceToggles = [
    ["progressiveResults", "usenet_progressive_results", "Show each indexer's answer as it arrives."],
    ["availableFirst", "usenet_available_first", "List releases that played recently before others."],
    ["useStreamFormatter", "usenet_use_stream_formatter", "Use the Debrid stream name and description templates."]
  ];
  sourceToggles.forEach(([field, key, fallback]) => {
    this.actionMap.set(`integration:usenet:${field}`, () => {
      setSource((current) => ({ ...current, [field]: !current[field] }));
    });
  });
  this.actionMap.set("integration:usenet:showReleaseNames", () => {
    setSource((current) => ({ ...current, showReleaseNames: !current.showReleaseNames }));
  });

  this.actionMap.set("integration:usenet:selfHosted", () => {
    setPerformance({ allowPrivateNetwork: !performance.allowPrivateNetwork });
  });
  this.actionMap.set("integration:usenet:fallbackEnabled", () => {
    setPerformance({ fallbackEnabled: !performance.fallbackEnabled });
  });
  this.actionMap.set("integration:usenet:holeFilling", () => {
    setPerformance({ holeFilling: !performance.holeFilling });
  });
  const performanceToggles = [
    ["prefetchResults", "usenet_prefetch_results", "Open the highlighted release before it is selected."],
    ["cacheNzb", "usenet_cache_nzb", "Keep downloaded NZB files in the local cache."],
    ["fastMkvStartup", "usenet_fast_mkv_startup", "Start playback before the whole NZB header is parsed."],
    ["fastNzbFetch", "usenet_fast_nzb_fetch", "Use the faster NZB download path."],
    ["prewarmOnLaunch", "usenet_prewarm_on_launch", "Start the local Usenet engine at launch."]
  ];
  performanceToggles.forEach(([field, key, fallback]) => {
    this.actionMap.set(`integration:usenet:perf:${field}`, () => {
      setPerformance({ [field]: !performance[field] });
    });
  });

  this.actionMap.set("integration:usenet:fallbackMaxAttempts", () => {
    openChoice({
      title: t("usenet_fallback_max_attempts", {}, "Fallback attempts"),
      subtitle: t("usenet_fallback_max_attempts_description", {}, "How many times the provider fallback may retry a release."),
      options: Array.from({ length: 50 }, (_, index) => index + 1).map((value) => ({
        id: value,
        label: String(value)
      })),
      selectedId: performance.fallbackMaxAttempts,
      returnFocusKey: "integration:usenet:fallbackMaxAttempts",
      onPick: (id) => {
        setPerformance({ fallbackMaxAttempts: Number(id) });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:maxMissingArticles", () => {
    openChoice({
      title: t("usenet_max_missing_articles", {}, "Max missing articles"),
      subtitle: t("usenet_max_missing_articles_description", {}, "Limit how many missing articles hole filling may try."),
      options: Array.from({ length: 50 }, (_, index) => index + 1).map((value) => ({
        id: value,
        label: String(value)
      })),
      selectedId: performance.maxMissingArticles,
      returnFocusKey: "integration:usenet:maxMissingArticles",
      onPick: (id) => {
        const value = Number(id);
        setPerformance({
          maxMissingArticles: value,
          maxConsecutiveMissing: Math.min(performance.maxConsecutiveMissing, value)
        });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:maxConsecutiveMissing", () => {
    const max = Math.min(10, performance.maxMissingArticles);
    openChoice({
      title: t("usenet_max_consecutive_missing", {}, "Max consecutive missing"),
      subtitle: t("usenet_max_consecutive_missing_description", {}, "Limit consecutive missing articles."),
      options: Array.from({ length: max }, (_, index) => index + 1).map((value) => ({
        id: value,
        label: String(value)
      })),
      selectedId: Math.min(performance.maxConsecutiveMissing, max),
      returnFocusKey: "integration:usenet:maxConsecutiveMissing",
      onPick: (id) => {
        setPerformance({ maxConsecutiveMissing: Number(id) });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:performanceProfile", () => {
    const profileLabels = {
      "low-memory": t("usenet_low_memory", {}, "Low memory"),
      balanced: t("usenet_balanced", {}, "Balanced"),
      throughput: t("usenet_throughput", {}, "Throughput")
    };
    openChoice({
      title: t("usenet_profile", {}, "Performance profile"),
      subtitle: t("usenet_profile_description", {}, "Memory target used by the local Usenet engine."),
      options: USENET_PERFORMANCE_PROFILES.map((id) => ({ id, label: profileLabels[id] || formatLabel(id) })),
      selectedId: performance.profile,
      returnFocusKey: "integration:usenet:performanceProfile",
      onPick: (id) => {
        setPerformance({ profile: id });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:readAhead", () => {
    openChoice({
      title: t("usenet_read_ahead", {}, "Read ahead"),
      subtitle: t("usenet_read_ahead_description", {}, "How much of the stream is downloaded ahead of playback."),
      options: [0, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 256, 512].map((value) => ({
        id: value,
        label: value ? String(value) : t("usenet_automatic", {}, "Automatic")
      })),
      selectedId: performance.readAhead,
      returnFocusKey: "integration:usenet:readAhead",
      onPick: (id) => {
        setPerformance({ readAhead: Number(id) });
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:maxConnections", () => {
    openChoice({
      title: t("usenet_connections", {}, "Max connections"),
      subtitle: t("usenet_connections_description", {}, "Maximum connections the local Usenet engine may open."),
      options: [0, 4, 8, 12, 16, 20, 24, 32, 40, 50, 60, 80, 100, 150, 200, 300, 500].map((value) => ({
        id: value,
        label: value ? String(value) : t("usenet_automatic", {}, "Automatic")
      })),
      selectedId: performance.maxConnections,
      returnFocusKey: "integration:usenet:maxConnections",
      onPick: (id) => {
        setPerformance({ maxConnections: Number(id) });
        return true;
      }
    });
  });

  const openUserAgentEditor = (field) => {
    const isSearch = field === "searchUserAgent";
    const title = isSearch
      ? t("usenet_search_user_agent", {}, "Search User-Agent")
      : t("usenet_download_user_agent", {}, "Download User-Agent");
    const current = performance[field] || NUVIO_USER_AGENT;
    const save = (value) => {
      const text = String(value || "").trim();
      if (text && text !== NUVIO_USER_AGENT && !/^[\x20-\x7e]{1,256}$/.test(text)) {
        if (this.textDialog) {
          this.textDialog.statusMessage = t("usenet_user_agent_invalid", {}, "Invalid User-Agent");
          this.textDialog.statusKind = "error";
        }
        return false;
      }
      setPerformance({ [field]: text === NUVIO_USER_AGENT ? "" : text });
      return true;
    };
    this.openTextDialog({
      title,
      value: current,
      placeholder: NUVIO_USER_AGENT,
      returnFocusKey: `integration:usenet:${field}`,
      clearLabel: t("usenet_user_agent_reset", {}, "Reset"),
      onClear: () => {
        setPerformance({ [field]: "" });
        return true;
      },
      onSubmit: save
    });
  };
  this.actionMap.set("integration:usenet:searchUserAgent", () => openUserAgentEditor("searchUserAgent"));
  this.actionMap.set("integration:usenet:downloadUserAgent", () => openUserAgentEditor("downloadUserAgent"));
  this.actionMap.set("integration:usenet:statsPeriod", () => {
    const selected = UsenetSourceStats.period;
    this.openOptionDialog({
      title: t("usenet_stats_period", {}, "Statistics period"),
      subtitle: t("usenet_stats_period_desc", {}, "The days the source statistics below count"),
      options: [
        { id: StatsPeriod.LAST_7_DAYS, label: t("usenet_stats_period_7", {}, "Last 7 days") },
        { id: StatsPeriod.LAST_30_DAYS, label: t("usenet_stats_period_30", {}, "Last 30 days") },
        { id: StatsPeriod.ALL_TIME, label: t("usenet_stats_period_all", {}, "All time") }
      ],
      selectedId: selected,
      returnFocusKey: "integration:usenet:statsPeriod",
      onSelect: (choice) => {
        UsenetSourceStats.setPeriod(choice.id);
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:statsContent", () => {
    const selected = UsenetSourceStats.content;
    this.openOptionDialog({
      title: t("usenet_stats_content", {}, "Statistics content"),
      subtitle: t("usenet_stats_content_desc", {}, "The searches and playback the source statistics below count"),
      options: [
        { id: StatsContent.ALL, label: t("usenet_stats_content_all", {}, "All") },
        { id: StatsContent.MOVIES, label: t("usenet_stats_content_movies", {}, "Movies") },
        { id: StatsContent.SHOWS, label: t("usenet_stats_content_shows", {}, "Shows") }
      ],
      selectedId: selected,
      returnFocusKey: "integration:usenet:statsContent",
      onSelect: (choice) => {
        UsenetSourceStats.setContent(choice.id);
        return true;
      }
    });
  });
  this.actionMap.set("integration:usenet:statsReset", () => {
    this.openOptionDialog({
      title: t("usenet_stats_reset", {}, "Reset statistics"),
      message: t("usenet_stats_reset_confirm", {}, "Clear all provider and indexer statistics? This cannot be undone."),
      options: [
        { id: "cancel", label: t("action_cancel", {}, "Cancel") },
        { id: "clear", label: t("usenet_stats_reset_action", {}, "Clear") }
      ],
      selectedId: "cancel",
      returnFocusKey: "integration:usenet:statsReset",
      onSelect: (choice) => {
        if (choice.id === "clear") UsenetSourceStats.reset();
        return true;
      }
    });
  });

  const providerCount = providers.filter((provider) => provider.enabled).length;
  const indexerCount = indexers.filter((indexer) => indexer.enabled).length;
  const statusLabel = usenetSourceIsReady(config)
    ? t("usenet_ready_status", [providerCount, indexerCount], `Ready · ${providerCount} provider(s), ${indexerCount} indexer(s)`)
    : usenetSourceIsConfigured(config)
      ? t("usenet_sources_needed", {}, "Add a provider and an indexer to search Usenet.")
      : t("usenet_sources_needed", {}, "Add a provider and an indexer to search Usenet.");
  const sectionSummary = (enabled, total) =>
    total === 0
      ? t("usenet_section_none", {}, "None added yet")
      : t("usenet_section_enabled_count", [`${total}`, enabled], `${total}, ${enabled} enabled`);

  const renderToggle = ({ focusKey, title, subtitle = "", checked, disabled = false }) =>
    this.renderToggleRow({ focusKey, title, subtitle, checked, disabled });
  const renderAction = ({ focusKey, title, subtitle = "", value = "", icon = "", external = false }) =>
    this.renderActionRow({ focusKey, title, subtitle, value, icon, external });
  const plusAction = ({ focusKey, title, subtitle }) => this.renderActionRow({ focusKey, title, subtitle, value: "+" });
  const collapsible = (section, title, subtitle, body) =>
    this.renderCollapsibleRow({
      focusKey: `integration:usenet:section:${section}`,
      title,
      subtitle,
      expanded: expanded.has(section),
      bodyHtml: body
    });

  const providerStatus = (provider) =>
    provider.enabled ? t("usenet_source_enabled", {}, "Enabled") : t("usenet_source_disabled", {}, "Disabled");
  const providerBody = `
    <div class="settings-stack">
      ${providers
        .map((provider, index) =>
          renderAction({
            focusKey: `integration:usenet:provider:${provider.id}`,
            title: provider.name || provider.host,
            subtitle: [
              `${index + 1}. ${provider.host}:${provider.port}`,
              provider.connections,
              priorityLabel(t, provider.priority),
              this.usenetProviderStatuses?.[provider.id] || ""
            ]
              .filter(Boolean)
              .join(" • "),
            value: providerStatus(provider)
          })
        )
        .join("")}
      ${plusAction({
        focusKey: "integration:usenet:provider:add",
        title: t("usenet_add_provider", {}, "Add provider"),
        subtitle: t("usenet_provider_priority_hint", {}, "Lower numbers are used first.")
      })}
    </div>
  `;
  const indexerBody = `
    <div class="settings-stack">
      ${indexers
        .map((indexer, index) =>
          renderAction({
            focusKey: `integration:usenet:indexer:${indexer.id}`,
            title: indexer.name || indexer.apiUrl,
            subtitle: [
              `${index + 1}. ${indexer.apiUrl}`,
              priorityLabel(t, indexer.priority),
              this.usenetIndexerStatuses?.[indexer.id] || ""
            ]
              .filter(Boolean)
              .join(" • "),
            value: providerStatus(indexer)
          })
        )
        .join("")}
      ${plusAction({
        focusKey: "integration:usenet:indexer:add",
        title: t("usenet_add_indexer", {}, "Add indexer"),
        subtitle: t("usenet_indexer_hint", {}, "Search endpoint for movies and series.")
      })}
      ${renderToggle({
        focusKey: "integration:usenet:indexerFallback",
        title: t("usenet_indexer_fallback", {}, "Indexer priority fallback"),
        subtitle: t("usenet_indexer_fallback_description", {}, "Use lower priority indexers only when higher ones found nothing."),
        checked: Boolean(config.indexerFallback)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:hideDuplicates",
        title: t("usenet_hide_duplicates", {}, "Hide duplicates"),
        subtitle: t("usenet_hide_duplicates_description", {}, "Show a release found by several indexers once."),
        checked: Boolean(config.hideDuplicates)
      })}
    </div>
  `;
  const searchBody = `
    <div class="settings-stack">
      ${renderAction({
        focusKey: "integration:usenet:customAddonName",
        title: t("usenet_custom_addon_name", {}, "Custom source name"),
        subtitle: t("usenet_custom_addon_name_hint", {}, "Shows all Usenet results in one source with this name."),
        value: config.customAddonName || ""
      })}
      ${renderAction({
        focusKey: "integration:usenet:addonNameFormat",
        title: t("usenet_addon_name_format", {}, "Source name format"),
        subtitle: config.addonNameFormat
      })}
      ${renderAction({
        focusKey: "integration:usenet:filters",
        title: t("usenet_filters", {}, "Filters"),
        subtitle: t("usenet_filters_hint", {}, "Filter releases by resolution, size, age and quality.")
      })}
      ${renderAction({
        focusKey: "integration:usenet:sortPriority",
        title: t("usenet_sort_priority", {}, "Sort priority"),
        subtitle: t("usenet_sort_priority_hint", {}, "Choose how releases are ranked.")
      })}
      ${renderAction({
        focusKey: "integration:usenet:rankingPhone",
        title: t("usenet_ranking_phone", {}, "Edit sorting from phone"),
        subtitle: t("usenet_ranking_phone_desc", {}, "")
      })}
      ${renderAction({
        focusKey: "integration:usenet:maxResults",
        title: t("usenet_result_limit", {}, "Results shown"),
        subtitle: t("usenet_result_limit_description", {}, "How many releases the built-in Usenet source lists."),
        value: config.maxResults === 0 ? t("usenet_no_limit", {}, "No limit") : String(config.maxResults)
      })}
      ${renderAction({
        focusKey: "integration:usenet:indexerResults",
        title: t("usenet_indexer_results", {}, "Indexer fetch limit"),
        subtitle: t("usenet_indexer_results_description", {}, "How many items each indexer may return; zero fetches every page."),
        value:
          config.indexerResultsLimit === 0
            ? t(
                "usenet_indexer_results_auto",
                [config.maxResults === 0 ? USENET_MAX_LISTED_RESULTS : Math.max(200, Number(config.maxResults) || 0)],
                "Auto"
              )
            : String(config.indexerResultsLimit)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:progressiveResults",
        title: t("usenet_progressive_results", {}, "Progressive results"),
        subtitle: t("usenet_progressive_results_description", {}, "Show each indexer's answer as it arrives."),
        checked: Boolean(config.progressiveResults)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:availableFirst",
        title: t("usenet_available_first", {}, "Available first"),
        subtitle: t("usenet_available_first_description", {}, "List releases that played recently before others."),
        checked: Boolean(config.availableFirst)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:useStreamFormatter",
        title: t("usenet_stream_formatter", {}, "Use stream formatter"),
        subtitle: t("usenet_stream_formatter_description", {}, "Use the Debrid stream name and description templates."),
        checked: Boolean(config.useStreamFormatter)
      })}
      ${
        config.useStreamFormatter
          ? ""
          : renderToggle({
              focusKey: "integration:usenet:showReleaseNames",
              title: t("usenet_show_release_names", {}, "Show release names"),
              subtitle: t("usenet_show_release_names_description", {}, "Show each release name above its details."),
              checked: config.showReleaseNames !== false
            })
      }
    </div>
  `;
  const profileLabels = {
    "low-memory": t("usenet_low_memory", {}, "Low memory"),
    balanced: t("usenet_balanced", {}, "Balanced"),
    throughput: t("usenet_throughput", {}, "Throughput")
  };
  const playbackBody = `
    <div class="settings-stack">
      ${renderToggle({
        focusKey: "integration:usenet:selfHosted",
        title: t("usenet_self_hosted", {}, "Self-hosted indexers"),
        subtitle: t("usenet_self_hosted_description", {}, "Allow indexers on private network addresses."),
        checked: Boolean(performance.allowPrivateNetwork)
      })}
      ${renderAction({
        focusKey: "integration:usenet:searchUserAgent",
        title: t("usenet_search_user_agent", {}, "Search User-Agent"),
        subtitle: t("usenet_search_user_agent_description", {}, "User-Agent sent by built-in indexer searches."),
        value: performance.searchUserAgent
          ? performance.searchAgent
          : t("usenet_user_agent_default", [performance.searchAgent], performance.searchAgent)
      })}
      ${renderAction({
        focusKey: "integration:usenet:downloadUserAgent",
        title: t("usenet_download_user_agent", {}, "Download User-Agent"),
        subtitle: t("usenet_download_user_agent_description", {}, "User-Agent sent when downloading NZBs."),
        value: performance.downloadUserAgent
          ? performance.downloadAgent
          : t("usenet_user_agent_default", [performance.downloadAgent], performance.downloadAgent)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:fallbackEnabled",
        title: t("usenet_fallback", {}, "Fallback providers"),
        subtitle: t("usenet_fallback_description", {}, "Retry failed releases with lower priority providers."),
        checked: Boolean(performance.fallbackEnabled)
      })}
      ${renderAction({
        focusKey: "integration:usenet:fallbackMaxAttempts",
        title: t("usenet_fallback_max_attempts", {}, "Fallback attempts"),
        subtitle: t("usenet_fallback_max_attempts_description", {}, "How many times the provider fallback may retry a release."),
        value: String(performance.fallbackMaxAttempts)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:holeFilling",
        title: t("usenet_hole_filling", {}, "Hole filling"),
        subtitle: t("usenet_hole_filling_description", {}, "Fill missing articles from other providers."),
        checked: Boolean(performance.holeFilling)
      })}
      ${
        performance.holeFilling
          ? `${renderAction({
              focusKey: "integration:usenet:maxMissingArticles",
              title: t("usenet_max_missing_articles", {}, "Max missing articles"),
              subtitle: t("usenet_max_missing_articles_description", {}, "Limit how many missing articles hole filling may try."),
              value: String(performance.maxMissingArticles)
            })}
            ${renderAction({
              focusKey: "integration:usenet:maxConsecutiveMissing",
              title: t("usenet_max_consecutive_missing", {}, "Max consecutive missing"),
              subtitle: t("usenet_max_consecutive_missing_description", {}, "Limit consecutive missing articles."),
              value: String(performance.maxConsecutiveMissing)
            })}`
          : ""
      }
      ${renderToggle({
        focusKey: "integration:usenet:perf:prefetchResults",
        title: t("usenet_prefetch_results", {}, "Prefetch results"),
        subtitle: t("usenet_prefetch_results_description", {}, "Open the highlighted release before it is selected."),
        checked: Boolean(performance.prefetchResults)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:perf:cacheNzb",
        title: t("usenet_cache_nzb", {}, "Cache NZB files"),
        subtitle: t("usenet_cache_nzb_description", {}, "Keep downloaded NZB files in the local cache."),
        checked: Boolean(performance.cacheNzb)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:perf:fastMkvStartup",
        title: t("usenet_fast_mkv", {}, "Fast MKV startup"),
        subtitle: t("usenet_fast_mkv_description", {}, "Start playback before the whole NZB header is parsed."),
        checked: Boolean(performance.fastMkvStartup)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:perf:fastNzbFetch",
        title: t("usenet_fast_nzb", {}, "Fast NZB fetch"),
        subtitle: t("usenet_fast_nzb_description", {}, "Use the faster NZB download path."),
        checked: Boolean(performance.fastNzbFetch)
      })}
      ${renderToggle({
        focusKey: "integration:usenet:perf:prewarmOnLaunch",
        title: t("usenet_prewarm", {}, "Prewarm on launch"),
        subtitle: t("usenet_prewarm_description", {}, "Start the local Usenet engine at launch."),
        checked: Boolean(performance.prewarmOnLaunch)
      })}
      ${renderAction({
        focusKey: "integration:usenet:performanceProfile",
        title: t("usenet_profile", {}, "Performance profile"),
        subtitle: t("usenet_profile_description", {}, "Memory target used by the local Usenet engine."),
        value: profileLabels[performance.profile] || formatLabel(performance.profile)
      })}
      ${renderAction({
        focusKey: "integration:usenet:readAhead",
        title: t("usenet_read_ahead", {}, "Read ahead"),
        subtitle: t("usenet_read_ahead_description", {}, "How much of the stream is downloaded ahead of playback."),
        value: performance.readAhead ? String(performance.readAhead) : t("usenet_automatic", {}, "Automatic")
      })}
      ${renderAction({
        focusKey: "integration:usenet:maxConnections",
        title: t("usenet_connections", {}, "Max connections"),
        subtitle: t("usenet_connections_description", {}, "Maximum connections the local Usenet engine may open."),
        value: performance.maxConnections ? String(performance.maxConnections) : t("usenet_automatic", {}, "Automatic")
      })}
    </div>
  `;
  if (expanded.has("diagnostics")) {
    UsenetSourceStats.flush?.();
    if (!this.usenetStatsUnsubscribe) {
      const scheduleRefresh = () => {
        if (!this.isMounted || this.activeSection !== "integration" || !this.usenetExpanded?.has("diagnostics")) return;
        if (this.__usenetStatsRefreshTimer) return;
        this.__usenetStatsRefreshTimer = setTimeout(() => {
          this.__usenetStatsRefreshTimer = null;
          if (this.isMounted && this.activeSection === "integration" && this.usenetExpanded?.has("diagnostics")) {
            void this.render({ refreshModel: false });
          }
        }, 250);
      };
      this.usenetStatsUnsubscribe = UsenetSourceStats.subscribe(scheduleRefresh);
    }
  }
  const diagnosticsBody = buildUsenetDiagnosticsBody({
    t,
    escapeHtml,
    config,
    renderAction
  });

  return `
      ${this.renderSectionHeader({ labelKey: "settings.integration.usenet.label", subtitleKey: "settings.integration.usenet.subtitle" })}
      <div class="settings-group-card settings-group-card-fill">
        <div class="settings-stack">
          <div class="settings-group-heading">
            <div class="settings-group-title">${escapeHtml(config.customAddonName || t("usenet_sources_title", {}, "Usenet sources"))}</div>
          </div>
          ${renderToggle({
            focusKey: "integration:usenet:enabled",
            title: t("usenet_builtin_enabled", {}, "Enable built-in Usenet"),
            subtitle: t("usenet_builtin_description", {}, "Search your Usenet indexers and stream NZBs directly using your own providers."),
            checked: Boolean(config.enabled)
          })}
          ${
            config.enabled && !usenetSourceIsReady(config)
              ? `<p class="settings-group-subtitle">${escapeHtml(t("usenet_sources_needed", {}, "Add an enabled provider and indexer to search Usenet."))}</p>`
              : ""
          }
          ${renderAction({
            focusKey: "integration:usenet:phone",
            title: t("usenet_phone_setup", {}, "Set up from phone"),
            subtitle: t("usenet_phone_setup_description", {}, "")
          })}
          ${collapsible(
            "providers",
            t("usenet_section_providers", {}, "Providers"),
            sectionSummary(providerCount, providers.length),
            providerBody
          )}
          ${collapsible(
            "indexers",
            t("usenet_section_indexers", {}, "Indexers"),
            sectionSummary(indexerCount, indexers.length),
            indexerBody
          )}
          ${collapsible(
            "search",
            t("usenet_section_search", {}, "Search"),
            t("usenet_section_search_desc", {}, "Custom source name, filters and ranking."),
            searchBody
          )}
          ${collapsible(
            "playback",
            t("usenet_section_playback", {}, "Playback"),
            t("usenet_section_playback_desc", {}, "User-Agents, cache, fallback and connection tuning."),
            playbackBody
          )}
          ${collapsible(
            "diagnostics",
            t("usenet_section_diagnostics", {}, "Diagnostics"),
            t("usenet_section_diagnostics_desc", {}, "Startup timings and source statistics."),
            diagnosticsBody
          )}
        </div>
      </div>
    `;
}

function openUsenetTuneDialog(screen, provider, returnFocusKey) {
  const { t, escapeHtml } = internals;
  if (screen.usenetTune?.cleanup) screen.usenetTune.cleanup();
  const state = {
    provider,
    running: false,
    stopped: false,
    progress: null,
    outcome: null,
    timer: null,
    polling: false,
    dialog: null
  };
  screen.usenetTune = state;
  const stopPolling = () => {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
  };
  state.cleanup = () => {
    stopPolling();
    if (state.running) void UsenetProviderTuner.stop().catch(() => {});
  };
  const refreshDialog = (forceFocus = false) => {
    if (!state.dialog || screen.optionDialog !== state.dialog) {
      stopPolling();
      return;
    }
    const view = buildUsenetTuneView({ t, escapeHtml, state });
    const nextIds = view.buttons.map((button) => button.id).join(",");
    const previousIds = state.dialog.options.map((option) => option.id).join(",");
    state.dialog.messageHtml = view.messageHtml;
    state.dialog.options = view.buttons.map((button) => ({ id: button.id, label: button.label }));
    state.dialog.selectedId = view.primaryId;
    if (nextIds !== previousIds || forceFocus) {
      const index = view.buttons.findIndex((button) => button.id === view.primaryId);
      screen.dialogFocusIndex = index >= 0 ? index : 0;
    }
    if (screen.isMounted) void screen.render({ refreshModel: false });
  };
  const poll = () => {
    stopPolling();
    state.timer = setInterval(async () => {
      if (screen.optionDialog !== state.dialog || screen.usenetTune !== state) {
        stopPolling();
        return;
      }
      if (state.polling) return;
      state.polling = true;
      try {
        const status = await UsenetProviderTuner.status();
        if (!status || screen.optionDialog !== state.dialog || screen.usenetTune !== state) return;
        const changed =
          status.running !== state.running ||
          status.stopped !== state.stopped ||
          JSON.stringify(status.progress) !== JSON.stringify(state.progress) ||
          JSON.stringify(status.outcome) !== JSON.stringify(state.outcome);
        state.running = status.running;
        state.stopped = status.stopped;
        state.progress = status.progress;
        state.outcome = status.outcome;
        if (changed) refreshDialog(false);
        if (!state.running && (state.outcome || state.stopped)) stopPolling();
      } finally {
        state.polling = false;
      }
    }, 500);
  };
  const startTune = async () => {
    state.running = true;
    state.stopped = false;
    state.progress = null;
    state.outcome = null;
    refreshDialog(true);
    const settings = UsenetSettingsStore.get() || {};
    const pipeline = settings.profile === "low-memory" ? 2 : 4;
    try {
      const result = await UsenetProviderTuner.start(provider, {
        allowPrivateNetwork: Boolean(settings.allowPrivateNetwork),
        pipeline
      });
      if (!result?.ok) {
        state.running = false;
        state.outcome = { ok: false, reason: "connect", connect: "unreachable" };
      }
    } catch (_) {
      state.running = false;
      state.outcome = { ok: false, reason: "connect", connect: "unreachable" };
    }
    if (screen.usenetTune !== state) return;
    refreshDialog(true);
    poll();
  };
  const stopTune = async () => {
    stopPolling();
    try {
      await UsenetProviderTuner.stop();
    } catch (_) {}
    if (screen.usenetTune !== state) return;
    state.running = false;
    state.stopped = true;
    state.progress = null;
    state.outcome = null;
    refreshDialog(true);
  };
  const applyTune = () => {
    const result = state.outcome?.ok === true ? state.outcome.result : null;
    if (!result) return false;
    try {
      UsenetSourcesStore.replaceProvider({
        ...provider,
        port: result.port,
        tls: result.tls,
        connections: result.connections
      });
    } catch (_) {
      return false;
    }
    stopPolling();
    screen.usenetTune = null;
    return true;
  };
  const view = buildUsenetTuneView({ t, escapeHtml, state });
  screen.openOptionDialog({
    title: t("usenet_provider_tune_title", [provider.name || provider.host || "Usenet provider"], "Tune provider"),
    messageHtml: view.messageHtml,
    options: view.buttons.map((button) => ({ id: button.id, label: button.label })),
    selectedId: view.primaryId,
    returnFocusKey,
    dialogClassName: "settings-usenet-tune-dialog",
    onSelect: async (option) => {
      const id = String(option.id);
      if (id === "start" || id === "again") {
        await startTune();
        return false;
      }
      if (id === "stop") {
        await stopTune();
        return false;
      }
      if (id === "apply") return applyTune();
      stopPolling();
      if (state.running) void UsenetProviderTuner.stop().catch(() => {});
      if (screen.usenetTune === state) screen.usenetTune = null;
      return true;
    },
    onClose: () => {
      stopPolling();
      if (state.running) void UsenetProviderTuner.stop().catch(() => {});
      if (screen.usenetTune === state) screen.usenetTune = null;
      state.dialog = null;
    }
  });
  state.dialog = screen.optionDialog;
  const primaryIndex = view.buttons.findIndex((button) => button.id === view.primaryId);
  screen.dialogFocusIndex = primaryIndex >= 0 ? primaryIndex : 0;
}

export function bindUsenetProviderWizard() {
  if (this.__usenetProviderWizardBound) {
    this.openUsenetProviderStep = this.__openUsenetProviderStep;
    return;
  }
  const { t } = internals;
  const stepDefs = (draft) => [
    {
      key: "name",
      type: "text",
      title: t("usenet_source_name", {}, "Name"),
      value: draft.name || "",
      apply: (value) => {
        draft.name = String(value || "").trim();
        if (!draft.name) throw new Error(t("usenet_source_name_required", {}, "Enter a name"));
      }
    },
    {
      key: "host",
      type: "text",
      title: t("usenet_provider_host", {}, "Server host"),
      value: draft.host || "",
      apply: (value) => {
        draft.host = String(value || "").trim();
        if (!draft.host) throw new Error(t("usenet_provider_host_required", {}, "Enter the server host"));
      }
    },
    {
      key: "port",
      type: "option",
      title: t("usenet_provider_port", {}, "Port"),
      options: [563, 119, 443, 80, 8119].map((value) => ({ id: String(value), label: String(value) })),
      value: draft.port,
      apply: (value) => {
        draft.port = Number(value) || 563;
      }
    },
    {
      key: "tls",
      type: "option",
      title: t("usenet_provider_tls", {}, "Use TLS"),
      options: [
        { id: "true", label: t("usenet_provider_tls_on", {}, "TLS (nntps)") },
        { id: "false", label: t("usenet_provider_tls_off", {}, "Plain (nntp)") }
      ],
      value: String(draft.tls !== false),
      apply: (value) => {
        draft.tls = value === "true";
      }
    },
    {
      key: "username",
      type: "text",
      title: t("usenet_provider_username", {}, "Username"),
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
      title: t("usenet_provider_password", {}, "Password"),
      value: draft.password || "",
      allowEmpty: true,
      apply: (value) => {
        draft.password = String(value || "");
      }
    },
    {
      key: "connections",
      type: "option",
      title: t("usenet_provider_connections", {}, "Connections"),
      options: [5, 10, 20, 40, 50].map((value) => ({ id: String(value), label: String(value) })),
      value: draft.connections,
      apply: (value) => {
        draft.connections = Number(value) || 20;
      }
    },
    {
      key: "priority",
      type: "option",
      title: t("usenet_priority", {}, "Priority"),
      options: USENET_PRIORITIES.map((value) => ({ id: String(value), label: priorityLabel(t, value) })),
      value: draft.priority,
      apply: (value) => {
        draft.priority = Number(value) || 1;
      }
    }
  ];
  const finish = (draft) => {
    try {
      UsenetSourcesStore.replaceProvider(draft);
      return true;
    } catch (error) {
      if (this.textDialog) {
        this.textDialog.statusMessage = t("usenet_provider_invalid", {}, "Check the provider settings.");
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
            ...(steps[index + 1].type === "option" ? { options: steps[index + 1].options } : {})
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
    const index = Math.max(
      0,
      steps.findIndex((step) => step.key === stepKey)
    );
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
  const { t } = internals;
  const stepDefs = (draft) => [
    {
      key: "name",
      type: "text",
      title: t("usenet_source_name", {}, "Name"),
      value: draft.name || "",
      apply: (value) => {
        draft.name = String(value || "").trim();
        if (!draft.name) throw new Error(t("usenet_source_name_required", {}, "Enter a name"));
      }
    },
    {
      key: "apiUrl",
      type: "text",
      title: t("usenet_indexer_url", {}, "URL"),
      value: draft.apiUrl || "",
      apply: (value) => {
        draft.apiUrl = String(value || "").trim();
        if (!draft.apiUrl) throw new Error(t("usenet_indexer_url_required", {}, "Enter the indexer URL"));
      }
    },
    {
      key: "apiKey",
      type: "text",
      title: t("usenet_indexer_key", {}, "API key"),
      value: draft.apiKey || "",
      secret: true,
      apply: (value) => {
        draft.apiKey = String(value || "").trim();
      }
    },
    {
      key: "apiPath",
      type: "text",
      title: t("usenet_indexer_api_path", {}, "API path"),
      value: draft.apiPath || DEFAULT_API_PATH,
      allowEmpty: true,
      apply: (value) => {
        draft.apiPath = String(value || "").trim();
      }
    },
    {
      key: "priority",
      type: "option",
      title: t("usenet_priority", {}, "Priority"),
      options: USENET_PRIORITIES.map((value) => ({ id: String(value), label: priorityLabel(t, value) })),
      value: draft.priority,
      apply: (value) => {
        draft.priority = Number(value) || 1;
      }
    },
    {
      key: "movieCategories",
      type: "text",
      title: t("usenet_indexer_movie_categories", {}, "Movie categories"),
      value: draft.movieCategories || "",
      allowEmpty: true,
      apply: (value) => {
        draft.movieCategories = String(value || "").trim();
      }
    },
    {
      key: "tvCategories",
      type: "text",
      title: t("usenet_indexer_tv_categories", {}, "TV categories"),
      value: draft.tvCategories || "",
      allowEmpty: true,
      apply: (value) => {
        draft.tvCategories = String(value || "").trim();
      }
    },
    {
      key: "timeoutSeconds",
      type: "option",
      title: t("usenet_indexer_timeout", {}, "Request timeout"),
      options: [
        { id: "25", label: "25 s" },
        ...USENET_INDEXER_TIMEOUT_CHOICES.map((value) => ({ id: String(value), label: `${value} s` }))
      ],
      value: draft.timeoutSeconds || 25,
      apply: (value) => {
        draft.timeoutSeconds = Number(value) || 25;
      }
    },
    {
      key: "fetchResultsLimit",
      type: "option",
      title: t("usenet_fetch_limit", {}, "Fetch limit"),
      options: [
        { id: "", label: t("usenet_fetch_default", {}, "Use global setting") },
        ...USENET_INDEXER_RESULT_CHOICES.map((value) => ({ id: String(value), label: String(value) }))
      ],
      value: draft.fetchResultsLimit == null ? "" : String(draft.fetchResultsLimit),
      apply: (value) => {
        draft.fetchResultsLimit = value === "" ? null : Number(value);
      }
    },
    {
      key: "searchMode",
      type: "option",
      title: t("usenet_search_mode", {}, "Search mode"),
      options: USENET_SEARCH_MODES.map((value) => ({
        id: value,
        label:
          value === "AUTO"
            ? t("usenet_search_auto", {}, "Automatic")
            : value === "FORCED_QUERY"
              ? t("usenet_search_forced_query", {}, "Forced Query")
              : value === "BOTH"
                ? t("usenet_search_both", {}, "Both")
                : formatLabel(value)
      })),
      value: draft.searchMode || "AUTO",
      apply: (value) => {
        draft.searchMode = value;
      }
    },
    {
      key: "searchUserAgent",
      type: "text",
      title: t("usenet_search_user_agent", {}, "Search User-Agent"),
      value: draft.searchUserAgent || "",
      allowEmpty: true,
      apply: (value) => {
        draft.searchUserAgent = String(value || "").trim();
      }
    },
    {
      key: "downloadUserAgent",
      type: "text",
      title: t("usenet_download_user_agent", {}, "Download User-Agent"),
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
      return true;
    } catch (error) {
      if (this.textDialog) {
        this.textDialog.statusMessage = t("usenet_indexer_invalid", {}, "Check the indexer settings.");
        this.textDialog.statusKind = "error";
      }
      return false;
    }
  };
  const start = (stepKey, draftInput) => {
    const draft = { ...draftInput };
    const steps = stepDefs(draft);
    const index = Math.max(
      0,
      steps.findIndex((step) => step.key === stepKey)
    );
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
