import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildOrderedHomeCatalogItems } from "../../../core/addons/homeCatalogs.js";

const source = (await readFile(new URL("./settingsLayoutActions.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

test("Hero Catalogs lists the installed rows by name, in Home order", async () => {
  const prefs = {
    order: [
      "gone_movie_old",
      "collection_c12",
      "demo_movie_top",
      "demo_series_list.42",
      "demo_movie_off"
    ],
    disabled: ["https://demo_movie_off_Hidden", "collection_off"],
    customTitles: { demo_movie_top: "Movie Night" }
  };
  const addons = [
    {
      id: "demo",
      baseUrl: "https://demo",
      displayName: "Demo",
      catalogs: [
        { id: "list.42", apiType: "series", name: "Weekly Series" },
        { id: "top", apiType: "movie", name: "Top" },
        { id: "off", apiType: "movie", name: "Hidden" }
      ]
    },
    {
      id: "media-server-1",
      baseUrl: "nuvio-server://1",
      displayName: "Server",
      catalogs: [{ id: "lib", apiType: "movie", name: "Server Movies" }]
    }
  ];
  const requests = [];
  const saved = [];
  let dialog = null;
  const internals = {
    HomeCatalogStore: { get: () => prefs },
    LayoutPreferences: { get: () => ({}), set: (value) => saved.push(value) },
    addonRepository: {
      getInstalledAddons: async (options) => {
        requests.push(options);
        return addons;
      }
    },
    HOME_LAYOUT_OPTIONS: [],
    t: (key) => key
  };
  const register = new Function(
    "internals",
    "buildOrderedHomeCatalogItems",
    "CollectionsStore",
    `${source}\nreturn registerLayoutActions;`
  )(internals, buildOrderedHomeCatalogItems, {
    get: () => [
      { id: "c12", title: "Short Films", folders: [{}] },
      { id: "off", title: "Hidden Collection", folders: [{}] }
    ]
  });
  const screen = { actionMap: new Map(), openMultiChoiceDialog: (value) => (dialog = value) };
  register.call(screen, { layout: { heroCatalogKeys: ["demo_movie_top"] } });
  await screen.actionMap.get("layout:heroCatalogs")();

  assert.deepEqual(dialog.options, [
    { id: "collection_c12", label: "Short Films" },
    { id: "demo_movie_top", label: "Movie Night" },
    { id: "demo_series_list.42", label: "Weekly Series" },
    { id: "demo_movie_off", label: "Hidden" },
    { id: "media-server-1_movie_lib", label: "Server Movies" }
  ]);
  assert.deepEqual(dialog.selectedIds, ["demo_movie_top"]);
  // The picker never waits for a manifest download.
  assert.deepEqual(requests, [{ includeMediaServers: true, cacheOnly: true }]);
  dialog.onToggle(["demo_series_list.42"]);
  assert.deepEqual(saved, [{ heroCatalogKeys: ["demo_series_list.42"] }]);
});
