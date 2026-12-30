import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { HOME_MAX_ITEMS_PER_ROW_DEFAULT } from "../home/homeConstants.js";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const source = strip(
  await readFile(new URL("./folderDetailScreenMethods-03-render.js", import.meta.url), "utf8")
);

function setup({ mounted = false, loading = true, cardSurvives = true } = {}) {
  const calls = [];
  const HomeScreen = new Proxy(
    {},
    {
      get: (_target, name) =>
        function () {
          calls.push(name);
          if (name === "getCurrentFocusedNode") return this.card;
          return name === "captureCurrentContentFocusState" ? {} : true;
        }
    }
  );
  const known = {
    HomeScreen,
    ScreenUtils: { routeEnterClass: () => "", indexFocusables() {} },
    buildFolderSourceRows: (tabs) => tabs.map((tab) => ({ homeCatalogKey: tab.key })),
    renderModernHomeLayout: ({ rows, mountedRowMarkups, rowItemLimit }) => {
      calls.push(`${rowItemLimit} cards per row`);
      calls.push(mountedRowMarkups ? "skip mounted rows" : "all rows");
      return {
        rowMarkups: new Map(
          rows.map((row) => [row.homeCatalogKey, screen.markups[row.homeCatalogKey]])
        )
      };
    },
    escapeHtml: String
  };
  const internals = new Proxy(known, { get: (target, key) => target[key] || (() => "") });
  const updateHomeDom = (_container, _markup, { incremental }) => {
    calls.push(incremental ? "patch" : "mount");
    screen.card.isConnected = cardSurvives;
  };
  const api = new Function(
    "internals",
    "hasMountedHomeDom",
    "updateHomeDom",
    "HOME_MAX_ITEMS_PER_ROW_DEFAULT",
    "HOME_ROW_PARKED_CLASS",
    "renderLegacyCatalogRowsMarkup",
    "syncClassicFocusGradient",
    "homeBackgroundMode",
    "homeBackgroundClass",
    "syncHomeArtworkBackground",
    `${source}\nreturn createFolderDetailScreenMethods03();`
  )(
    internals,
    () => mounted,
    updateHomeDom,
    HOME_MAX_ITEMS_PER_ROW_DEFAULT,
    "home-row-parked",
    () => {},
    () => {},
    () => "NORMAL",
    () => "",
    () => {}
  );
  const row = { offsetTop: 100 };
  const screen = Object.assign(api, {
    layoutMode: "modern",
    markups: { a: "A", b: "B" },
    renderedRowMarkups: mounted ? new Map([["a", "A"]]) : null,
    tabs: [
      { key: "a", loading: false },
      { key: "b", loading }
    ],
    card: { isConnected: true, classList: { contains: () => true }, closest: () => row },
    homeRowWindow: { ensureRowKeysReady: (keys) => calls.push(`measure ${keys}`) },
    container: {
      querySelector: () => null,
      set innerHTML(_markup) {
        calls.push("replace page");
      }
    },
    restoreFocus: () => calls.push("restoreFocus"),
    setupModernTrackScrollPagination() {}
  });
  screen.renderFollowLayout();
  return calls;
}

test("a source that lands patches the mounted folder page and leaves focus and camera alone", () => {
  const calls = setup({ mounted: true });
  assert.ok(calls.includes("skip mounted rows"));
  assert.ok(calls.includes("patch"));
  assert.ok(calls.includes("measure b"), "only the changed row is laid out again");
  for (const name of ["replace page", "cancelModernCameraFollow", "restoreFocusState"]) {
    assert.equal(calls.includes(name), false, name);
  }
});

test("focus is restored when the focused card did not survive the update", () => {
  const calls = setup({ mounted: true, cardSurvives: false });
  assert.ok(calls.includes("cancelModernCameraFollow"));
  assert.ok(calls.includes("restoreFocusState"));
});

test("only a folder that still loads sources keeps the copy used for patching", () => {
  assert.ok(setup({ loading: true }).includes("mount"));
  assert.ok(setup({ loading: false }).includes("replace page"));
});

test("a Modern folder row starts with as many cards as a Home row", () => {
  assert.ok(setup().includes(`${HOME_MAX_ITEMS_PER_ROW_DEFAULT} cards per row`));
});
