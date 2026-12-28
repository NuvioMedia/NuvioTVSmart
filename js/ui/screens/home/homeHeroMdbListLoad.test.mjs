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
