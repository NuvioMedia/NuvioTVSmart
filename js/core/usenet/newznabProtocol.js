import {
  DEFAULT_MOVIE_CATEGORIES,
  DEFAULT_TV_CATEGORIES,
  normalizeCategories,
  normalizeUsenetIndexer,
  usenetIndexerCategories,
  usenetIndexerEndpointUrl,
  usenetIndexerSearchAgent
} from "../../data/local/usenetSourcesStore.js";
import { usenetSearchAgent } from "../../data/local/usenetSettingsStore.js";
import {
  hasLatinLetter,
  normalizeUsenetRelease,
  releaseSpelling,
  releaseWords,
  usenetWithoutApiKeys
} from "./usenetRelease.js";

export class NewznabQuotaException extends Error {
  constructor(message = "Indexer rate limit reached") {
    super(message);
    this.name = "NewznabQuotaException";
  }
}

export class NewznabAuthException extends Error {
  constructor(message = "Indexer rejected the API key") {
    super(message);
    this.name = "NewznabAuthException";
  }
}

export class NewznabUnsupportedSearchException extends Error {
  constructor(message = "Indexer does not support this search") {
    super(message);
    this.name = "NewznabUnsupportedSearchException";
  }
}

export class IndexerCooldownException extends Error {
  constructor(until = Date.now()) {
    super("Indexer limit reached");
    this.name = "IndexerCooldownException";
    this.until = until;
  }
}

export class IndexerHttpException extends Error {
  constructor(code = 0) {
    super(`Indexer HTTP ${code}`);
    this.name = "IndexerHttpException";
    this.code = code;
  }
}

export function isSearchRejection(error) {
  return error instanceof NewznabUnsupportedSearchException ||
    (error instanceof IndexerHttpException && error.code >= 400 && error.code <= 499 &&
      ![401, 403, 408, 429].includes(error.code));
}

const SEARCH_PARAMS = ["imdbid", "tvdbid", "tmdbid", "q", "year", "season", "ep"];
const ID_PARAMS = ["imdbid", "tvdbid", "tmdbid"];
const DEFAULT_CAPS = Object.freeze({
  movieParams: new Set(["imdbid"]),
  tvParams: new Set(["imdbid", "season", "ep"]),
  searchAvailable: true,
  limit: 100,
  server: null
});

function capabilityParams(value, fallback) {
  if (value instanceof Set) return new Set(value);
  if (Array.isArray(value)) return new Set(value.map((item) => String(item).toLowerCase()));
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length) return new Set(keys.map((item) => String(item).toLowerCase()));
  }
  return new Set(fallback);
}

export function normalizeCapabilities(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    movieParams: capabilityParams(source.movieParams, DEFAULT_CAPS.movieParams),
    tvParams: capabilityParams(source.tvParams, DEFAULT_CAPS.tvParams),
    searchAvailable: source.searchAvailable !== false,
    limit: Math.max(1, Math.min(100, Math.trunc(Number(source.limit) || 100))),
    server: source.server || null
  };
}

function parseXmlAttributes(value = "") {
  const attrs = {};
  const text = String(value || "");
  for (const match of text.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g)) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

function decodeXmlEntities(value = "") {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&");
}

function tagText(block = "", tag = "") {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i").exec(String(block || ""));
  return match ? decodeXmlEntities(match[1]).trim() : "";
}

export function usenetApiUrl(indexer = {}, action = "search") {
  const item = normalizeUsenetIndexer(indexer);
  const endpoint = usenetIndexerEndpointUrl(item);
  if (!endpoint) throw new Error("Invalid indexer API URL");
  const url = new URL(endpoint.toString());
  url.searchParams.set("apikey", item.apiKey);
  url.searchParams.set("t", action);
  url.searchParams.set("o", "xml");
  return url;
}

function releaseSpellingTitle(value = "") {
  return releaseWords(value);
}

