import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const { createMetaDetailsScreenMethods07 } =
  await import("./metaDetailsScreenMethods-07-merge-stream-items.js");

function credit(meta) {
  const screen = Object.assign(createMetaDetailsScreenMethods07(), {
    params: { itemType: "series" },
    getSeriesHeroPlayLabel: () => "Play",
    renderHeroSection: ({ creditLine, creditPrefix }) =>
      creditLine ? `${creditPrefix}: ${creditLine}` : ""
  });
  return screen.renderSeriesHeroMarkup({ type: "series", ...meta });
}

test("a series without creators or writers has no credit line, as on Android", () => {
  assert.equal(credit({ director: [], writer: [] }), "");
  assert.equal(credit({ writer: [] }), "");
  assert.equal(credit({}), "");
});

test("the credit names the creators first and the writers otherwise", () => {
  assert.match(credit({ director: ["Ann", "Bob"], writer: ["Cid"] }), /^(?!Writer).+: Ann, Bob$/);
  assert.match(credit({ director: [], writer: ["Cid"] }), /^Writer: Cid$/);
  assert.match(credit({ director: "Ann", writer: [] }), /^(?!Writer).+: Ann$/);
});
