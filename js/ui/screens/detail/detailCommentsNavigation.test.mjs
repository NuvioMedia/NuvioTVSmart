import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function loadMethods(file, factory, isSeries) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  return new Function("internals", `${source}\nreturn ${factory}();`)({
    isSeriesDetailMeta: () => isSeries
  });
}

const series = await loadMethods(
  "./metaDetailsScreenMethods-24-handle-series-dpad.js",
  "createMetaDetailsScreenMethods24",
  true
);
const movie = await loadMethods(
  "./metaDetailsScreenMethods-25-handle-movie-dpad.js",
  "createMetaDetailsScreenMethods25",
  false
);

/** Presses Down on a page with one item in each of the named lists; returns the list that gets the focus. */
function pressDown(api, from, names) {
  const list = (name) => (names.includes(name) ? [{ name, dataset: {} }] : []);
  const lists = {
    actions: list("actions"),
    seasons: [],
    episodes: list("episodes"),
    insightTabs: list("insightTabs"),
    castCards: list("castCards"),
    ratingSeasons: [],
    ratingChips: [],
    moreLikeCards: [],
    commentModes: list("commentModes"),
    commentCards: list("commentCards"),
    companyTracks: [],
    companyCards: [list("companyCards")]
  };
  let focused = null;
  const screen = Object.assign(Object.create(api), {
    meta: { id: "tt1" },
    container: {
      querySelector: (selector) => (selector === ".focusable.focused" ? lists[from][0] : null)
    },
    getDetailFocusLists: () => lists,
    getRememberedRailIndex: () => 0,
    getActivePreviewRailKey: () => "",
    getRememberedCompanyIndex: () => 0,
    focusInList: (items, index) => {
      focused = items[index]?.name || focused;
      return Boolean(items[index]);
    }
  });
  const event = { keyCode: 40, preventDefault() {} };
  if (api === series) screen.handleSeriesDpad(event);
  else screen.handleMovieDpad(event);
  return focused;
}

for (const [type, api, from] of [
  ["series", series, "episodes"],
  ["series", series, "insightTabs"],
  ["movie", movie, "actions"]
]) {
  test(`${type} without a cast: Down from ${from} stops at the comments`, () => {
    assert.equal(pressDown(api, from, [from, "commentCards", "companyCards"]), "commentCards");
    assert.equal(
      pressDown(api, from, [from, "commentModes", "commentCards", "companyCards"]),
      "commentModes"
    );
  });

  test(`${type}: Down from ${from} still goes to the cast first, and to the companies without comments`, () => {
    assert.equal(
      pressDown(api, from, [from, "castCards", "commentCards", "companyCards"]),
      "castCards"
    );
    assert.equal(pressDown(api, from, [from, "companyCards"]), "companyCards");
  });
}
