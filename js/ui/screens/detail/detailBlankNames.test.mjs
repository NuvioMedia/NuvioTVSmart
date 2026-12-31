import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.HTMLElement ||= class {};
const classList = { add() {}, remove() {}, contains: () => false };
const node = () => ({ dataset: {}, style: { setProperty() {} }, classList });
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = {
  documentElement: node(),
  body: node(),
  addEventListener() {},
  createElement: node,
  querySelector: () => null,
  getElementById: () => null
};
const { MetaDetailsScreen } = await import("./metaDetailsScreen.js");
const { extractCast } =
  await import("./metaDetailsScreenHelpers-03-meta-with-route-external-ids.js");

/** The line under the buttons, such as "Director: Eve Example"; empty when it is not drawn. */
function creditLine(type, credits) {
  const meta = { id: "tt1", type, name: "A Title", ...credits };
  const screen = Object.assign(Object.create(MetaDetailsScreen), {
    params: { itemType: type },
    meta,
    episodes: [],
    renderExternalRatingsRow: () => "",
    renderRatingButton: () => "",
    renderResumeIndicator: () => "",
    renderHeroMetaRows: () => "",
    getActiveResumeProgress: () => null
  });
  const html =
    type === "series" ? screen.renderSeriesHeroMarkup(meta) : screen.renderMovieHeroMarkup(meta);
  return html.match(/<p class="series-detail-support">(.*?)<\/p>/)?.[1] ?? "";
}

test("the credit line is not drawn without a name", () => {
  assert.equal(creditLine("series", { director: [], writer: [] }), "");
  assert.equal(creditLine("series", { director: [" "], writer: "" }), "");
  assert.equal(creditLine("movie", { director: [" "] }), "");
});

test("a blank name gives way to the next one", () => {
  assert.equal(creditLine("movie", { director: ["", "Eve Example"] }), "Director: Eve Example");
  assert.equal(
    creditLine("series", { director: [" "], writer: ["Finn Sample"] }),
    "Writer: Finn Sample"
  );
});

test("the first two names are shown, and a creator sent as text is the creator", () => {
  assert.equal(creditLine("movie", { director: ["Eve", "Bo", "Cy"] }), "Director: Eve, Bo");
  assert.equal(creditLine("series", { director: "Eve Example" }), "Creator: Eve Example");
});

test("a blank name in the cast gets no card and does not hide the TMDB cast", () => {
  const names = (meta) => extractCast(meta).map((entry) => entry.name);
  assert.deepEqual(names({ cast: ["", " ", "Ann"] }), ["Ann"]);
  assert.deepEqual(names({ cast: [" "], credits: { cast: [{ name: "Ann" }] } }), ["Ann"]);
});
