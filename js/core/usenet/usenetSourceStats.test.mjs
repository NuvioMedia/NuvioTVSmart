import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => Array.from(storage.keys())[index] ?? null,
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

const {
  createUsenetSourceStats,
  providerAccount,
  searchYield,
  averageResponseMs,
  providerCompletion,
  averageFirstByteMs,
  statsBars,
  StatsPeriod,
  StatsContent,
  RequestOutcome,
  SearchOutcome,
  OUTCOME_INTERVAL_MS
} = await import("./usenetSourceStats.js");
const { usenetProviderServerUrl } = await import("../../data/local/usenetSourcesStore.js");

function memoryStorage() {
  let value = null;
  const prefs = new Map();
  return {
    load: () => value,
    save: (next) => {
      value = JSON.parse(JSON.stringify(next));
    },
    clear: () => {
      value = null;
    },
    loadPreference: (key) => prefs.get(key) ?? null,
    savePreference: (key, next) => prefs.set(key, next),
    stored: () => value
  };
}

const dayMs = 86400000;
const localNoon = (day) => new Date(2026, 11, 10 + day, 12, 0, 0).getTime();

test("indexer requests and searches count per period, content and day", () => {
  let now = localNoon(0);
  const storage = memoryStorage();
  const stats = createUsenetSourceStats({ storage, now: () => now });

  stats.indexerRequest("idx", "movie", RequestOutcome.ANSWERED, 120);
  stats.indexerRequest("idx", "movie", RequestOutcome.ANSWERED, 80);
  stats.indexerRequest("idx", "movie", RequestOutcome.FAILED);
  stats.indexerRequest("idx", "movie", RequestOutcome.LIMITED);
  stats.indexerSearch("idx", "movie", SearchOutcome.ANSWERED, 4);
  stats.indexerSearch("idx", "movie", SearchOutcome.ANSWERED, 0);
  stats.indexerSearch("idx", "show", SearchOutcome.PAUSED);
  stats.indexerSearch("idx", "show", SearchOutcome.FAILED);

  const movie = stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.MOVIES);
  assert.equal(movie.requests, 4);
  assert.equal(movie.answered, 2);
  assert.equal(movie.responseMs, 200);
  assert.equal(movie.failedRequests, 1);
  assert.equal(movie.limitedRequests, 1);
  assert.equal(movie.searches, 2);
  assert.equal(movie.releases, 4);
  assert.equal(movie.emptySearches, 1);
  assert.equal(searchYield(movie).percent, 50);
  assert.equal(searchYield(movie).averageReleases, 4);
  assert.equal(averageResponseMs(movie), 100);

  const show = stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.SHOWS);
  assert.equal(show.searches, 2);
  assert.equal(show.pausedSearches, 1);
  assert.equal(show.failedSearches, 1);
  assert.equal(searchYield(show), null);

  assert.equal(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL).searches, 4);

  now = localNoon(20);
  assert.equal(stats.indexer("idx", StatsPeriod.LAST_7_DAYS, StatsContent.ALL), null);
  assert.equal(stats.indexerToday("idx", StatsContent.ALL), null);
  assert.ok(stats.indexer("idx", StatsPeriod.LAST_30_DAYS, StatsContent.ALL));
  assert.ok(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL));
  assert.equal(stats.indexerSince("idx"), localNoon(0));
});

test("release outcomes attribute grabs, plays and failures once per replay window", () => {
  let now = localNoon(0);
  const storage = memoryStorage();
  const stats = createUsenetSourceStats({ storage, now: () => now });
  stats.remember(["https://idx.example/a"], "idx", "show");
  stats.grabbed("https://idx.example/a");
  stats.played("https://idx.example/a");
  stats.played("https://idx.example/a");
  assert.equal(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL).grabs, 1);
  assert.equal(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL).played, 1);
  stats.unavailable("https://idx.example/a");
  assert.equal(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL).unavailable, 0);
  now += OUTCOME_INTERVAL_MS;
  stats.unavailable("https://idx.example/a");
  assert.equal(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL).unavailable, 1);
  stats.grabbed("https://unknown.example/x");
  assert.equal(stats.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL).grabs, 1);
});

