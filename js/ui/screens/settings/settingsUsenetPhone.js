import {
  UsenetSourcesStore,
  normalizeCategories,
  normalizeFilterRules,
  normalizeUsenetAddonNameFormat,
  normalizeUsenetIndexer,
  normalizeUsenetProvider,
  usenetIndexerEndpoint,
  validateUsenetIndexer,
  validateUsenetProvider
} from "../../../data/local/usenetSourcesStore.js";
import { DEFAULT_NEWZNAB_CLIENT } from "../../../core/usenet/newznabClient.js";
import {
  UsenetProviderTester,
  usenetProviderTestMessageKey
} from "../../../core/usenet/usenetProviderTester.js";
import { UsenetSettingsStore } from "../../../data/local/usenetSettingsStore.js";
import {
  USENET_CRITERION_CHOICES as CRITERION_CHOICES,
  effectivePriorityCriteria,
  usenetArrange,
  usenetWithoutDuplicates
} from "../../../core/usenet/usenetRelease.js";
import {
  originalStreamRankingProfile,
  streamRankingLanguages,
  streamRankingProfileForSettings,
  streamRankingProfilePreset,
  STREAM_RANKING_GIB,
  STREAM_RANKING_LANGUAGES
} from "../../../core/streams/streamRanking.js";
import { I18n } from "../../../i18n/index.js";
import { openPhoneConfig } from "./phoneConfigSession.js";
import { buildUsenetSourcesPage } from "./phonePages/usenetSourcesPage.js";

const t = (key, params = {}, fallback = key) => I18n.t(key, params, { fallback });
const FILTER_CRITERIA = [
  "RESOLUTION",
  "QUALITY",
  "ENCODE",
  "VISUAL",
  "AUDIO",
  "CHANNEL",
  "AUDIO_LANGUAGE",
  "SUBTITLE_LANGUAGE",
  "INDEXER"
];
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
  ["multi", "Multiple audio languages"],
  ["dual", "Dual audio"],
  ["dubbed", "Dubbed"],
  ["original", "Original"]
];

const errorResponse = (message, status = 400) => ({ status, json: { error: message } });
const currentConfig = () => UsenetSourcesStore.get();

function withoutQuery(url = "") {
  return String(url || "").split("?")[0];
}

function rulesFor(config, criterion) {
  if (criterion === "AUDIO_LANGUAGE") {
    return normalizeFilterRules(
      config.audioLanguageFilters || {
        preferred: config.preferredAudioLanguage ? [config.preferredAudioLanguage] : []
      }
    );
  }
  if (criterion === "SUBTITLE_LANGUAGE") {
    return normalizeFilterRules(
      config.subtitleLanguageFilters || {
        preferred: config.preferredSubtitleLanguage ? [config.preferredSubtitleLanguage] : []
      }
    );
  }
  return normalizeFilterRules(config.categoryFilters?.[criterion] || {});
}

function applyFilters(config, filters) {
  if (!filters) return config;
  let next = { ...config, categoryFilters: { ...(config.categoryFilters || {}) } };
  const categories =
    filters.categories && typeof filters.categories === "object" ? filters.categories : {};
  for (const [criterion, rawRules] of Object.entries(categories)) {
    if (!FILTER_CRITERIA.includes(criterion)) throw new Error("Invalid filter category");
    const rules = normalizeFilterRules(rawRules);
    for (const list of [rules.required, rules.excluded, rules.included, rules.preferred]) {
      if (list.length > 256) throw new Error("Invalid filter values");
    }
    if (criterion === "AUDIO_LANGUAGE") {
      next = { ...next, audioLanguageFilters: rules, preferredAudioLanguage: null };
    } else if (criterion === "SUBTITLE_LANGUAGE") {
      next = { ...next, subtitleLanguageFilters: rules, preferredSubtitleLanguage: null };
    } else {
      next = { ...next, categoryFilters: { ...next.categoryFilters, [criterion]: rules } };
    }
  }
  if (Array.isArray(filters.priority)) {
    const priority = filters.priority.map((item) => String(item)).filter(Boolean);
    if (new Set(priority).size !== priority.length)
      throw new Error("Each sort criterion can appear once");
    next = { ...next, sortPriority: priority };
  }
  if (typeof filters.smallestFirst === "boolean")
    next = { ...next, smallestFirst: filters.smallestFirst };
  if (typeof filters.oldestFirst === "boolean")
    next = { ...next, oldestFirst: filters.oldestFirst };
  return next;
}

