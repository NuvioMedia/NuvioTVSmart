import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const {
  refreshLibraryBadgeIndex,
  isItemInLibrary,
  invalidateLibraryBadgeIndex
} = await import("./libraryBadgeIndex.js");
const { libraryRepository } = await import("../../data/repository/libraryRepository.js");

test("library badge excludes Simkl dropped titles and matches anime aliases", async () => {
  const originalSource = libraryRepository.getSourceMode;
  const originalItems = libraryRepository.getItems;
  libraryRepository.getSourceMode = async () => "simkl";
  libraryRepository.getItems = async () => [
    {
      id: "tt1",
      type: "movie",
      listKeys: ["simkl:status:plantowatch"],
      externalIds: { imdb: "tt1", tmdb: 10 }
    },
    {
      id: "tt2",
      type: "series",
      listKeys: ["simkl:status:dropped"],
      externalIds: { imdb: "tt2", mal: 55 }
    },
    {
      id: "tt3",
      type: "series",
      listKeys: ["simkl:status:watching"],
      externalIds: { imdb: "tt3", mal: 77, kitsu: 88, anilist: 99 }
    }
  ];
  try {
    assert.equal(await refreshLibraryBadgeIndex({ force: true }), true);
    assert.equal(isItemInLibrary({ id: "tt1", type: "movie" }), true);
    assert.equal(isItemInLibrary({ id: "tt2", type: "series" }), false, "dropped title hidden");
    assert.equal(isItemInLibrary({ id: "mal:55", type: "series" }), false);
    assert.equal(isItemInLibrary({ id: "kitsu:88", type: "series" }), true, "Kitsu alias matched");
    assert.equal(isItemInLibrary({ id: "mal:77", type: "series" }), true, "MAL alias matched");
    assert.equal(isItemInLibrary({ id: "anilist:99", type: "series" }), true, "AniList alias matched");

    invalidateLibraryBadgeIndex();
    assert.equal(storage.has("libraryBadgeIndex"), false);
    assert.equal(isItemInLibrary({ id: "tt1", type: "movie" }), false);
  } finally {
    libraryRepository.getSourceMode = originalSource;
    libraryRepository.getItems = originalItems;
  }
});
