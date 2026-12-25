import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (
  await readFile(
    new URL("./folderDetailScreenMethods-04-load-more-follow-layout-row.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

const addonMeta = {
  name: "Addon title",
  description: "Addon text",
  background: "addon-bg",
  logo: "addon-logo",
  imdbRating: 7,
  runtime: "120 min"
};

function setup({ tmdb = null, useArtwork = true, external = true, meta = addonMeta } = {}) {
  const calls = [];
  const HomeScreen = {
    async fetchHeroMetadata(_hero, _type, options) {
      calls.push(options);
      return [null, meta ? { status: "success", data: meta } : { status: "error" }];
    },
    mergeHeroIntoCatalogState() {
      calls.push("rows");
    },
    enrichCurrentHeroAsync: (_hero, _token, options) => calls.push(options)
  };
  const screen = new Function(
    "internals",
    "registerHomeDomNodes",
    "fetchModernHeroTmdbEnrichment",
    `${source}\nreturn createFolderDetailScreenMethods04();`
  )(
    {
      HomeScreen,
      TmdbSettingsStore: { get: () => ({ useArtwork }) },
      LayoutPreferences: { get: () => ({ preferExternalMetaAddonDetail: external }) }
    },
    () => {},
    async () => tmdb
  );
  return { screen, calls };
}

const hero = { id: "tt1", logo: "" };
const focused = { focused: true };

test("a folder title found on TMDB does not ask the addons", async () => {
  const tmdb = { description: "TMDB text" };
  const { screen, calls } = setup({ tmdb });
  assert.deepEqual(await screen.fetchHeroMetadata(hero, "movie", focused), [tmdb, null]);
  assert.deepEqual(calls, []);
});

test("a folder title missing on TMDB takes the addon fields Android copies", async () => {
  const { screen, calls } = setup();
  const [tmdb, result] = await screen.fetchHeroMetadata(hero, "movie", focused);
  assert.equal(tmdb, null);
  assert.deepEqual(calls, [{ focused: true, tmdb: false }]);
  assert.equal(result.data.localizedName, "Addon title");
  assert.equal(result.data.description, "Addon text");
  assert.equal(result.data.imdbRating, 7);
  assert.equal("runtime" in result.data, false);

  const off = setup({ external: false });
  assert.deepEqual(await off.screen.fetchHeroMetadata(hero, "movie", focused), [null, null]);
  assert.deepEqual(off.calls, []);
});

test("with TMDB artwork off the addon only gives the missing artwork", async () => {
  const tmdb = { description: "TMDB text" };
  const { screen, calls } = setup({ tmdb, useArtwork: false });
  const [, result] = await screen.fetchHeroMetadata(hero, "movie");
  assert.deepEqual(result.data, { background: "addon-bg", logo: "addon-logo" });
  assert.deepEqual(await screen.fetchHeroMetadata({ ...hero, logo: "own" }, "movie"), [tmdb, null]);
  assert.equal(calls.length, 1);
});

test("a failed addon settles the focused title but leaves a preloaded one to its focus", async () => {
  const { screen } = setup({ meta: null });
  assert.deepEqual(await screen.fetchHeroMetadata(hero, "movie", focused), [
    null,
    { status: "success", data: {} }
  ]);
  assert.deepEqual(await screen.fetchHeroMetadata(hero, "movie"), [null, null]);
});

test("enriched details reach the folder tabs, so a redraw keeps them", () => {
  const { screen, calls } = setup();
  screen.tabs = [{ items: [{ id: "tt1" }, { id: "tt2" }] }];
  screen.mergeHeroIntoCatalogState("tt2", { heroMetaEnriched: true });
  assert.deepEqual(calls, ["rows"]);
  assert.deepEqual(screen.tabs[0].items, [{ id: "tt1" }, { id: "tt2", heroMetaEnriched: true }]);
});

test("the focused folder title is enriched once, on the folder route", async () => {
  const { screen, calls } = setup();
  screen.useHomeFollowLayout = true;
  await screen.enrichCurrentHeroAsync({ ...hero, heroMetaEnriched: true }, 1);
  await screen.enrichCurrentHeroAsync(hero, 1, { deferCommit: true });
  assert.deepEqual(calls, [{ deferCommit: true, routeName: "folderDetail" }]);
});
