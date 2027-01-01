import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const { createMetaDetailsScreenMethods07 } =
  await import("./metaDetailsScreenMethods-07-merge-stream-items.js");

const credit = (meta) =>
  createMetaDetailsScreenMethods07().heroCreditLine({ type: "series", ...meta });

test("a title without directors or writers has no credit line, as on Android", () => {
  assert.equal(credit({ director: [], writer: [] }), "");
  assert.equal(credit({ director: [" "], writer: "" }), "");
  assert.equal(credit({}), "");
  assert.equal(credit({ type: "movie", director: [], writer: [] }), "");
});

test("directors come first, labelled by type, and writers otherwise", () => {
  const people = { director: ["Ann", "Bob", "Dee"], writer: ["Cid"] };
  assert.equal(credit(people), "Creator: Ann, Bob, Dee");
  assert.equal(credit({ ...people, type: "movie" }), "Director: Ann, Bob, Dee");
  assert.equal(credit({ director: [], writer: ["Cid"] }), "Writer: Cid");
  assert.equal(credit({ type: "movie", writer: ["Cid"] }), "Writer: Cid");
  assert.equal(credit({ director: "Ann", writer: [] }), "Creator: Ann");
});

test("names are read from every field Android accepts", () => {
  assert.equal(credit({ director: [{ name: "Ann" }, null] }), "Creator: Ann");
  assert.equal(credit({ writers: ["Cid"] }), "Writer: Cid");
  assert.equal(credit({ app_extras: { directors: [{ name: "Ann" }] } }), "Creator: Ann");
  assert.equal(credit({ app_extras: { writers: [{ name: "Cid" }] } }), "Writer: Cid");
});