function filterChoices(criterion, config) {
  if (criterion === "AUDIO_LANGUAGE" || criterion === "SUBTITLE_LANGUAGE") {
    return LANGUAGE_CHOICES.map(([id, label]) => ({ id, label }));
  }
  if (criterion === "INDEXER") {
    return (config.indexers || []).map((indexer) => ({ id: indexer.id, label: indexer.name }));
  }
  return (CRITERION_CHOICES[criterion] || []).map((value) => ({ id: value, label: value }));
}

function phoneFilterSettings(config) {
  const categories = {};
  FILTER_CRITERIA.forEach((criterion) => {
    categories[criterion] = rulesFor(config, criterion);
  });
  return {
    categories,
    priority:
      Array.isArray(config.sortPriority) && config.sortPriority.length
        ? config.sortPriority.slice()
        : effectivePriorityCriteria(config),
    smallestFirst: Boolean(config.smallestFirst),
    oldestFirst: Boolean(config.oldestFirst)
  };
}

function phoneLanguageName(code) {
  try {
    return new Intl.DisplayNames([I18n.getLocale?.() || "en"], { type: "language" }).of(code);
  } catch (_) {
    return code;
  }
}

function phoneRankingPayload(config) {
  const settings = config.ranking || { preset: "ORIGINAL", custom: null, preferredLanguage: "" };
  const presets = [
    ["ORIGINAL", "usenet_ranking_original", "usenet_ranking_original_desc"],
    ["BALANCED", "usenet_ranking_balanced", "usenet_ranking_balanced_desc"],
    ["BEST_QUALITY", "usenet_ranking_best", "usenet_ranking_best_desc"],
    ["SMALLER_FILES", "usenet_ranking_smaller", "usenet_ranking_smaller_desc"],
    ["HD_SDR", "usenet_ranking_hd_sdr", "usenet_ranking_hd_sdr_desc"]
  ].map(([id, nameKey, descKey]) => ({
    id,
    name: t(nameKey, {}, id),
    description: t(descKey, {}, ""),
    profile:
      id === "ORIGINAL" ? originalStreamRankingProfile(config.sort) : streamRankingProfilePreset(id)
  }));
  const languages = [
    { code: "", name: t("usenet_ranking_any_language", {}, "No language preference") },
    ...STREAM_RANKING_LANGUAGES.map((code) => ({
      code,
      name:
        code === "multi"
          ? t("usenet_ranking_multi_audio", {}, "Multiple audio languages")
          : code === "dual"
            ? t("usenet_ranking_dual_audio", {}, "Dual audio")
            : phoneLanguageName(code)
    }))
  ];
  const profile =
    streamRankingProfileForSettings(settings) || originalStreamRankingProfile(config.sort);
  return {
    settings: {
      preset: settings.preset || "ORIGINAL",
      custom: settings.custom || null,
      preferredLanguage: settings.preferredLanguage || ""
    },
    profile,
    presets,
    languages,
    filters: phoneFilterSettings(config),
    criteria: FILTER_CRITERIA.map((key) => ({
      key,
      name: t(
        key === "AUDIO_LANGUAGE"
          ? "usenet_audio_language_title"
          : key === "SUBTITLE_LANGUAGE"
            ? "usenet_subtitle_language_title"
            : `usenet_filter_${key.toLowerCase()}`,
        {},
        key
      ),
      choices: filterChoices(key, config)
    }))
  };
}

