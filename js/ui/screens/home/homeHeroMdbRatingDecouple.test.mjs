import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// The Home hero enrichment reaches the whole app through homeScreenContext, so
// the method is evaluated against the internals it consumes. This drives the
// real commit/patch flow: the artwork must not wait for the MDBList rating.
const source = await readFile(
  new URL("./homeScreenMethods-11-enrich-current-hero-async.js", import.meta.url),
  "utf8"
);
const methodSource = source.slice(source.indexOf("export function createHomeScreenMethods11"));

const hero = {
  id: "tt1413",
  type: "movie",
  name: "Catalog hero",
  background: "catalog-bg",
  logo: "catalog-logo"
};

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function createHarness({ showOnHero = false, manualTmdb = false, sourceAddon = null } = {}) {
  const calls = { applies: 0, merges: 0, metaIds: [] };
  let resolveMeta = null;
  let resolveMdb = null;
  let resolveTmdb = null;
  const metaPromise = new Promise((resolve) => {
    resolveMeta = resolve;
  });
  const mdbPromise = new Promise((resolve) => {
    resolveMdb = resolve;
  });
  const tmdbPromise = manualTmdb
    ? new Promise((resolve) => {
        resolveTmdb = resolve;
      })
    : null;
  let focusedHero = hero;
  const context = vm.createContext({
    console,
    setTimeout: (callback, delay, ...args) => {
      const timer = setTimeout(callback, delay, ...args);
      timer.unref?.();
      return timer;
    },
    clearTimeout,
    MdbListSettingsStore: { get: () => ({ showOnHero }) },
    internals: {
      Router: { getCurrent: () => "home" },
      TmdbSettingsStore: {
        get: () => ({ language: "en", useBasicInfo: true, useArtwork: true, useDetails: true })
      },
      metaRepository: {
        getMetaFromAllAddons: (_type, id, source) => {
          calls.metaIds.push(id);
          return source && source === sourceAddon
            ? Promise.resolve({ status: "source-sufficient" })
            : metaPromise;
        }
      },
      mdbListRepository: {
        getRatingsForMeta: () => mdbPromise.then((rating) => ({ ratings: { imdb: rating } })),
        getImdbRatingForItem: () => mdbPromise.then((rating) => rating)
      },
      shouldPreserveHomeRuntimeText: (value) => Boolean(value),
      firstNonEmpty: (...values) =>
        values.find((value) => value != null && String(value).trim() !== "") || "",
      resolveImdbRating: (meta) => meta?.imdbRating ?? null,
      parseRuntimeMinutes: (value) => Number(value) || 0,
      normalizeCollectionFolderItem: () => null,
      withTimeout: (promise) => promise,
      fetchModernHeroTmdbEnrichment: () => tmdbPromise || Promise.resolve(null),
      buildHeroIdentity: (value) => `${value?.id || ""}|${value?.type || ""}`,
      normalizeHomeRowItem: (_row, item) => item,
      shouldEnrichModernHero: (value) => !value.heroMetaEnriched
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${methodSource.replace(/^export /gm, "")}\nglobalThis.createMethods = createHomeScreenMethods11;`,
    context
  );

  const methods = context.createMethods();
  const screen = {
    ...methods,
    heroFocusToken: 3,
    heroEnrichmentToken: 0,
    heroCandidates: [hero],
    heroItem: hero,
    getCurrentFocusedNode: () => focusedHero,
    getNodeHeroSource: () => focusedHero,
    applyHeroToDom() {
      calls.applies += 1;
    },
    mergeHeroIntoCatalogState(itemId, mergedHero) {
      calls.merges += 1;
      methods.mergeHeroIntoCatalogState.call(this, itemId, mergedHero);
    }
  };
  return {
    screen,
    calls,
    resolveMeta,
    resolveMdb,
    resolveTmdb: (value) => resolveTmdb?.(value),
    focusHero(nextHero) {
      focusedHero = nextHero;
    }
  };
}

const metadataResult = {
  status: "success",
  data: {
    name: "Enriched hero",
    background: "meta-bg",
    logo: "meta-logo",
    imdbRating: 6.9,
    runtimeMinutes: 120
  }
};

test("a title listed by the addon that owns its details shows the list text without waiting for it (#2501)", async () => {
  const harness = createHarness({ sourceAddon: "https://addon.test" });
  const listed = { ...hero, description: "List text", addonBaseUrl: "https://addon.test" };
  harness.focusHero(listed);
  await harness.screen.enrichCurrentHeroAsync(listed, 3, { deferCommit: true });
  assert.equal(harness.screen.heroItem.description, "List text");
  assert.equal(harness.screen.heroItem.heroMetaEnriching, false);
  assert.equal(harness.screen.heroItem.heroMetaEnriched, true, "it is not asked again");
  assert.deepEqual(harness.calls.metaIds, [hero.id, hero.id], "Details are still fetched behind");
});

test("metadata commits before a slow MDBList rating and the rating is patched afterwards", async () => {
  const harness = createHarness();
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta(metadataResult);
  await flush();

  assert.equal(harness.calls.applies, 1);
  assert.equal(harness.screen.heroItem.background, "meta-bg");
  assert.equal(harness.screen.heroItem.imdbRating, 6.9);

  harness.resolveMdb(8.4);
  await run;
  await flush();

  assert.equal(
    harness.screen.heroItem.imdbRating,
    8.4,
    "the settled MDBList rating replaces the metadata one"
  );
  assert.equal(harness.screen.heroItem.background, "meta-bg", "the artwork is untouched");
  assert.equal(harness.calls.applies, 2);
  assert.equal(harness.calls.merges, 2);
});

test("a rating that settles before metadata is used by the first commit", async () => {
  const harness = createHarness();
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMdb(8.4);
  await flush();
  assert.equal(harness.calls.applies, 0, "the hero does not paint the catalog data again");

  harness.resolveMeta(metadataResult);
  await run;
  await flush();

  assert.equal(harness.screen.heroItem.imdbRating, 8.4);
  assert.equal(harness.screen.heroItem.background, "meta-bg");
  assert.equal(harness.calls.applies, 1);
});

test("the fallback hero commits before the rating request finishes", async () => {
  const harness = createHarness();
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta({ status: "error" });
  await run;
  await flush();

  assert.equal(harness.calls.applies, 1);
  assert.equal(harness.screen.heroItem.heroMetaEnriched, false);
  assert.equal(harness.screen.heroItem.imdbRating, undefined);

  harness.resolveMdb(8.4);
  await flush();

  assert.equal(harness.screen.heroItem.imdbRating, 8.4);
  assert.equal(harness.calls.applies, 2);
});

test("a stale enrichment token ignores the late rating", async () => {
  const harness = createHarness();
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta(metadataResult);
  await run;
  await flush();
  assert.equal(harness.calls.applies, 1);

  harness.screen.heroFocusToken = 4;
  harness.resolveMdb(8.4);
  await flush();

  assert.equal(harness.screen.heroItem.imdbRating, 6.9);
  assert.equal(harness.calls.applies, 1);
});

test("a focused hero change ignores the late rating", async () => {
  const harness = createHarness();
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta(metadataResult);
  await run;
  await flush();

  harness.focusHero({ id: "tt9999", type: "movie" });
  harness.resolveMdb(8.4);
  await flush();

  assert.equal(harness.screen.heroItem.imdbRating, 6.9);
  assert.equal(harness.calls.applies, 1);
});

test("external metadata waits for pending TMDB localization and publishes the merged hero once", async () => {
  const harness = createHarness({ manualTmdb: true });
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta({
    status: "success",
    data: {
      description: "English description",
      background: "meta-bg",
      logo: "meta-logo",
      runtimeMinutes: 120
    }
  });
  await flush();

  assert.equal(harness.calls.applies, 0, "catalog/external metadata must not paint before TMDB");
  assert.equal(harness.screen.heroItem.name, "Catalog hero");
  assert.equal(harness.screen.heroItem.background, "catalog-bg");

  harness.resolveTmdb({
    localizedTitle: "Titolo localizzato",
    description: "Descrizione italiana",
    backdrop: "tmdb-bg",
    logo: "tmdb-logo",
    genres: ["Dramma"],
    runtimeMinutes: 125
  });
  await run;
  await flush();

  assert.equal(harness.calls.applies, 1, "the hero is committed only once");
  assert.equal(harness.screen.heroItem.name, "Titolo localizzato");
  assert.equal(harness.screen.heroItem.description, "Descrizione italiana");
  assert.equal(harness.screen.heroItem.background, "tmdb-bg");
  assert.equal(harness.screen.heroItem.logo, "tmdb-logo");
  assert.deepEqual(harness.screen.heroItem.genres, ["Dramma"]);
  assert.equal(harness.screen.heroItem.runtimeMinutes, 125);
  assert.equal(harness.screen.heroItem.heroMetaEnriched, true);
  assert.equal(harness.screen.heroItem.heroMetaEnriching, false);
});

test("failed metadata does not reveal catalog data while TMDB localization is pending", async () => {
  const harness = createHarness({ manualTmdb: true });
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta({ status: "error" });
  await flush();
  assert.equal(harness.calls.applies, 0, "the fallback must wait for TMDB");

  harness.resolveTmdb({
    localizedTitle: "Titolo localizzato",
    description: "Descrizione italiana",
    backdrop: "tmdb-bg"
  });
  await run;
  await flush();

  assert.equal(harness.calls.applies, 1);
  assert.equal(harness.screen.heroItem.description, "Descrizione italiana");
  assert.equal(harness.screen.heroItem.background, "tmdb-bg");
  assert.equal(harness.screen.heroItem.heroMetaEnriched, true);
});

test("TMDB-only enrichment publishes once without waiting for an unavailable external meta addon", async () => {
  const harness = createHarness({ manualTmdb: true });
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });

  harness.resolveMeta({ status: "error", message: "not found", code: 404 });
  harness.resolveTmdb({
    localizedTitle: "Titolo localizzato",
    description: "Descrizione italiana",
    backdrop: "tmdb-bg"
  });
  await run;
  await flush();

  assert.equal(harness.calls.applies, 1);
  assert.equal(harness.screen.heroItem.name, "Titolo localizzato");
  assert.equal(harness.screen.heroItem.description, "Descrizione italiana");
});

function setRow(harness, items) {
  harness.screen.homeLoadToken = 1;
  harness.screen.rows = [{ result: { data: { items } } }];
  return {
    items: () => harness.screen.rows[0].result.data.items,
    node: (itemIndex) => ({ dataset: { rowIndex: "0", itemIndex: String(itemIndex) } })
  };
}

const rowItem = (id, enriched = false) => ({ id, type: "movie", heroMetaEnriched: enriched });

test("the next title of the row is enriched ahead of the focus, rating included (#2477)", async () => {
  const harness = createHarness();
  const row = setRow(harness, [rowItem("tt1"), rowItem("tt2", true), rowItem("tt3")]);

  const run = harness.screen.preloadAdjacentHero(row.node(1));
  harness.resolveMeta(metadataResult);
  harness.resolveMdb(8.4);
  await run;

  assert.deepEqual(harness.calls.metaIds, ["tt3"], "one title per settled focus");
  assert.equal(row.items()[2].heroMetaEnriched, true);
  assert.equal(row.items()[2].background, "meta-bg");
  assert.equal(row.items()[2].imdbRating, 8.4);
  assert.equal(harness.calls.applies, 0, "the hero on screen is untouched");
  assert.equal(harness.screen.heroItem, hero);
});

test("the previous title is enriched when the next one is already done or missing (#2477)", async () => {
  const harness = createHarness();
  const row = setRow(harness, [rowItem("tt1"), rowItem("tt2"), rowItem("tt3", true)]);
  void harness.screen.preloadAdjacentHero(row.node(1));
  assert.deepEqual(harness.calls.metaIds, ["tt1"]);

  setRow(harness, [rowItem("tt1", true), rowItem("tt2")]);
  void harness.screen.preloadAdjacentHero(row.node(1));
  void harness.screen.preloadAdjacentHero({ dataset: { cwIndex: "0" } });
  assert.deepEqual(harness.calls.metaIds, ["tt1"], "nothing left to enrich");
});

test("a neighbour that failed, was reloaded or was enriched meanwhile is left alone (#2477)", async () => {
  const cases = [
    { result: { status: "error" } },
    { change: (screen) => (screen.homeLoadToken = 2) },
    { change: (screen) => (screen.rows[0].result.data.items[1] = rowItem("tt9")) },
    { change: (screen) => (screen.rows[0].result.data.items[1] = rowItem("tt2", true)) }
  ];
  for (const { result = metadataResult, change = () => {} } of cases) {
    const harness = createHarness();
    const row = setRow(harness, [rowItem("tt1", true), rowItem("tt2")]);
    const run = harness.screen.preloadAdjacentHero(row.node(0));
    change(harness.screen);
    harness.resolveMeta(result);
    harness.resolveMdb(null);
    await run;
    assert.equal(harness.calls.merges, 0);
  }
});

test("addon details bring status, age rating, language and country, with TMDB on top (#2477)", async () => {
  const badges = { status: "Ended", ageRating: "16+", language: "en", country: "US" };
  const run = async (tmdb) => {
    const harness = createHarness({ manualTmdb: true });
    const enriching = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });
    harness.resolveMeta({ status: "success", data: badges });
    harness.resolveTmdb(tmdb);
    await enriching;
    const { status, ageRating, language, country } = harness.screen.heroItem;
    return { status, ageRating, language, country };
  };

  assert.deepEqual(await run(null), badges);
  assert.deepEqual(await run({ status: "Canceled", ageRating: "T" }), {
    ...badges,
    status: "Canceled",
    ageRating: "T"
  });
});

test("a failed request after a catalog reload keeps the age rating and language of the same title", async () => {
  const harness = createHarness();
  harness.screen.heroItem = {
    ...hero,
    heroMetaEnriched: true,
    ageRating: "16",
    language: "it",
    mdbListRatings: { imdb: 8 }
  };
  const run = harness.screen.enrichCurrentHeroAsync(hero, 3, { deferCommit: true });
  harness.resolveMeta({ status: "error" });
  await run;
  const { ageRating, language, mdbListRatings, heroMetaEnriched } = harness.screen.heroItem;
  assert.deepEqual([ageRating, language, heroMetaEnriched], ["16", "it", true]);
  assert.deepEqual(mdbListRatings, { imdb: 8 });
});

test("a left move prepares one previous title without touching displayed media", async () => {
  const harness = createHarness();
  harness.screen.lastModernHeroDirection = "left";
  const row = setRow(harness, [rowItem("tt1"), rowItem("tt2", true), rowItem("tt3")]);
  const run = harness.screen.preloadAdjacentHero(row.node(1));
  harness.resolveMeta(metadataResult);
  harness.resolveMdb(8.4);
  await run;
  assert.deepEqual(harness.calls.metaIds, ["tt1"]);
  assert.equal(row.items()[0].heroMetaEnriched, true);
  assert.equal(row.items()[2].heroMetaEnriched, false);
  assert.equal(harness.calls.applies, 0);
});

test("a left move falls back to the right when the previous item is ready or missing", async () => {
  for (const index of [0, 1]) {
    const harness = createHarness();
    harness.screen.lastModernHeroDirection = "left";
    const row = setRow(
      harness,
      [rowItem("tt1", true), rowItem("tt2", true), rowItem("tt3")].slice(1 - index)
    );
    const run = harness.screen.preloadAdjacentHero(row.node(index));
    harness.resolveMeta(metadataResult);
    harness.resolveMdb(8.4);
    await run;
    assert.deepEqual(harness.calls.metaIds, ["tt3"]);
  }
});

function createWarmHarness() {
  const calls = { metaIds: [], logos: [], artwork: [] };
  let resolveMeta = null;
  let resolveMdb = null;
  let resolveSettle = null;
  const metaPromise = new Promise((resolve) => {
    resolveMeta = resolve;
  });
  const mdbPromise = new Promise((resolve) => {
    resolveMdb = resolve;
  });
  const settlePromise = new Promise((resolve) => {
    resolveSettle = resolve;
  });
  const context = vm.createContext({
    console,
    setTimeout: (callback, delay, ...args) => {
      const timer = setTimeout(callback, delay, ...args);
      timer.unref?.();
      return timer;
    },
    clearTimeout,
    MdbListSettingsStore: { get: () => ({ showOnHero: false }) },
    internals: {
      Router: { getCurrent: () => "home" },
      TmdbSettingsStore: {
        get: () => ({ language: "en", useBasicInfo: true, useArtwork: true, useDetails: true })
      },
      metaRepository: {
        getMetaFromAllAddons: (_type, id) => {
          calls.metaIds.push(id);
          return metaPromise;
        }
      },
      mdbListRepository: {
        getRatingsForMeta: () => mdbPromise.then((rating) => ({ ratings: { imdb: rating } })),
        getImdbRatingForItem: () => mdbPromise.then((rating) => rating)
      },
      shouldPreserveHomeRuntimeText: (value) => Boolean(value),
      firstNonEmpty: (...values) =>
        values.find((value) => value != null && String(value).trim() !== "") || "",
      resolveImdbRating: (meta) => meta?.imdbRating ?? null,
      parseRuntimeMinutes: (value) => Number(value) || 0,
      normalizeCollectionFolderItem: () => null,
      withTimeout: (promise) => promise,
      fetchModernHeroTmdbEnrichment: () => Promise.resolve(null),
      buildHeroIdentity: (value) => `${value?.id || ""}|${value?.type || ""}`,
      normalizeHomeRowItem: (_row, item) => item,
      shouldEnrichModernHero: (value) => !value.heroMetaEnriched,
      buildModernHeroPresentation: (item) => ({
        backdrop: item.background || "",
        logo: item.logo || ""
      }),
      preloadHeroLogo: (src) => {
        calls.logos.push(src);
        return Promise.resolve(true);
      },
      heroArtworkBackground: () => ({
        load: (src, decoded) => {
          calls.artwork.push({ src, decoded });
          return Promise.resolve(null);
        }
      })
    }
  });
  context.globalThis = context;
  vm.runInContext(
    `${methodSource.replace(/^export /gm, "")}\nglobalThis.createMethods = createHomeScreenMethods11;`,
    context
  );
  const screen = {
    ...context.createMethods(),
    homeLoadToken: 1,
    heroFocusToken: 3,
    heroBackdropSettlePromise: settlePromise,
    heroCandidates: [hero],
    heroItem: hero,
    rows: [{ result: { data: { items: [] } } }],
    lastModernHeroDirection: "right",
    applyHeroToDom() {},
    mergeHeroIntoCatalogState(id, merged) {
      this.rows[0].result.data.items = this.rows[0].result.data.items.map((item) =>
        item.id === id ? { ...item, ...merged } : item
      );
    }
  };
  return {
    screen,
    calls,
    resolveMeta: (value) => resolveMeta(value),
    resolveMdb: (value) => resolveMdb(value),
    resolveSettle: () => resolveSettle()
  };
}

test("moving left enriches and warms the previous title palette and logo ahead of the next", async () => {
  const harness = createWarmHarness();
  const tmdbBackdrop = "https://image.tmdb.org/t/p/original/tt1.jpg";
  harness.screen.lastModernHeroDirection = "left";
  harness.screen.rows[0].result.data.items = [
    { id: "tt1", type: "movie", heroMetaEnriched: false },
    { id: "tt2", type: "movie", heroMetaEnriched: true },
    { id: "tt3", type: "movie", heroMetaEnriched: false }
  ];

  const run = harness.screen.preloadAdjacentHero({ dataset: { rowIndex: "0", itemIndex: "1" } });
  assert.deepEqual(harness.calls.metaIds, ["tt1"]);
  harness.resolveMeta({ status: "success", data: { background: tmdbBackdrop, logo: "tt1-logo" } });
  harness.resolveMdb(7.9);
  await run;
  await flush();

  assert.equal(harness.calls.artwork.length, 0, "waits for active backdrop crossfade to settle");
  harness.resolveSettle();
  await flush();

  assert.deepEqual(harness.calls.logos, ["tt1-logo"]);
  assert.deepEqual(harness.calls.artwork, [{ src: tmdbBackdrop, decoded: null }]);
});

test("already-enriched adjacent item warms logo and skips full-size non-TMDB palette downloads", async () => {
  const harness = createWarmHarness();
  harness.screen.lastModernHeroDirection = "right";
  harness.screen.rows[0].result.data.items = [
    { id: "tt1", type: "movie", heroMetaEnriched: false },
    { id: "tt2", type: "movie", heroMetaEnriched: true },
    {
      id: "tt3",
      type: "movie",
      heroMetaEnriched: true,
      background: "https://cdn.example.com/full.jpg",
      logo: "tt3-logo"
    }
  ];

  void harness.screen.preloadAdjacentHero({ dataset: { rowIndex: "0", itemIndex: "1" } });
  assert.deepEqual(
    harness.calls.metaIds,
    ["tt1"],
    "still enriches the uncached opposite side once"
  );
  await flush();
  assert.equal(harness.calls.logos.length, 0, "still defers until crossfade settles");

  harness.resolveSettle();
  await flush();
  assert.deepEqual(harness.calls.logos, ["tt3-logo"]);
  assert.equal(harness.calls.artwork.length, 0, "does not download non-TMDB full-size backdrop");
});

test("adjacent media warming cancels if focus changes before the active crossfade settles", async () => {
  const harness = createWarmHarness();
  harness.screen.rows[0].result.data.items = [
    { id: "tt1", type: "movie", heroMetaEnriched: true },
    {
      id: "tt2",
      type: "movie",
      heroMetaEnriched: true,
      background: "https://image.tmdb.org/t/p/w1280/tt2.jpg",
      logo: "tt2-logo"
    }
  ];

  await harness.screen.preloadAdjacentHero({ dataset: { rowIndex: "0", itemIndex: "0" } });
  harness.screen.heroFocusToken = 4;
  harness.resolveSettle();
  await flush();

  assert.equal(harness.calls.logos.length, 0);
  assert.equal(harness.calls.artwork.length, 0);
});
