import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { MdbListSettingsStore } = await import("../../../data/local/mdbListSettingsStore.js");
const { mdbListRepository } = await import("../../../data/repository/mdbListRepository.js");
const { Router } = await import("../../navigation/routerState.js");
const { ensureHeroMdbListRatings } = await import("./homeHeroMdbListLoad.js");

test("the ratings of a Classic hero title stay out of the rows, the Modern ones are merged", async (t) => {
  const ratings = { imdb: 8 };
  t.mock.method(MdbListSettingsStore, "get", () => ({
    enabled: true,
    showOnHero: true,
    apiKey: "key"
  }));
  t.mock.method(mdbListRepository, "getRatingsForMeta", async () => ({ ratings }));
  Router.getCurrent = () => "home";
  const load = async (layoutMode) => {
    const merged = [];
    const screen = {
      layoutMode,
      heroItem: { id: "tt1", name: "Localized" },
      heroCandidates: [{ id: "tt1", name: "Original" }, { id: "tt2" }],
      applyHeroToDom() {},
      mergeHeroIntoCatalogState: (id) => merged.push(id)
    };
    await ensureHeroMdbListRatings.call(screen);
    assert.equal(screen.heroItem.mdbListRatings, ratings);
    return { merged, candidates: screen.heroCandidates };
  };
  const classic = await load("classic");
  assert.deepEqual(classic.merged, []);
  assert.deepEqual(classic.candidates, [
    { id: "tt1", name: "Original", mdbListRatings: ratings },
    { id: "tt2" }
  ]);
  assert.deepEqual((await load("modern")).merged, ["tt1"]);
});

test("ratings keep the age rating and language in every order of arrival", async (t) => {
  const ratings = { imdb: 8 };
  let release;
  t.mock.method(MdbListSettingsStore, "get", () => ({
    enabled: true,
    showOnHero: true,
    apiKey: "key"
  }));
  t.mock.method(
    mdbListRepository,
    "getRatingsForMeta",
    () => new Promise((resolve) => (release = () => resolve({ ratings })))
  );
  Router.getCurrent = () => "home";
  for (const heroSource of [undefined, "continueWatching"]) {
    const merged = [];
    const screen = {
      layoutMode: "modern",
      heroItem: { id: "tt1", heroSource },
      continueWatchingDisplay: [{ id: "tt1", ageRating: "16" }, { id: "tt2" }],
      applyHeroToDom() {},
      mergeHeroIntoCatalogState: (_id, hero) => merged.push(hero)
    };
    // The metadata lands while the ratings are still loading.
    const first = ensureHeroMdbListRatings.call(screen);
    screen.heroItem = { ...screen.heroItem, ageRating: "16", language: "it" };
    release();
    await first;
    assert.deepEqual(screen.heroItem, {
      id: "tt1",
      heroSource,
      ageRating: "16",
      language: "it",
      mdbListRatings: ratings
    });
    if (heroSource) {
      assert.deepEqual(screen.continueWatchingDisplay, [
        { id: "tt1", ageRating: "16", mdbListRatings: ratings },
        { id: "tt2" }
      ]);
    } else {
      assert.equal(merged[0].language, "it");
    }
    // The metadata lands after the ratings and replaces the hero.
    screen.heroItem = { id: "tt1", heroSource, ageRating: "18", language: "en" };
    ensureHeroMdbListRatings.call(screen);
    assert.equal(screen.heroItem.mdbListRatings, ratings);
    assert.equal(screen.heroItem.ageRating, "18");
    // The focus moves on, then back, before the answer.
    screen.heroItem = { id: "tt2", heroSource };
    const late = ensureHeroMdbListRatings.call(screen);
    const releaseLate = release;
    screen.heroItem = { id: "tt3", heroSource, language: "fr" };
    releaseLate();
    await late;
    assert.deepEqual(screen.heroItem, { id: "tt3", heroSource, language: "fr" });
  }
});
