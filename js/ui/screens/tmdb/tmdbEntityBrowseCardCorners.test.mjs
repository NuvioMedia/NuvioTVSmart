import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { posterGridStyleFromLayout } = await import("../../components/posterGrid.js");

const source = (
  await readFile(
    new URL("./tmdbEntityBrowseScreenMethods-01-get-route-state-key.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
const methods = new Function(
  "internals",
  "posterGridStyleFromLayout",
  `${source}\nreturn createTmdbEntityBrowseScreenMethods01();`
)(
  {
    ScreenUtils: { indexFocusables() {}, setInitialFocus() {} },
    bindLogoContrast() {},
    escapeHtml: String,
    t: (_key, _values, text) => text
  },
  posterGridStyleFromLayout
);

test("the page hands the Corner Radius setting to its posters", () => {
  const container = { innerHTML: "", querySelector: () => null };
  const screen = Object.assign(Object.create(methods), {
    container,
    data: { rails: [] },
    layoutPrefs: { posterCardCornerRadiusDp: 4 },
    bindShellEvents() {}
  });
  screen.render();
  assert.match(
    container.innerHTML,
    /class="tmdb-entity-shell" style="[^"]*--home-poster-radius:8px"/
  );
});
