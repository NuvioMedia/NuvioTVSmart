import assert from "node:assert/strict";
import { test } from "node:test";

const { watchedItemsShareIdentity, watchedItemIdentityValues } =
  await import("./watchedIdentity.js");

// Opening a title compares every watch-progress item against the title several
// times (resume lookup, preferred season, episode state). On the LG webOS 3 TV
// (Chromium 38) building a RegExp per comparison made that ~700 ms per open.
test("comparing identities builds no RegExp per call", () => {
  const NativeRegExp = globalThis.RegExp;
  let built = 0;
  globalThis.RegExp = function CountingRegExp(...args) {
    built += 1;
    return new NativeRegExp(...args);
  };
  try {
    const item = {
      contentId: "tt0944947",
      contentType: "series",
      tmdbId: 1399,
      traktId: 1390,
      season: 1,
      episode: 2
    };
    for (let index = 0; index < 50; index += 1) {
      watchedItemsShareIdentity(item, { contentId: "tt0944947" });
      watchedItemIdentityValues(item);
    }
  } finally {
    globalThis.RegExp = NativeRegExp;
  }
  assert.equal(built, 0);
});

test("prefixed ids still match whatever case or prefix they carry", () => {
  assert.equal(
    watchedItemsShareIdentity({ tmdbId: "TMDB:1399" }, { contentId: "tmdb:1399" }),
    true
  );
  assert.equal(watchedItemsShareIdentity({ tmdbId: 1399 }, { contentId: "TMDB:1399" }), true);
  assert.equal(watchedItemsShareIdentity({ traktId: "trakt:77" }, { ids: { trakt: 77 } }), true);
  assert.equal(watchedItemsShareIdentity({ tvdbId: 5 }, { contentId: "tvdb:5" }), true);
  assert.equal(
    watchedItemsShareIdentity({ mdblistId: "x1" }, { ids: { mdblist: "MDBLIST:x1" } }),
    true
  );
  assert.equal(watchedItemsShareIdentity({ imdbId: "imdb:tt1" }, { contentId: "tt1" }), true);
  assert.equal(watchedItemsShareIdentity({ contentId: "TT1" }, { contentId: "tt1" }), true);
  assert.equal(
    watchedItemsShareIdentity({ slug: "the-show" }, { ids: { slug: "the-show" } }),
    true
  );
  assert.equal(watchedItemsShareIdentity({ tmdbId: 1399 }, { contentId: "tmdb:1400" }), false);
  assert.equal(watchedItemsShareIdentity({}, {}), false);
});

test("identity values keep the original and the lowercase form", () => {
  assert.deepEqual(
    Array.from(watchedItemIdentityValues({ contentId: "TT1", tmdbId: "TMDB:9" })).sort(),
    ["TT1", "tmdb:9", "tt1"].sort()
  );
});
