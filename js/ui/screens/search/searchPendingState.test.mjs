import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const load = async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8"));
// Anything a test does not name is a function that does nothing.
const internalsWith = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => {}) });

const methods01 = await load("./searchScreenMethods-01-get-route-state-key.js");
const methods02 = await load("./searchScreenMethods-02-load-discover-rows.js");

function createScreen(searchRows) {
  const internals = internalsWith({
    renderLoadingIndicator: () => "<loader>",
    escapeHtml: String,
    t: (_key, _params, fallback) => fallback,
    Router: { getCurrent: () => "search" }
  });
  const make = (code, name) => new Function("internals", `${code}\nreturn ${name}();`)(internals);
  const empty = { outerHTML: "" };
  const screen = Object.assign(
    {},
    make(methods01, "createSearchScreenMethods01"),
    make(methods02, "createSearchScreenMethods02"),
    {
      searchRows,
      mode: "search",
      query: "abc",
      rows: [],
      loadToken: 1,
      container: { querySelector: () => empty },
      refreshWatchedTitleIds: async () => {},
      updateResultsView() {}
    }
  );
  return { screen, empty };
}

test("a pending search shows a loader and only an answered one says No Results", async () => {
  let answer;
  const { screen, empty } = createScreen(() => new Promise((resolve) => (answer = resolve)));
  const done = screen.reloadRows();
  assert.match(empty.outerHTML, /<loader>/);
  assert.doesNotMatch(screen.renderRows(), /No Results/);
  answer([]);
  await done;
  assert.match(screen.renderRows(), /No Results/);
});

test("a failed search does not stay pending", async () => {
  const { screen } = createScreen(async () => {
    throw new Error("offline");
  });
  await assert.rejects(screen.reloadRows());
  assert.equal(screen.isSearchPending(), false);
});