export function usenetSearchUrlRequest(indexer = {}, request = {}, capsInput = null, offset = 0, wholeSeason = false) {
  const item = normalizeUsenetIndexer(indexer);
  const caps = normalizeCapabilities(capsInput || DEFAULT_CAPS);
  let endpoint;
  try {
    endpoint = usenetIndexerEndpointUrl(item);
  } catch (_) {
    return null;
  }
  if (!endpoint) return null;
  const url = new URL(endpoint.toString());
  url.searchParams.set("apikey", item.apiKey);
  url.searchParams.set("t", request.series ? "tvsearch" : "movie");
  url.searchParams.set("o", "xml");
  SEARCH_PARAMS.forEach((param) => url.searchParams.delete(param));
  const params = request.series ? caps.tvParams : caps.movieParams;
  let idParam = null;
  if (request.series && !(params.has("season") && params.has("ep"))) {
    idParam = null;
  } else if (request.imdbId != null && params.has("imdbid")) {
    idParam = ["imdbid", String(request.imdbId).replace(/^tt/, "")];
  } else if (request.series && request.tvdbId != null && params.has("tvdbid")) {
    idParam = ["tvdbid", String(request.tvdbId)];
  } else if (request.tmdbId != null && params.has("tmdbid")) {
    idParam = ["tmdbid", String(request.tmdbId)];
  }
  if (wholeSeason && (!request.series || !idParam)) return null;
  if (request.series && (request.season == null || request.episode == null)) return null;
  const genericSearch = !idParam && caps.searchAvailable;
  const episodeFields = request.series && !genericSearch && params.has("season") && params.has("ep");
  if (idParam) {
    url.searchParams.set(idParam[0], idParam[1]);
  } else {
    let title = "";
    title = request.title ? releaseSpellingTitle(request.title) : "";
    if (!title) return null;
    if (genericSearch) url.searchParams.set("t", "search");
    else if (!params.has("q")) return null;
    const query = request.series && !episodeFields
      ? `${title} S${String(Number(request.season)).padStart(2, "0")}E${String(Number(request.episode)).padStart(2, "0")}`
      : title;
    url.searchParams.set("q", query);
    if (!genericSearch && !request.series && request.year != null && params.has("year")) {
      url.searchParams.set("year", String(request.year));
    }
  }
  if (episodeFields) {
    url.searchParams.set("season", String(request.season));
    if (!wholeSeason) url.searchParams.set("ep", String(request.episode));
  }
  url.searchParams.set("extended", "1");
  url.searchParams.set("cat", normalizeCategories(usenetIndexerCategories(item, request.series)) || (request.series ? DEFAULT_TV_CATEGORIES : DEFAULT_MOVIE_CATEGORIES));
  url.searchParams.set("limit", String(caps.limit));
  url.searchParams.set("offset", String(offset));
  return url;
}

export function usenetIsIdSearchUrl(url) {
  if (!url) return false;
  return ID_PARAMS.some((param) => url.searchParams.has(param));
}

function throwApiError(xml) {
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) throw new Error("Invalid indexer XML");
  const rootMatch = /<([A-Za-z_:][\w:.-]*)(?:\s[^>]*)?>/.exec(xml);
  const rootName = rootMatch ? rootMatch[1].split(":").pop().toLowerCase() : "";
  if (rootName !== "error") return rootName;
  const attrs = parseXmlAttributes(rootMatch[0]);
  const code = String(attrs.code || "");
  if (["429", "500", "501"].includes(code)) throw new NewznabQuotaException();
  if (["100", "101", "102"].includes(code)) throw new NewznabAuthException();
  if (["200", "201", "202", "203"].includes(code)) throw new NewznabUnsupportedSearchException();
  throw new Error("Indexer returned an API error");
}

export function usenetRequireSearchAnswer(xml = "") {
  let rootName;
  try {
    rootName = throwApiError(xml);
  } catch (error) {
    if (error instanceof NewznabUnsupportedSearchException) return;
    throw error;
  }
  if (rootName !== "rss") throw new Error("Invalid indexer search response");
}

