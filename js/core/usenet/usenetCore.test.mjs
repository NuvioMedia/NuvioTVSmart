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
  UsenetSourcesStore,
  usenetSourceIsReady,
  usenetProviderServerUrl,
  validateUsenetProvider,
  validateUsenetIndexer
} = await import("../../data/local/usenetSourcesStore.js");
const {
  parseUsenetCapabilities,
  parseUsenetReleases,
  usenetSearchUrlRequest
} = await import("./newznabProtocol.js");
const {
  releaseFacts,
  usenetArrange,
  usenetMatchesRelease,
  usenetPackSeasons
} = await import("./usenetRelease.js");

const indexer = {
  id: "idx",
  name: "Indexer",
  apiUrl: "https://idx.example/",
  apiPath: "/api",
  apiKey: "secret",
  enabled: true,
  priority: 1
};

test("Newznab capabilities and release parsing keep Usenet metadata", () => {
  const caps = parseUsenetCapabilities(
    `<caps><server title="Idx" url="https://idx.example/?a=b"/><limits max="100"/><searching><movie-search available="yes" supportedParams="imdbid,q,year"/><tv-search available="yes" supportedParams="imdbid,season,ep"/></searching></caps>`
  );
  assert.equal(caps.limit, 100);
  assert.equal(caps.movieParams.has("imdbid"), true);
  const url = usenetSearchUrlRequest(indexer, { imdbId: "tt1234567", title: "Movie", year: 2024, series: false }, caps, 0, false);
  assert.match(url.toString(), /t=movie/);
  assert.match(url.toString(), /imdbid=1234567/);

  const xml = `<rss><channel><title>Idx</title><item><title>Movie.2024.1080p.WEB-DL.DDP5.1.H.264-GRP</title><link>https://idx.example/nzb/1</link><pubDate>Mon, 01 Dec 2026 10:00:00 GMT</pubDate><enclosure url="https://idx.example/nzb/1" length="1000" type="application/x-nzb"/><newznab:attr name="size" value="1073741824"/><newznab:attr name="imdbid" value="1234567"/><newznab:attr name="language" value="English, Italian"/></item></channel></rss>`;
  const releases = parseUsenetReleases(xml, indexer, caps).releases;
  assert.equal(releases.length, 1);
  const facts = releaseFacts(releases[0]);
  assert.equal(facts.resolution, 1080);
  assert.equal(facts.quality, "WEB-DL");
  assert.equal(facts.audio.has("DD+"), true);
  assert.equal(releases[0].audioLanguages.has("it"), true);
  assert.equal(usenetMatchesRelease(releases[0], { title: "Movie", year: 2024, series: false }, true), true);
  assert.deepEqual(usenetPackSeasons("Show.S01-S03.1080p"), [1, 2, 3]);
});

test("Usenet filters, dedupe and source configuration stay profile scoped", () => {
  const low = {
    title: "Movie 2024 720p WEBRip XviD-GRP",
    nzbUrl: "https://idx.example/nzb/low",
    size: 500,
    publishedAt: 1000,
    indexerId: indexer.id
  };
  const high = {
    title: "Movie 2024 1080p WEB-DL H.264-GRP",
    nzbUrl: "https://idx.example/nzb/high",
    size: 5000,
    publishedAt: 2000,
    indexerId: indexer.id
  };
  const arranged = usenetArrange([low, high], {
    indexers: [indexer],
    maxResults: 50,
    excludeLowQuality: true,
    sort: "QUALITY"
  });
  assert.deepEqual(arranged.map((release) => release.nzbUrl), [
    "https://idx.example/nzb/high",
    "https://idx.example/nzb/low"
  ]);
  const limited = usenetArrange([low, high], {
    indexers: [indexer],
    maxResults: 1,
    excludeLowQuality: true,
    sort: "QUALITY"
  });
  assert.deepEqual(limited.map((release) => release.nzbUrl), ["https://idx.example/nzb/high"]);

  const saved = UsenetSourcesStore.set({
    enabled: true,
    providers: [{ id: "p1", name: "Provider", host: "news.example", port: 563, tls: true, username: "u", password: "p", connections: 20, enabled: true, priority: 1 }],
    indexers: [indexer]
  });
  assert.equal(usenetSourceIsReady(saved), true);
  assert.match(usenetProviderServerUrl(saved.providers[0]), /^nntps:\/\/u:p@news\.example:563\/20/);
  assert.throws(() => validateUsenetProvider({ name: "Bad", host: "https://bad host" }));
  assert.throws(() => validateUsenetIndexer({ name: "Bad", apiUrl: "ftp://idx.example" }));
});
