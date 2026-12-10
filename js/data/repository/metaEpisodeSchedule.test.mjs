import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};

const { metaRepository } = await import("./metaRepository.js");
const { addonRepository } = await import("./addonRepository.js");
const { MetaApi } = await import("../remote/api/metaApi.js");

function stubAddons() {
  const original = {
    getInstalledAddons: addonRepository.getInstalledAddons,
    resolveResourceRequestType: addonRepository.resolveResourceRequestType,
    canonicalizeUrl: addonRepository.canonicalizeUrl,
    getResourceIdPrefixes: addonRepository.getResourceIdPrefixes,
    getMeta: MetaApi.getMeta
  };
  addonRepository.getInstalledAddons = async () => [
    { baseUrl: "https://addon.example", resources: [{ name: "meta" }] }
  ];
  addonRepository.resolveResourceRequestType = () => "series";
  addonRepository.canonicalizeUrl = (url) => url;
  addonRepository.getResourceIdPrefixes = () => [];
  return () => {
    addonRepository.getInstalledAddons = original.getInstalledAddons;
    addonRepository.resolveResourceRequestType = original.resolveResourceRequestType;
    addonRepository.canonicalizeUrl = original.canonicalizeUrl;
    addonRepository.getResourceIdPrefixes = original.getResourceIdPrefixes;
    MetaApi.getMeta = original.getMeta;
    metaRepository.clearCache();
  };
}

test("the episode schedule is a light meta read with valid episodes only", async () => {
  const restore = stubAddons();
  let calls = 0;
  MetaApi.getMeta = async () => {
    calls += 1;
    return {
      meta: {
        name: "Show",
        poster: "p.jpg",
        background: "b.jpg",
        videos: [
          { id: "tt1:0:1", season: 0, episode: 1, released: "2026-01-01" },
          {
            id: "tt1:1:1",
            season: 1,
            episode: 1,
            name: "Pilot",
            released: "2026-12-01",
            thumbnail: "t.jpg"
          },
          { id: "tt1:1:2", season: 1, episode: 2, title: "Next" }
        ]
      }
    };
  };
  try {
    metaRepository.clearCache();
    const result = await metaRepository.getEpisodeSchedule("series", "tt1");
    assert.equal(result.status, "found");
    assert.equal(result.schedule.name, "Show");
    assert.deepEqual(
      result.schedule.episodes.map((episode) => episode.videoId),
      ["tt1:1:1"]
    );
    assert.equal(result.schedule.episodes[0].title, "Pilot");
    // The schedule bypasses the detail cache so a new episode is visible.
    await metaRepository.getEpisodeSchedule("series", "tt1");
    assert.equal(calls, 2);
  } finally {
    restore();
  }
});

test("a 404 is a missing schedule, a network error is a failure", async () => {
  const restore = stubAddons();
  try {
    MetaApi.getMeta = async () => {
      throw new Response(null, { status: 404, statusText: "Not Found" });
    };
    assert.equal((await metaRepository.getEpisodeSchedule("series", "tt1")).status, "missing");

    MetaApi.getMeta = async () => {
      throw new Error("network down");
    };
    assert.equal((await metaRepository.getEpisodeSchedule("series", "tt1")).status, "failed");
  } finally {
    restore();
  }
});