function validateRankingSettings(settings) {
  if (!settings || typeof settings !== "object") throw new Error("Invalid ranking settings");
  const preset = String(settings.preset || "ORIGINAL").toUpperCase();
  if (
    !["ORIGINAL", "BALANCED", "BEST_QUALITY", "SMALLER_FILES", "HD_SDR", "CUSTOM"].includes(preset)
  ) {
    throw new Error("Invalid ranking preset");
  }
  if (
    settings.preferredLanguage &&
    !STREAM_RANKING_LANGUAGES.includes(String(settings.preferredLanguage).toLowerCase())
  ) {
    throw new Error("Invalid ranking language");
  }
  if (preset === "CUSTOM") {
    const custom = settings.custom;
    if (!custom || typeof custom !== "object")
      throw new Error(t("usenet_ranking_invalid", {}, "The sorting profile is invalid."));
    if (!Array.isArray(custom.sort) || !custom.sort.length) {
      throw new Error(t("usenet_ranking_invalid", {}, "The sorting profile is invalid."));
    }
  }
  return {
    preset,
    custom: settings.custom && typeof settings.custom === "object" ? settings.custom : null,
    preferredLanguage: settings.preferredLanguage
      ? String(settings.preferredLanguage).toLowerCase()
      : ""
  };
}

function mergeProvider(input = {}, existing) {
  const source = existing
    ? normalizeUsenetProvider({
        ...existing,
        ...input,
        id: existing.id,
        password: input.password || existing.password
      })
    : normalizeUsenetProvider(input);
  if (input.password) source.password = String(input.password);
  if (!input.password && existing?.password) {
    const sameServer =
      source.host === existing.host &&
      source.port === existing.port &&
      source.tls === existing.tls &&
      source.username === existing.username;
    if (!sameServer) return null;
    source.password = existing.password;
  }
  const editable = normalizeUsenetProvider({
    ...source,
    enabled: existing ? existing.enabled : true,
    name: String(input.name || "").trim(),
    host: String(input.host || "").trim(),
    username: String(input.username || ""),
    password: source.password
  });
  // Validation ensures the required fields and port/connection ranges.
  return validateUsenetProvider(editable);
}

function mergeIndexer(input = {}, existing) {
  const rawUrl = String(input.apiUrl || "").trim();
  const url = existing && rawUrl === withoutQuery(existing.apiUrl) ? existing.apiUrl : rawUrl;
  const editable = normalizeUsenetIndexer({
    ...(existing || {}),
    ...input,
    id: existing?.id,
    name: String(input.name || "").trim(),
    apiUrl: url,
    apiPath: String(input.apiPath ?? "").trim(),
    apiKey: String(input.apiKey || "").trim(),
    enabled: existing ? existing.enabled : true,
    searchMode: input.searchMode || existing?.searchMode || "AUTO",
    rejectConflictingIds: input.rejectConflictingIds ?? existing?.rejectConflictingIds ?? true,
    strictTitleMatching: input.strictTitleMatching ?? existing?.strictTitleMatching ?? false,
    fetchResultsLimit:
      input.fetchResultsLimit === undefined || input.fetchResultsLimit === null
        ? (existing?.fetchResultsLimit ?? null)
        : Number(input.fetchResultsLimit) === -1
          ? null
          : Number(input.fetchResultsLimit),
    timeoutSeconds:
      input.timeoutSeconds === undefined || input.timeoutSeconds === null
        ? (existing?.timeoutSeconds ?? null)
        : Number(input.timeoutSeconds) === -1
          ? null
          : Number(input.timeoutSeconds),
    searchUserAgent: String(input.searchUserAgent ?? existing?.searchUserAgent ?? "").trim(),
    downloadUserAgent: String(input.downloadUserAgent ?? existing?.downloadUserAgent ?? "").trim(),
    movieCategories: normalizeCategories(input.movieCategories ?? existing?.movieCategories ?? ""),
    tvCategories: normalizeCategories(input.tvCategories ?? existing?.tvCategories ?? "")
  });
  if (!input.apiKey && existing?.apiKey) {
    if (
      withoutQuery(usenetIndexerEndpoint(editable)) !==
      withoutQuery(usenetIndexerEndpoint(existing))
    ) {
      return null;
    }
    editable.apiKey = existing.apiKey;
  }
  return validateUsenetIndexer(editable);
}

