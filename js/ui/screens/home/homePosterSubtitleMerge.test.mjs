import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { createHomeScreenMethods11 } =
  await import("./homeScreenMethods-11-enrich-current-hero-async.js");
const { mdbListRepository } = await import("./homeScreenContext.js");

const ownerDocument = { importNode: (node) => ({ text: node.textContent }) };

function yearLine(textContent) {
  return {
    nodeType: 1,
    textContent,
    ownerDocument,
    classList: { contains: () => false },
    getAttribute: () => null
  };
}

function poster(itemId, ...years) {
  const lines = years.map(yearLine);
  return {
    dataset: { itemId },
    querySelectorAll: () => lines,
    years: () => lines.map((line) => line.textContent)
  };
}

function homeWith(cards) {
  const film = { id: "tt1", type: "movie", name: "Film", releaseInfo: "2017" };
  return {
    ...createHomeScreenMethods11(),
    layoutMode: "modern",
    container: { querySelectorAll: () => cards },
    heroCandidates: [],
    heroItem: film,
    rows: [{ result: { data: { items: [film, { ...film, id: "tt2" }] } } }],
    applyHeroToDom() {}
  };
}

const enrichWith = (home, data) =>
  home.enrichCurrentHeroAsync(home.heroItem, 0, {
    loadMetadata: async () => [null, { status: "success", data }]
  });

test.beforeEach((t) => {
  t.mock.method(mdbListRepository, "getImdbRatingForItem", async () => null);
});

test("the cards of a title name the year of its details as soon as the hero does", async () => {
  const cards = [poster("tt1", "2017", "2017"), poster("tt2", "2017"), poster("tt1", "2017")];
  const home = homeWith(cards);
  await enrichWith(home, { releaseInfo: "2018" });
  assert.equal(home.heroItem.releaseInfo, "2018");
  assert.deepEqual(
    cards.map((card) => card.years()),
    [["2018", "2018"], ["2017"], ["2018"]]
  );
});

test("details without a year leave the year of the list on the card", async () => {
  const card = poster("tt1", "2017");
  await enrichWith(homeWith([card]), { description: "Text" });
  assert.deepEqual(card.years(), ["2017"]);
});
