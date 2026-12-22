import test from "node:test";
import assert from "node:assert/strict";

import { catalogRequiredExtraDefaults, catalogShouldShowOnHome } from "./homeCatalogs.js";

test("hides catalogs that need a required extra to be requested", () => {
  assert.equal(
    catalogShouldShowOnHome({
      extra: [{ name: "genre", isRequired: true, options: ["None"] }]
    }),
    false,
    "AIOStreams/AIOMetadata discover-only catalogs must stay off Home"
  );
  assert.equal(
    catalogShouldShowOnHome({
      extra: [{ name: "genre", isRequired: true, options: ["None"] }],
      showInHome: true,
      hasExplicitShowInHome: true
    }),
    true,
    "an explicit showInHome=true wins, as on Android TV"
  );
  assert.equal(
    catalogShouldShowOnHome({
      extra: [{ name: "search", isRequired: true }]
    }),
    false
  );
});

test("a required extra with a manifest default is requested with it", () => {
  const catalog = {
    extra: [
      { name: "genre", isRequired: true, defaultValue: "Action" },
      { name: "sort", isRequired: false, defaultValue: "new" }
    ]
  };
  assert.equal(catalogShouldShowOnHome(catalog), true);
  assert.deepEqual(catalogRequiredExtraDefaults(catalog), { genre: "Action" });
  assert.deepEqual(
    catalogRequiredExtraDefaults({
      extra: [{ name: "genre", defaultValue: "Drama" }],
      extraRequired: ["Genre"]
    }),
    { genre: "Drama" },
    "the short form takes the default of the full form"
  );
});

test("short-form required extras and search or skip defaults keep a catalog off Home", () => {
  assert.equal(catalogShouldShowOnHome({ extra: [], extraRequired: ["genre"] }), false);
  for (const name of ["search", "skip"]) {
    const catalog = { extra: [{ name, isRequired: true, defaultValue: "1" }] };
    assert.equal(catalogShouldShowOnHome(catalog), false);
    assert.deepEqual(catalogRequiredExtraDefaults(catalog), {});
  }
  assert.equal(
    catalogShouldShowOnHome({
      extra: [],
      extraRequired: ["search"],
      showInHome: true,
      hasExplicitShowInHome: true
    }),
    false
  );
});

test("keeps catalogs that can be requested without params", () => {
  assert.equal(
    catalogShouldShowOnHome({
      extra: [{ name: "skip", isRequired: false }]
    }),
    true,
    "catalogs without an explicit showInHome keep the Android default"
  );
  assert.equal(
    catalogShouldShowOnHome({
      extra: [{ name: "skip", isRequired: false }],
      showInHome: true,
      hasExplicitShowInHome: true
    }),
    true
  );
  assert.equal(
    catalogShouldShowOnHome({
      extra: [{ name: "skip", isRequired: false }],
      showInHome: false,
      hasExplicitShowInHome: true
    }),
    false,
    "an explicit showInHome=false is still respected"
  );
});
