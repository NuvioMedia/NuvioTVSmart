import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const keysIn = (xml) =>
  new Set([...xml.matchAll(/<string name="([^"]+)"/g)].map((match) => match[1]));

const screens = {
  "js/ui/screens/plugin/catalogOrderScreen.js": [
    "catalog_order_title",
    "catalog_order_subtitle",
    "catalog_order_empty",
    "catalog_order_disabled_on_home",
    "catalog_order_enable",
    "catalog_order_disable",
    "common.done",
    "common.loading"
  ],
  "js/ui/screens/detail/metaDetailsScreenMethods-09-render-series-insight-section.js": [
    "detail.noCast"
  ],
  "js/ui/screens/collection/folderDetailScreenMethods-01-get-route-state-key.js": [
    "folder_detail_not_found"
  ],
  "js/ui/screens/collection/folderDetailScreenMethods-03-render.js": [
    "collections_tab_all",
    "collections_tab_combined",
    "action_load_more"
  ]
};

const hardCoded = [
  ">Reorder Home Catalogs<",
  ">This controls catalog row order on Home (Classic + Modern + Grid).<",
  ">No home catalogs available yet.<",
  ">Disabled on Home<",
  '"Enable" : "Disable"',
  ">Done<",
  ">Loading...<",
  ">No cast information.<",
  ">Collection folder not found.<"
];

test("these screens no longer render hard-coded English", () => {
  for (const path of Object.keys(screens)) {
    const source = read(path);
    for (const text of hardCoded) {
      assert.equal(source.includes(text), false, `${path} still contains ${text}`);
    }
  }
});

test("every key these screens use exists in English and Romanian", () => {
  const english = keysIn(read("res/values/strings.xml"));
  const romanian = keysIn(read("res/values-ro/strings.xml"));
  for (const [path, keys] of Object.entries(screens)) {
    const source = read(path);
    for (const key of keys) {
      assert.ok(source.includes(`"${key}"`), `${path} does not use ${key}`);
      assert.ok(english.has(key), `values/strings.xml is missing ${key}`);
      assert.ok(romanian.has(key), `values-ro/strings.xml is missing ${key}`);
    }
  }
});

test("a text looked up without a fallback exists, so no raw key reaches the screen", () => {
  const known = keysIn(read("res/values/strings.xml"));
  const source = read("js/i18n/index.js");
  const aliases = new Set(
    [...source.matchAll(/^\s+"?([\w.]+)"?:\s*"([\w.]+)",?$/gm)]
      .filter((match) => known.has(match[2]))
      .map((match) => match[1])
  );
  const missing = fs
    .readdirSync(new URL("../../js", import.meta.url), { recursive: true })
    .filter((file) => file.endsWith(".js"))
    .flatMap((file) =>
      [...read(`js/${file}`).matchAll(/(?<![\w.])(?:t|I18n\.t)\(\s*"([\w.]+)"\s*\)/g)]
        .filter(([, key]) => !known.has(key) && !aliases.has(key))
        .map(([, key]) => `${file}: ${key}`)
    );
  assert.deepEqual(missing, []);
});
