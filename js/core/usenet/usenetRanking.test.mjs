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

const { UsenetSourcesStore } = await import("../../data/local/usenetSourcesStore.js");
const { usenetArrange } = await import("./usenetRelease.js");
const { streamRankingProfileForSettings } = await import("../streams/streamRanking.js");
const { handleUsenetPhoneRequest } =
  await import("../../ui/screens/settings/settingsUsenetPhone.js");

const indexer = {
  id: "idx",
  name: "Indexer",
  apiUrl: "https://idx.example/",
  apiPath: "/api",
  apiKey: "secret-key",
  enabled: true,
  priority: 1
};
const release = (title, sizeGb, ageDays) => ({
  title,
  nzbUrl: `https://idx.example/${encodeURIComponent(title)}`,
  size: Math.round(sizeGb * 1073741824),
  publishedAt: Date.now() - ageDays * 86400000,
  indexerId: "idx",
  indexerName: "Indexer",
  audioLanguages: new Set()
});
const config = (ranking) => ({
  enabled: true,
  providers: [],
  indexers: [indexer],
  ranking,
  maxResults: 50
});

test("Balanced ranking prefers trusted groups and preferred language", () => {
  const configRanking = config({ preset: "BALANCED", preferredLanguage: "it" });
  const releases = [
    release("Movie.2025.2160p.WEB-DL.ITA.ENG-NTb", 15, 5),
    release("Movie.2025.2160p.WEB-DL.ENG-Unknown", 15, 5),
    release("Movie.2025.1080p.BluRay.REMUX-Unknown", 18, 5)
  ];
  const arranged = usenetArrange(releases, configRanking, {
    now: Date.now(),
    onScored: (row) => row
  });
  assert.equal(arranged[0].title, "Movie.2025.2160p.WEB-DL.ITA.ENG-NTb");
});

test("HD/SDR profile avoids HDR labels and Original keeps the old order", () => {
  const releases = [
    release("Movie.2025.2160p.WEB-DL.DV.HDR-Unknown", 20, 2),
    release("Movie.2025.1080p.WEB-DL.AVC.ITA-AABB", 5, 30)
  ];
  const hdSdr = usenetArrange(releases, config({ preset: "HD_SDR", preferredLanguage: "" }), {
    now: Date.now()
  });
  assert.equal(hdSdr[0].title, "Movie.2025.1080p.WEB-DL.AVC.ITA-AABB");
  const original = usenetArrange(releases, config({ preset: "ORIGINAL", preferredLanguage: "" }), {
    now: Date.now()
  });
  assert.equal(original[0].title, "Movie.2025.2160p.WEB-DL.DV.HDR-Unknown");
  assert.equal(streamRankingProfileForSettings({ preset: "ORIGINAL" }), null);
});

test("phone config serves sources, ranking, preview and saves ranking", async () => {
  UsenetSourcesStore.set({ enabled: true, indexers: [indexer], providers: [] });
  const sources = await handleUsenetPhoneRequest({
    method: "GET",
    path: "/api/sources",
    body: null
  });
  assert.equal(sources.json.indexers[0].name, "Indexer");
  assert.equal(sources.json.indexers[0].apiKey, "");
  assert.equal(sources.json.indexers[0].hasKey, true);

  const ranking = await handleUsenetPhoneRequest({
    method: "GET",
    path: "/api/ranking",
    body: null
  });
  assert.ok(ranking.json.presets.some((preset) => preset.id === "BALANCED"));
  assert.ok(ranking.json.criteria.length >= 7);

  const preview = await handleUsenetPhoneRequest({
    method: "POST",
    path: "/api/ranking/preview",
    body: {
      settings: { preset: "HD_SDR", preferredLanguage: "" },
      mediaType: "movie",
      samples: [
        { title: "Movie.2025.2160p.WEB-DL.DV.HDR-Unknown", sizeGb: 20, ageDays: 2 },
        { title: "Movie.2025.1080p.WEB-DL.AVC.ITA-AABB", sizeGb: 5, ageDays: 30 }
      ]
    }
  });
  assert.equal(preview.json.results[0].title, "Movie.2025.1080p.WEB-DL.AVC.ITA-AABB");

  const saved = await handleUsenetPhoneRequest({
    method: "POST",
    path: "/api/ranking",
    body: { preset: "BALANCED", preferredLanguage: "it" }
  });
  assert.equal(saved.json.id, "ranking");
  const stored = UsenetSourcesStore.get();
  assert.equal(stored.ranking.preset, "BALANCED");
  assert.equal(stored.ranking.preferredLanguage, "it");
});

test("phone config keeps secrets only for the same server and validates providers", async () => {
  UsenetSourcesStore.set({
    enabled: true,
    providers: [
      {
        id: "p1",
        name: "News",
        host: "news.example",
        port: 563,
        tls: true,
        username: "u",
        password: "saved-secret",
        connections: 20,
        priority: 1,
        enabled: true
      }
    ],
    indexers: []
  });
  const ok = await handleUsenetPhoneRequest({
    method: "POST",
    path: "/api/providers",
    body: {
      id: "p1",
      name: "News",
      host: "news.example",
      port: 563,
      tls: true,
      username: "u",
      password: "",
      connections: 20,
      priority: 1
    }
  });
  assert.equal(ok.json.message.length > 0, true);
  assert.equal(UsenetSourcesStore.get().providers[0].password, "saved-secret");
  const moved = await handleUsenetPhoneRequest({
    method: "POST",
    path: "/api/providers",
    body: {
      id: "p1",
      name: "News",
      host: "other.example",
      port: 563,
      tls: true,
      username: "u",
      password: "",
      connections: 20,
      priority: 1
    }
  });
  assert.equal(moved.status, 400);
  const bad = await handleUsenetPhoneRequest({
    method: "POST",
    path: "/api/providers",
    body: {
      id: "p1",
      name: "",
      host: "news.example",
      port: 99999,
      tls: true,
      username: "u",
      password: "x",
      connections: 0,
      priority: 1
    }
  });
  assert.equal(bad.status, 400);
});
