import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  }
};
globalThis.window = globalThis;
globalThis.document = { addEventListener() {}, dispatchEvent: () => true, documentElement: {} };

const { LocalStore } = await import("../storage/localStore.js");
const { UsenetSourcesStore } = await import("../../data/local/usenetSourcesStore.js");
const { PlayerSettingsStore } = await import("../../data/local/playerSettingsStore.js");
const { StreamLinkCacheStore, activeStreamLinkProfile } =
  await import("../../data/local/streamLinkCacheStore.js");
const { saveReusableStreamLink } = await import("../streams/streamLinkReuse.js");
const { BuiltInUsenetService, UsenetOutcomeStore } = await import("./builtInUsenetService.js");
const { renderStreamLabelBadges } = await import("../../ui/components/streamLabelBadges.js");

const DAY = 24 * 3600 * 1000;
const nzbUrl = "https://indexer.example/get/1?apikey={indexer-key:ix}";
const params = { itemType: "series", itemId: "tt1", videoId: "tt1:1:2", season: 1, episode: 2 };
const provider = (host) => ({
  id: host,
  name: host,
  host,
  port: 563,
  tls: true,
  username: "user",
  password: "secret-pass",
  connections: 10,
  enabled: true
});
const configure = (host = "news.example") =>
  UsenetSourcesStore.update((current) => ({
    ...current,
    enabled: true,
    providers: [provider(host)],
    indexers: [
      {
        id: "ix",
        name: "Ix",
        apiUrl: "https://indexer.example/api",
        apiKey: "0123456789",
        enabled: true
      }
    ]
  }));

beforeEach(() => {
  storage.clear();
  LocalStore.remove("usenetOutcomes");
  LocalStore.remove("streamLinkCache");
  configure();
  PlayerSettingsStore.set({ streamReuseLastLinkEnabled: true });
});

const save = () =>
  saveReusableStreamLink(
    { params, streamLinkCacheProfileId: activeStreamLinkProfile() },
    {
      id: "usenet:ix:1",
      name: "1080p",
      raw: {
        builtInUsenet: true,
        nzbUrl,
        title: "Show.S01E02",
        usenetSeason: 1,
        usenetEpisode: 2,
        servers: ["nntps://user:secret-pass@news.example:563/10"]
      }
    },
    { url: "http://127.0.0.1:2710/nzb/stream?key=abc" }
  );

test("a played Usenet release is kept without secrets and opens with today's providers", () => {
  assert.equal(save(), true);
  const stored = JSON.stringify(LocalStore.get("streamLinkCache", {}));
  assert.ok(!stored.includes("secret-pass") && !stored.includes("0123456789"));
  assert.ok(!stored.includes("127.0.0.1"), "the engine's address dies with its session");
  configure("other.example");
  const restored = BuiltInUsenetService.restoredStream(StreamLinkCacheStore.getValid(params, DAY));
  assert.equal(restored.nzbUrl, nzbUrl);
  assert.equal(restored.usenetEpisode, 2);
  assert.match(restored.servers[0], /other\.example/);
});

test("a kept release that failed, or lost its indexer, is not opened again", () => {
  save();
  const cached = StreamLinkCacheStore.getValid(params, DAY);
  UsenetOutcomeStore.recordFailed(nzbUrl);
  assert.equal(BuiltInUsenetService.restoredStream(cached), null);
  UsenetOutcomeStore.recordPlayed(nzbUrl);
  assert.ok(BuiltInUsenetService.restoredStream(cached));
  UsenetSourcesStore.update((current) => ({ ...current, indexers: [] }));
  assert.equal(BuiltInUsenetService.restoredStream(cached), null);
});

test("outcomes expire, are bounded and are forgotten with other providers", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  UsenetOutcomeStore.recordPlayed("played");
  UsenetOutcomeStore.recordFailed("failed");
  t.mock.timers.tick(15 * DAY);
  assert.deepEqual(Object.keys(UsenetOutcomeStore.all()), ["failed"]);
  t.mock.timers.tick(16 * DAY);
  assert.deepEqual(UsenetOutcomeStore.all(), {});
  UsenetOutcomeStore.recordFailed("again");
  assert.ok(!JSON.stringify(LocalStore.get("usenetOutcomes", {})).includes("secret-pass"));
  configure("other.example");
  assert.deepEqual(UsenetOutcomeStore.all(), {}, "other providers may hold the articles");
});

test("a source's own badges are drawn and escaped", () => {
  const html = renderStreamLabelBadges({
    raw: {
      badges: [
        { name: "UNAVAILABLE", tagColor: "#6C757D", textColor: "#FFFFFF", tagStyle: "LABEL" },
        { name: "<b>", tagStyle: "LABEL" },
        { name: "image", imageURL: "https://x/y.png" }
      ]
    }
  });
  assert.match(html, /UNAVAILABLE/);
  assert.ok(!html.includes("<b>") && !html.includes("image"));
});
