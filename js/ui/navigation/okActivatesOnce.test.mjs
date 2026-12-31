import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame ??= () => 0;

const { Router } = await import("./routerState.js");
const { bindRootSidebarEvents } = await import("../components/sidebarNavigation.js");
const { ServerConnectionScreen } = await import("../screens/account/serverConnectionScreen.js");
const { createMetaDetailsScreenMethods26 } =
  await import("../screens/detail/metaDetailsScreenMethods-26-on-key-down.js");
const { createMetaDetailsScreenMethods27 } =
  await import("../screens/detail/metaDetailsScreenMethods-27-on-pointer-move.js");
const { createHomeScreenMethods28 } =
  await import("../screens/home/homeScreenMethods-28-on-key-down.js");
const { SearchScreen } = await import("../screens/search/searchScreen.js");
const { StreamScreen } = await import("../screens/stream/streamScreen.js");
const { TmdbEntityBrowseScreen } = await import("../screens/tmdb/tmdbEntityBrowseScreen.js");

function button(action, dataset = {}) {
  const node = {
    dataset: { action, ...dataset },
    classList: { contains: () => true },
    closest: () => node,
    addEventListener: (name, handler) => (node.onclick = handler)
  };
  return node;
}

/** A page with one button in focus. */
const page = (node) => ({
  querySelector: () => node,
  querySelectorAll: () => [node],
  contains: () => true
});

/** The page gets the key; the browser then clicks the focused button, unless the key was prevented. */
function pressOk(screen, click) {
  let prevented = false;
  screen.onKeyDown({ keyCode: 13, preventDefault: () => (prevented = true) });
  if (!prevented) click();
}

function recordNavigation(t) {
  const opened = [];
  Router.navigate = (route) => opened.push(route);
  t.after(() => delete Router.navigate);
  return opened;
}

// On webOS FocusEngine turns every click into onPointerActivate of the page.
test("one OK runs a button of Details, Sources and the TMDB page once", () => {
  const no = () => false;
  const detail = {
    ...createMetaDetailsScreenMethods26(),
    ...createMetaDetailsScreenMethods27(),
    isEpisodeHoldTarget: no,
    isSeasonHoldTarget: no,
    isPosterHoldTarget: no,
    isHeroHoldTarget: no,
    cancelPendingEpisodeHold() {},
    cancelPendingSeasonHold() {},
    cancelPendingPosterHold() {},
    cancelPendingHeroHold() {},
    restartTrailerAutoplayTimer() {},
    handleSeriesDpad: no,
    handleMovieDpad: no
  };
  const tmdb = { cancelPendingPosterHold() {}, handleDpad: no, isPosterHoldTarget: no };
  for (const [screen, action, method] of [
    [detail, "toggleTrailer", "playTrailer"],
    [Object.create(StreamScreen), "refreshStreams", "refreshStreams"],
    [Object.assign(Object.create(TmdbEntityBrowseScreen), tmdb), "retry", "load"]
  ]) {
    const node = button(action);
    let calls = 0;
    screen.container = page(node);
    screen.onPointerFocus = () => {};
    screen[method] = () => (calls += 1);
    pressOk(screen, () => screen.onPointerActivate(node));
    assert.equal(calls, 1, action);
  }
});

test("one OK on Discover in Search opens it once", (t) => {
  const opened = recordNavigation(t);
  const node = button("openDiscover");
  const screen = Object.assign(Object.create(SearchScreen), {
    container: page(node),
    layoutPrefs: { discoverLocation: "in_search" },
    isPosterHoldTarget: () => false,
    cancelPendingPosterHold() {},
    keepSearchInputEditingKey: () => false,
    handleSearchDpad: () => false
  });
  screen.bindActionEvents();
  pressOk(screen, () => node.onclick());
  assert.deepEqual(opened, ["discover"]);
});

test("one OK in the side menu of Home opens a page once", (t) => {
  const opened = recordNavigation(t);
  const node = button("gotoLibrary", { navZone: "sidebar" });
  const screen = {
    ...createHomeScreenMethods28(),
    container: {
      querySelector: () => null,
      querySelectorAll: (selector) => (selector.startsWith(".home-sidebar") ? [node] : [])
    },
    getCurrentFocusedNode: () => node,
    markUserInteractionSinceHomePaint() {},
    isHomeHoldTarget: () => false,
    cancelPendingContinueWatchingEnter() {},
    cancelPendingContinueWatchingHold() {},
    handleHomeDpad: () => false
  };
  bindRootSidebarEvents(screen.container, { currentRoute: "home" });
  pressOk(screen, () => node.onclick());
  assert.deepEqual(opened, ["library"]);
});

test("one OK on the server page does not press the button that gets the focus next", () => {
  const connect = button("connect");
  const cancel = button("cancel");
  const screen = Object.assign(Object.create(ServerConnectionScreen), {
    mode: "input",
    render() {
      this.container = page(this.mode === "list" ? connect : cancel);
      this.bindControls();
    }
  });
  screen.container = { ...page(cancel), querySelector: () => page(cancel) };
  pressOk(screen, () => connect.onclick());
  assert.equal(screen.mode, "list");
});

test("OK in the address field of the server page is left to the browser", () => {
  let prevented = false;
  const field = page(button("serverInput"));
  const screen = Object.assign(Object.create(ServerConnectionScreen), {
    mode: "input",
    container: { querySelector: () => field },
    checkServer: async () => {}
  });
  screen.onKeyDown({ keyCode: 13, preventDefault: () => (prevented = true) });
  assert.equal(prevented, false);
});
