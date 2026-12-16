import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  LIBRARY_STATUS_ORDER,
  libraryStatusTitleKey
} from "../core/tracking/libraryStatus.js";

const read = (path) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const keysIn = (xml) =>
  new Set([...xml.matchAll(/<string name="([^"]+)"/g)].map((match) => match[1]));

test("library status labels exist in English and Romanian strings", () => {
  const required = [
    ...LIBRARY_STATUS_ORDER.map((status) => libraryStatusTitleKey(status)),
    "library_added_to_status"
  ];
  const english = keysIn(read("res/values/strings.xml"));
  const romanian = keysIn(read("res/values-ro/strings.xml"));
  for (const key of required) {
    assert.ok(english.has(key), `values/strings.xml is missing ${key}`);
    assert.ok(romanian.has(key), `values-ro/strings.xml is missing ${key}`);
  }
});