export function usenetThrowIfKnownError(xml = "") {
  try {
    throwApiError(xml);
  } catch (error) {
    if (error instanceof NewznabQuotaException || error instanceof NewznabAuthException) throw error;
  }
}

export function parseUsenetCapabilities(xml = "") {
  const rootName = throwApiError(String(xml));
  if (rootName !== "caps") throw new Error("Invalid indexer capabilities response");
  const paramsFor = (tag) => {
    const match = new RegExp(`<${tag}(?:\\s([^>]*))?>`, "i").exec(String(xml));
    if (!match) return new Set();
    const attrs = parseXmlAttributes(match[1] || "");
    if (attrs.available !== "yes") return new Set();
    return new Set(String(attrs.supportedParams || "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean));
  };
  const limitsMatch = /<limits\s+([^>]*)>/i.exec(String(xml));
  const limitsAttrs = limitsMatch ? parseXmlAttributes(limitsMatch[1]) : {};
  const searchMatch = /<search\s+([^>]*)>/i.exec(String(xml));
  const searchAttrs = searchMatch ? parseXmlAttributes(searchMatch[1]) : {};
  const serverMatch = /<server\s+([^>]*)>/i.exec(String(xml));
  const serverAttrs = serverMatch ? parseXmlAttributes(serverMatch[1]) : {};
  let website = String(serverAttrs.url || "").trim();
  try {
    if (website) {
      const parsed = new URL(website);
      parsed.username = "";
      parsed.password = "";
      parsed.search = "";
      parsed.hash = "";
      website = parsed.toString();
    }
  } catch (_) {
    website = null;
  }
  return normalizeCapabilities({
    movieParams: paramsFor("movie-search"),
    tvParams: paramsFor("tv-search"),
    searchAvailable: searchAttrs.available === "yes",
    limit: Number(limitsAttrs.max) || 100,
    server: {
      name: String(serverAttrs.title || "").trim().slice(0, 256) || null,
      url: website || null,
      tagline: String(serverAttrs.strapline || "").trim().slice(0, 256) || null
    }
  });
}

function parsePublishedDate(value) {
  const text = String(value || "").trim();
  if (!text) return 0;
  const parsed = Date.parse(text);
  if (Number.isFinite(parsed)) return parsed;
  const numeric = Number(text);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric < 100000000000 ? numeric * 1000 : numeric;
  }
  return 0;
}

function resolveDownloadUrl(base, value = "") {
  try {
    return new URL(value, base).toString();
  } catch (_) {
    return "";
  }
}

export function parseUsenetReleases(xml = "", indexerInput = {}, capsInput = null) {
  const indexer = normalizeUsenetIndexer(indexerInput);
  const caps = normalizeCapabilities(capsInput || DEFAULT_CAPS);
  const rootName = throwApiError(String(xml));
  if (rootName !== "rss") throw new Error("Invalid indexer search response");
  const endpoint = usenetIndexerEndpointUrl(indexer) || new URL("https://invalid.local/");
  const channelMatch = /<channel(?:\s[^>]*)?>([\s\S]*?)<\/channel>/i.exec(String(xml));
  const channel = channelMatch ? channelMatch[1] : String(xml);
  const channelTitle = tagText(channel, "title");
  const channelLink = tagText(channel, "link");
  const server = caps.server || {};
  let website = server.url || "";
  if (!website && channelLink) {
    try {
      const parsed = new URL(channelLink);
      parsed.username = "";
      parsed.password = "";
      parsed.search = "";
      parsed.hash = "";
      website = parsed.toString();
    } catch (_) {}
  }
  const directMetadata = {
    name: server.name || channelTitle || null,
    aggregator: server.aggregator || null,
    host: (() => {
      try {
        return website ? new URL(website).host : endpoint.host;
      } catch (_) {
        return endpoint.host;
      }
    })(),
    url: website || null,
    tagline: server.tagline || null
  };
  const hydraFeed = String(channel).toLowerCase().includes("nzbhydra2");
  const items = Array.from(String(xml).matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)).map((entry) => entry[1]);
  const releases = [];
  items.forEach((item) => {
    const title = tagText(item, "title");
    if (!title) return;
    const attrsByName = {};
    for (const attrMatch of item.matchAll(/<(?:newznab:)?attr\b([^>]*)\/?>/gi)) {
      const rawAttrs = parseXmlAttributes(attrMatch[1]);
      const name = String(rawAttrs.name || "").toLowerCase();
      if (!name) continue;
      if (!attrsByName[name]) attrsByName[name] = [];
      attrsByName[name].push(String(rawAttrs.value ?? ""));
    }
    const firstValue = (name) => attrsByName[name]?.[attrsByName[name].length - 1];
    const enclosures = Array.from(item.matchAll(/<enclosure\b([^>]*)\/?>/gi)).map((match) => parseXmlAttributes(match[1]));
    const enclosure = enclosures.find((entry) => String(entry.type || "").toLowerCase().includes("nzb"));
    const link = tagText(item, "link");
    const download = enclosure?.url || (!enclosures.length ? link : "");
    if (!download) return;
    const resolvedDownload = resolveDownloadUrl(endpoint.toString(), download);
    if (!resolvedDownload) return;
    const nzbUrl = usenetWithoutApiKeys(resolvedDownload, { indexers: [indexer] });
    const dateValues = [firstValue("usenetdate"), tagText(item, "pubDate")].filter(Boolean);
    const publishedAt = dateValues.map(parsePublishedDate).find((value) => value > 0) || 0;
    const size = Number(firstValue("size") ?? enclosure?.length ?? 0);
    const hydraName = firstValue("hydraindexername");
    const metadata = hydraFeed || hydraName || attrsByName.hydraindexerhost
      ? {
          ...directMetadata,
          name: String(hydraName || "").trim().slice(0, 256) || directMetadata.name,
          aggregator: "NZBHydra2",
          host: endpoint.host
        }
      : directMetadata;
    const catalogId = (key) => {
      const candidates = [...(attrsByName[key] || []), ...(attrsByName[`${key}id`] || [])]
        .map((raw) => {
          const value = String(raw).trim();
          const parsed = Number(key === "imdb" ? value.replace(/^tt/, "") : value);
          return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
        })
        .filter((value) => value != null);
      const unique = Array.from(new Set(candidates));
      return unique.length === 1 ? unique[0] : null;
    };
    releases.push(normalizeUsenetRelease({
      title,
      nzbUrl,
      size: Number.isFinite(size) ? Math.max(0, Math.trunc(size)) : 0,
      publishedAt,
      indexerId: indexer.id,
      indexerName: indexer.name,
      passworded: ["1", "2", "true", "yes"].includes(String(firstValue("password") || "").toLowerCase()),
      audioLanguages: firstValue("language") ? [firstValue("language")] : [],
      subtitleLanguages: firstValue("subs") ? [firstValue("subs")] : [],
      indexerMetadata: metadata,
      imdbId: catalogId("imdb"),
      tmdbId: catalogId("tmdb"),
      tvdbId: catalogId("tvdb")
    }, indexer));
  });
  const responseMatch = /<(?:newznab:)?response\b([^>]*)\/?>/i.exec(String(xml));
  const responseAttrs = responseMatch ? parseXmlAttributes(responseMatch[1]) : {};
  const total = responseAttrs.total != null ? Number(responseAttrs.total) : null;
  return {
    releases,
    total: Number.isFinite(total) ? total : null,
    items: items.length
  };
}

export function indexerSearchAgentForClient(indexer, globalAgent = usenetSearchAgent()) {
  return usenetIndexerSearchAgent(indexer, globalAgent);
}

export {
  hasLatinLetter,
  releaseSpelling
};
