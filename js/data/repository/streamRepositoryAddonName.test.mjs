import assert from "node:assert/strict";
import test from "node:test";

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
globalThis.HTMLElement = class HTMLElement {};
globalThis.HTMLImageElement = class HTMLImageElement {};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: {
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  navigator: { language: "en-US", languages: ["en-US"] }
};

const [
  { addonRepository },
  { streamRepository },
  { flattenStreams },
  { createStreamScreenMethods05 }
] = await Promise.all([
  import("./addonRepository.js"),
  import("./streamRepository.js"),
  import("../../ui/screens/stream/streamScreenHelpers-02-flatten-streams.js"),
  import("../../ui/screens/stream/streamScreenMethods-05-maybe-auto-resume-stream.js")
]);

test("source chips filter streams when the add-on name has surrounding whitespace", async (t) => {
  const displayName = "Torrentio ";
  const originalGetInstalledAddons = addonRepository.getInstalledAddons;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    addonRepository.getInstalledAddons = originalGetInstalledAddons;
    globalThis.fetch = originalFetch;
  });

  addonRepository.getInstalledAddons = async () => [
    {
      id: "torrentio",
      name: displayName,
      displayName,
      baseUrl: "https://torrentio.example.test/addon",
      logo: null,
      orderIndex: 0,
      types: ["movie"],
      catalogs: [],
      resources: [{ name: "stream", types: ["movie"] }]
    }
  ];
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/manifest.json")) {
      return new Response(
        JSON.stringify({
          id: "torrentio",
          name: displayName,
          version: "1.0.0",
          types: ["movie"],
          catalogs: [],
          resources: [{ name: "stream", types: ["movie"] }]
        })
      );
    }
    return new Response(
      JSON.stringify({
        streams: [{ name: "1080p", title: "Movie.1080p.mkv", url: "https://media.test/a.mkv" }]
      })
    );
  };

  const result = await streamRepository.getStreamsFromAllAddons("movie", "tt0111161", {
    forceRefresh: true
  });
  const groups = result?.data || [];
  assert.equal(groups.length, 1);
  assert.equal(groups[0].addonName, "Torrentio");
  assert.equal(groups[0].streamOrigin.addonName, "Torrentio");
  assert.equal(groups[0].streams[0].addonName, "Torrentio");

  const streams = flattenStreams({ status: "success", data: groups });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].addonName, "Torrentio");

  const screen = {
    ...createStreamScreenMethods05(),
    streams,
    sourceChips: [{ name: "Torrentio", status: "success", orderIndex: 0 }],
    addonFilter: "all",
    getPartySharedEntry: () => null
  };
  assert.equal(screen.getFilteredStreams("all").length, 1);
  assert.equal(screen.getFilteredStreams("Torrentio").length, 1);
});