function phoneProvider(provider) {
  return {
    id: provider.id,
    name: provider.name,
    host: provider.host,
    port: provider.port,
    tls: provider.tls,
    username: provider.username,
    password: "",
    hasPassword: Boolean(provider.password),
    connections: provider.connections,
    priority: provider.priority,
    enabled: provider.enabled
  };
}

function phoneIndexer(indexer) {
  return {
    id: indexer.id,
    name: indexer.name,
    apiUrl: withoutQuery(indexer.apiUrl),
    apiPath: indexer.apiPath || "",
    apiKey: "",
    hasKey: Boolean(indexer.apiKey),
    priority: indexer.priority,
    enabled: indexer.enabled,
    endpoint: withoutQuery(usenetIndexerEndpoint(indexer) || indexer.apiUrl),
    fetchResultsLimit: indexer.fetchResultsLimit == null ? -1 : indexer.fetchResultsLimit,
    searchMode: indexer.searchMode || "AUTO",
    strictTitleMatching: Boolean(indexer.strictTitleMatching),
    rejectConflictingIds: indexer.rejectConflictingIds !== false,
    searchUserAgent: indexer.searchUserAgent || "",
    downloadUserAgent: indexer.downloadUserAgent || "",
    movieCategories: indexer.movieCategories || "",
    tvCategories: indexer.tvCategories || "",
    timeoutSeconds: indexer.timeoutSeconds == null ? -1 : indexer.timeoutSeconds
  };
}