test("provider sessions merge by account while ignoring password and priority", () => {
  let now = localNoon(0);
  const storage = memoryStorage();
  const stats = createUsenetSourceStats({ storage, now: () => now });
  const listed = {
    id: "p1",
    name: "Provider",
    host: "news.example",
    port: 563,
    tls: true,
    username: "user name",
    password: "secret",
    connections: 20,
    priority: 1
  };
  stats.knowProviders([listed], usenetProviderServerUrl);
  assert.equal(providerAccount(usenetProviderServerUrl(listed)), "news.example:563\nuser name");
  const otherPassword = usenetProviderServerUrl({
    ...listed,
    password: "other",
    connections: 50,
    priority: 2
  });
  const reports = [
    { server: 0, articles: 10, bytes: 1024, missing: 1, errors: 0, ttfbMs: 250.4 },
    { server: 1, articles: 5, bytes: 512, missing: 0, errors: 1, ttfbMs: 300 },
    { server: 2, articles: 100, bytes: 100, missing: 0, errors: 0, ttfbMs: 0 }
  ];
  stats.providerSession(
    ["nntps://user%20name@news.example:563/20", otherPassword, "nntps://x@unknown.example:119/10"],
    "movie",
    JSON.stringify({ providers: reports })
  );
  const counts = stats.provider("p1", StatsPeriod.ALL_TIME, StatsContent.ALL);
  assert.equal(counts.sessions, 1);
  assert.equal(counts.articles, 15);
  assert.equal(counts.bytes, 1536);
  assert.equal(counts.missing, 1);
  assert.equal(counts.errors, 1);
  assert.equal(counts.ttfbMs, 250);
  assert.equal(counts.ttfbSessions, 1);
  assert.equal(providerCompletion(counts), 93.8);
  assert.equal(averageFirstByteMs(counts), 250);

  stats.providerSession(
    ["nntps://x@unknown.example:119/10"],
    "movie",
    JSON.stringify({ providers: [{ server: 0, articles: 0, missing: 3, errors: 0, ttfbMs: 0 }] }),
    { refused: true, failure: "missing-article" }
  );
  assert.equal(stats.provider("p1", StatsPeriod.ALL_TIME, StatsContent.ALL).sessions, 1);
});

test("refused provider session reports failures only for provider-caused kinds", () => {
  const now = localNoon(0);
  const storage = memoryStorage();
  const stats = createUsenetSourceStats({ storage, now: () => now });
  const provider = {
    id: "p1",
    name: "P",
    host: "news.example",
    port: 119,
    tls: false,
    username: "u",
    password: "p"
  };
  stats.knowProviders([provider], usenetProviderServerUrl);
  const servers = [usenetProviderServerUrl(provider)];
  const report = JSON.stringify({
    providers: [{ server: 0, articles: 0, missing: 2, errors: 0, ttfbMs: 12 }]
  });
  stats.providerSession(servers, "show", report, {
    refused: true,
    failure: "provider-authentication"
  });
  assert.equal(stats.provider("p1", StatsPeriod.ALL_TIME, StatsContent.ALL).failedOpens, 0);
  stats.providerSession(servers, "show", report, { refused: true, failure: "missing-article" });
  const counts = stats.provider("p1", StatsPeriod.ALL_TIME, StatsContent.ALL);
  assert.equal(counts.sessions, 2);
  assert.equal(counts.failedOpens, 1);
  assert.equal(counts.missing, 4);
  // An open refused before asking anything of the provider does not count it as a session.
  stats.providerSession(
    servers,
    "show",
    JSON.stringify({ providers: [{ server: 0, articles: 0, missing: 0, errors: 0, ttfbMs: 0 }] }),
    { refused: true, failure: "missing-article" }
  );
  assert.equal(stats.provider("p1", StatsPeriod.ALL_TIME, StatsContent.ALL).sessions, 2);
});

test("period and content preferences persist, reset clears counts only, flush saves", () => {
  let now = localNoon(0);
  const storage = memoryStorage();
  const stats = createUsenetSourceStats({ storage, now: () => now });
  stats.setPeriod(StatsPeriod.LAST_7_DAYS);
  stats.setContent(StatsContent.SHOWS);
  stats.indexerSearch("idx", "show", SearchOutcome.ANSWERED, 2);
  stats.flush();
  assert.ok(storage.stored().indexers.idx);

  const reloaded = createUsenetSourceStats({ storage, now: () => now });
  assert.equal(reloaded.period, StatsPeriod.LAST_7_DAYS);
  assert.equal(reloaded.content, StatsContent.SHOWS);
  assert.equal(reloaded.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.SHOWS).searches, 1);

  let notified = 0;
  reloaded.subscribe(() => {
    notified += 1;
  });
  reloaded.reset();
  assert.equal(reloaded.period, StatsPeriod.LAST_7_DAYS);
  assert.equal(reloaded.indexer("idx", StatsPeriod.ALL_TIME, StatsContent.ALL), null);
  assert.equal(reloaded.provider("p1", StatsPeriod.ALL_TIME, StatsContent.ALL), null);
  assert.ok(notified > 0);
});

test("bars compare sources only with at least two nonzero values", () => {
  assert.deepEqual(statsBars([{ name: "A", value: 5 }]), []);
  assert.deepEqual(
    statsBars([
      { name: "A", value: 5 },
      { name: "B", value: 10 }
    ]),
    [
      { name: "B", value: 10, fraction: 1 },
      { name: "A", value: 5, fraction: 0.5 }
    ]
  );
});
