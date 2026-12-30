import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { HOME_COMPACT_CW_CARDS, selectCompactHomeRowKeys } = await import("./homeRowCompletion.js");

const load = async (name) =>
  (await readFile(new URL(name, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?;$/gm, "")
    .replace(/^export /gm, "");

const releaseSource = await load("./homeScreenMethods-04-get-hero-focus-delay.js");
const renderSource = await load("./homeScreenMethods-23-render.js");

const stubs = (values) =>
  new Proxy(values, { get: (target, key) => (key in target ? target[key] : () => undefined) });

function buildHome({ bootActive = false } = {}) {
  const events = [];
  let splashVisible = true;
  const guard = {
    isSplashVisible: () => splashVisible,
    isStartupSplashEnabled: () => true,
    isActive: () => bootActive,
    ready() {
      events.push("splash released");
      splashVisible = false;
    }
  };
  const internals = stubs({
    HOME_PERF_DEBUG: false,
    Router: { getCurrent: () => "home" },
    ScreenUtils: stubs({ routeEnterClass: () => "" }),
    partitionContinueWatchingRows: () => ({ main: [], upcoming: [] }),
    renderModernHomeLayout: () => ({
      markup: "cards",
      domMarkup: "cards",
      rowMarkups: new Map(),
      catalogSeeAllMap: new Map()
    })
  });
  const methods = new Function(
    "internals",
    "globalThis",
    "hasMountedHomeDom",
    "shouldRefreshHomeDomDerivedSetup",
    "updateHomeDom",
    "hasMarkedFirstHomePaint",
    "posterLabelsEnabledForLayout",
    "homeCardDepthRingStyle",
    "ensureHeroMdbListRatings",
    "syncClassicFocusGradient",
    "homeBackgroundMode",
    "syncHomeArtworkBackground",
    "HOME_COMPACT_CW_CARDS",
    "selectCompactHomeRowKeys",
    `${releaseSource}\n${renderSource}\nreturn { ...createHomeScreenMethods04(), render: createHomeScreenMethods23().render };`
  )(
    internals,
    { NuvioBootGuard: guard },
    () => false,
    () => false,
    (container, markup) => {
      events.push(markup.includes("cards") ? "cards drawn" : "empty Home drawn");
      return false;
    },
    () => true,
    () => true,
    () => "",
    async () => {},
    () => {},
    () => "NORMAL",
    () => {},
    HOME_COMPACT_CW_CARDS,
    selectCompactHomeRowKeys
  );
  const screen = stubs({
    layoutMode: "modern",
    layoutPrefs: {},
    rows: [],
    container: { querySelector: () => null },
    getFocusedPosterFlowConfig: () => ({}),
    isInitialHomeLoading: true,
    continueWatchingInitialResolved: true,
    homeStableGateReleased: false,
    homeCatalogsExpected: true,
    homeCompletedRowKeys: new Set(),
    releaseInitialHomeLoading: methods.releaseInitialHomeLoading,
    updateHomeStableGate: methods.updateHomeStableGate,
    render: methods.render
  });
  return { screen, events };
}

const filledRow = { result: { status: "success", data: { items: [{}] } } };

test("the splash stays until the first cards are drawn", () => {
  const { screen, events } = buildHome();
  screen.render();
  screen.rows = [filledRow];
  screen.releaseInitialHomeLoading();
  assert.deepEqual(events, ["empty Home drawn"]);
  screen.render();
  screen.render();
  assert.deepEqual(events, ["empty Home drawn", "cards drawn", "splash released", "cards drawn"]);
});

test("a load without content keeps the splash while catalogs are expected", () => {
  const { screen, events } = buildHome();
  screen.releaseInitialHomeLoading();
  screen.render();
  screen.rows = [{ result: { status: "success", data: { items: [] } } }];
  screen.render();
  assert.deepEqual(events, ["empty Home drawn", "empty Home drawn"]);
  screen.rows = [filledRow];
  screen.render();
  assert.deepEqual(events.slice(2), ["cards drawn", "splash released"]);
});

test("the timeout and a Home without catalogs release the splash with the next draw", () => {
  const timedOut = buildHome();
  timedOut.screen.releaseInitialHomeLoading({ force: true });
  timedOut.screen.render();
  assert.equal(timedOut.events.at(-1), "splash released");
  const noCatalogs = buildHome();
  noCatalogs.screen.homeCatalogsExpected = false;
  noCatalogs.screen.releaseInitialHomeLoading();
  noCatalogs.screen.render();
  assert.equal(noCatalogs.events.at(-1), "splash released");
});

test("the router releases the splash while the boot is still active", () => {
  const { screen, events } = buildHome({ bootActive: true });
  screen.rows = [filledRow];
  screen.releaseInitialHomeLoading();
  screen.render();
  assert.deepEqual(events, ["cards drawn"]);
});