/** Android UsenetSourcesConfigServer routes, on the TV's own Usenet store. */
export async function handleUsenetPhoneRequest({ method, path, body }) {
  const payload = body || {};
  const config = currentConfig();
  if (method === "GET" && path === "/api/sources") {
    return {
      json: {
        providers: config.providers.map(phoneProvider),
        indexers: config.indexers.map(phoneIndexer),
        addonNameFormat: config.addonNameFormat,
        customAddonName: config.customAddonName
      }
    };
  }
  if (method === "GET" && path === "/api/ranking") {
    return { json: phoneRankingPayload(config) };
  }
  if (method === "POST" && path === "/api/ranking") {
    let settings;
    try {
      settings = validateRankingSettings(payload);
    } catch (error) {
      return errorResponse(
        error?.message || t("usenet_ranking_invalid", {}, "The sorting profile is invalid.")
      );
    }
    try {
      UsenetSourcesStore.update((current) => {
        const filtered = applyFilters(current, payload.filters || null);
        return { ...filtered, ranking: settings };
      });
    } catch (error) {
      return errorResponse(
        error?.message || t("usenet_ranking_invalid", {}, "The sorting profile is invalid.")
      );
    }
    return {
      json: { id: "ranking", message: t("usenet_phone_saved", {}, "Saved on the TV") }
    };
  }
  if (method === "POST" && path === "/api/ranking/preview") {
    try {
      const settings = validateRankingSettings(payload.settings || payload);
      const samples = Array.isArray(payload.samples) ? payload.samples.slice(0, 50) : [];
      if (!samples.length)
        throw new Error(t("usenet_ranking_invalid", {}, "The sorting profile is invalid."));
      samples.forEach((sample) => {
        const title = String(sample?.title || "");
        if (!title.trim() || title.length > 2048 || String(sample?.indexer || "").length > 80) {
          throw new Error(t("usenet_ranking_invalid", {}, "The sorting profile is invalid."));
        }
        const size = sample?.sizeGb == null ? null : Number(sample.sizeGb);
        const age = sample?.ageDays == null ? null : Number(sample.ageDays);
        if (size != null && (!Number.isFinite(size) || size < 0 || size > 10000)) {
          throw new Error(t("usenet_ranking_invalid", {}, "The sorting profile is invalid."));
        }
        if (age != null && (!Number.isFinite(age) || age < 0 || age > 100000)) {
          throw new Error(t("usenet_ranking_invalid", {}, "The sorting profile is invalid."));
        }
      });
      const now = Date.now();
      const saved = applyFilters(config, payload.filters || null);
      const cfg = { ...saved, ranking: settings };
      const series = payload.mediaType === "series";
      const indexerByName = new Map(
        (cfg.indexers || []).map((indexer) => [indexer.name.toLowerCase(), indexer])
      );
      const releases = samples.map((sample, index) => {
        const title = String(sample.title || "");
        const indexerName = String(sample.indexer || "").trim();
        const sizeGb = sample.sizeGb == null ? null : Number(sample.sizeGb);
        const ageDays = sample.ageDays == null ? null : Number(sample.ageDays);
        return {
          title,
          nzbUrl: String(index),
          size:
            sizeGb != null && Number.isFinite(sizeGb) ? Math.round(sizeGb * STREAM_RANKING_GIB) : 0,
          publishedAt: ageDays != null && Number.isFinite(ageDays) ? now - ageDays * 86400000 : 0,
          indexerName,
          indexerId: indexerByName.get(indexerName.toLowerCase())?.id || "",
          audioLanguages: streamRankingLanguages(title)
        };
      });
      const listed = cfg.hideDuplicates ? usenetWithoutDuplicates(releases, cfg, null) : releases;
      const scores = new Map();
      const arranged = usenetArrange(listed, cfg, {
        now,
        series,
        onScored: (result) => scores.set(result.candidate.key, result)
      });
      const kept = new Set(arranged.map((release) => release.nzbUrl));
      const profile =
        streamRankingProfileForSettings(settings) || originalStreamRankingProfile(cfg.sort);
      return {
        json: {
          results: arranged.map((release) => {
            const scored = scores.get(release.nzbUrl);
            return {
              title: release.title,
              score: scored?.score ?? 0,
              tier: scored?.tier ?? null,
              matches: scored?.matches ?? [],
              overflow: Boolean(scored?.overflow)
            };
          }),
          excluded: releases
            .filter((release) => !kept.has(release.nzbUrl))
            .map((release) => release.title),
          profile
        }
      };
    } catch (error) {
      return errorResponse(
        error?.message || t("usenet_ranking_invalid", {}, "The sorting profile is invalid.")
      );
    }
  }
  if (method === "POST" && path === "/api/providers") {
    const existing = (config.providers || []).find((provider) => provider.id === payload.id);
    let provider;
    try {
      provider = mergeProvider(payload, existing);
    } catch (error) {
      const message = String(error?.message || "");
      return errorResponse(
        message.includes("Name and server host")
          ? t("usenet_provider_invalid", {}, "Invalid provider")
          : message.includes("User-Agent")
            ? t("usenet_user_agent_invalid", {}, "Invalid User-Agent")
            : t("usenet_provider_invalid", {}, "Invalid provider")
      );
    }
    if (!provider) {
      return errorResponse(t("usenet_phone_secret_needed", {}, "Enter the saved secret again"));
    }
    UsenetSourcesStore.update((current) => {
      const providers = current.providers.some((item) => item.id === provider.id)
        ? current.providers.map((item) => (item.id === provider.id ? provider : item))
        : [...current.providers, provider];
      return { ...current, providers };
    });
    return {
      json: { id: provider.id, message: t("usenet_phone_saved", {}, "Saved on the TV") }
    };
  }
  if (method === "POST" && path === "/api/indexers") {
    const existing = (config.indexers || []).find((indexer) => indexer.id === payload.id);
    let indexer;
    try {
      indexer = mergeIndexer(payload, existing);
    } catch (error) {
      const message = String(error?.message || "");
      return errorResponse(
        message.includes("category")
          ? t("usenet_indexer_categories_invalid", {}, "Enter category numbers separated by commas")
          : message.includes("User-Agent")
            ? t("usenet_user_agent_invalid", {}, "Invalid User-Agent")
            : t("usenet_indexer_invalid", {}, "Invalid indexer")
      );
    }
    if (!indexer) {
      return errorResponse(t("usenet_phone_secret_needed", {}, "Enter the saved secret again"));
    }
    UsenetSourcesStore.update((current) => {
      const indexers = current.indexers.some((item) => item.id === indexer.id)
        ? current.indexers.map((item) => (item.id === indexer.id ? indexer : item))
        : [...current.indexers, indexer];
      return { ...current, indexers };
    });
    return {
      json: { id: indexer.id, message: t("usenet_phone_saved", {}, "Saved on the TV") }
    };
  }
  if (method === "POST" && path === "/api/addon-name-format") {
    if (payload.addonNameFormat == null) {
      return errorResponse(t("usenet_phone_format_invalid", {}, "Invalid source name format"));
    }
    let saved;
    UsenetSourcesStore.update((current) => {
      saved = {
        addonNameFormat: normalizeUsenetAddonNameFormat(payload.addonNameFormat),
        customAddonName:
          payload.customAddonName == null
            ? current.customAddonName
            : String(payload.customAddonName).trim()
      };
      return { ...current, ...saved };
    });
    return {
      json: { ...saved, message: t("usenet_phone_saved", {}, "Saved on the TV") }
    };
  }
  if (method === "POST" && path === "/api/providers/test") {
    const existing = (config.providers || []).find((provider) => provider.id === payload.id);
    let provider;
    try {
      provider = mergeProvider(payload, existing);
    } catch (_) {
      return errorResponse(t("usenet_provider_invalid", {}, "Invalid provider"));
    }
    if (!provider)
      return errorResponse(t("usenet_phone_secret_needed", {}, "Enter the saved secret again"));
    const test = await UsenetProviderTester.test(provider, {
      allowPrivateNetwork: Boolean(UsenetSettingsStore.get()?.allowPrivateNetwork)
    });
    return {
      json: {
        ok: test.ok,
        result: test.result,
        message: t(
          usenetProviderTestMessageKey(test.result, test.anonymous),
          {},
          "Could not connect. Check the host, port and TLS setting."
        )
      }
    };
  }
  if (method === "POST" && path === "/api/indexers/test") {
    const existing = (config.indexers || []).find((indexer) => indexer.id === payload.id);
    let indexer;
    try {
      indexer = mergeIndexer(payload, existing);
    } catch (_) {
      return errorResponse(t("usenet_indexer_invalid", {}, "Invalid indexer"));
    }
    if (!indexer)
      return errorResponse(t("usenet_phone_secret_needed", {}, "Enter the saved secret again"));
    let ok = false;
    try {
      await DEFAULT_NEWZNAB_CLIENT.verify(indexer);
      ok = true;
    } catch (_) {
      ok = false;
    }
    return {
      json: {
        ok,
        message: ok
          ? t("usenet_test_success", {}, "Indexer connection succeeded.")
          : t(
              "usenet_test_failed",
              {},
              "Could not connect. Check the API URL, key and indexer limits."
            )
      }
    };
  }
  return { status: 404, json: { error: "Not found" } };
}

/** Android UsenetSourcesViewModel.startPhoneSetup. */
export function openUsenetPhoneConfig(screen, returnFocusKey, add = null) {
  return openPhoneConfig(screen, {
    buildPage: buildUsenetSourcesPage,
    extra: {},
    title: I18n.t("usenet_phone_setup", {}, "Set up from phone"),
    instruction: I18n.t(
      "usenet_phone_qr_instruction",
      {},
      "Scan this QR code on your phone to edit Usenet sources."
    ),
    returnFocusKey,
    pageQuery: add ? `a=${encodeURIComponent(add)}` : "",
    handle: handleUsenetPhoneRequest,
    onClose: () => void screen.render?.({ refreshModel: true })
  });
}
