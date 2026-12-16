import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

async function loadMethods(numbers, fixtures) {
  const context = vm.createContext({
    fixtures,
    setTimeout,
    clearTimeout,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Math,
    requestAppExit: () => {}
  });
  const methods = {};
  for (const [number, name] of numbers) {
    const suffix = String(number).padStart(2, "0");
    const source = await readFile(
      new URL(`./searchScreenMethods-${suffix}-${name}.js`, import.meta.url),
      "utf8"
    );
    vm.runInContext(
      source
        .replace(/^import (?!\* as internals).*;$/gm, "")
        .replace(/^import \* as internals from .*;$/m, "var internals = fixtures;")
        .replace(/export function/, "function"),
      context
    );
    const factoryLine = source.match(/export function (createSearchScreenMethods\d+)/);
    context[`__factory${number}`] = vm.runInContext(`${factoryLine[1]}()`, context);
    Object.assign(methods, context[`__factory${number}`]);
  }
  return methods;
}

class FakeClassList {
  constructor() {
    this.names = new Set();
  }
  add(...names) {
    names.forEach((name) => this.names.add(name));
  }
  remove(...names) {
    names.forEach((name) => this.names.delete(name));
  }
  contains(name) {
    return this.names.has(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this.names.has(name)) this.names.delete(name);
      else this.names.add(name);
    } else if (force) this.names.add(name);
    else this.names.delete(name);
  }
}

function fakeButton() {
  return {
    classList: new FakeClassList(),
    attributes: {},
    dataset: {},
    tabIndex: 0,
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
  };
}

const fixtures = {
  MODERN_HOME_CONSTANTS: {},
  clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
  trimLeadingWhitespace: (value) => String(value || "").trimStart(),
  getInputSelectionSnapshot: () => null,
  restoreInputSelection() {},
  allowDpadRepeat: () => true,
  ScreenUtils: { routeEnterClass: () => "", indexFocusables() {} },
  renderRootSidebar: () => "",
  bindRootSidebarEvents() {},
  escapeHtml: String,
  t: (key, _params, fallback) => (key === "cd_clear_search" ? "Clear search" : fallback),
  Router: { getCurrent: () => "search" },
  Platform: {},
  resetDpadRepeat() {},
  activateLegacySidebarAction() {},
  getRootSidebarNodes: () => [],
  isSelectedSidebarAction: () => false,
  isRootSidebarNode: () => false,
  setModernSidebarPillIconOnly() {},
  focusWithoutAutoScroll() {},
  isPerformanceConstrainedRuntime: () => false,
  setModernSidebarExpanded() {},
  setLegacySidebarExpanded() {},
  escapeSelectorValue: String
};

const searchMethods = await loadMethods(
  [
    [3, "render-recent-searches"],
    [5, "ensure-header-visible"],
    [6, "activate-action-node"]
  ],
  fixtures
);

test("clear button visibility and header navigation follow the query", () => {
  const input = { value: "alien", dataset: {} };
  const clearButton = fakeButton();
  clearButton.classList.add("hidden");
  const discover = { dataset: {} };
  const voice = { dataset: {} };
  const container = {
    querySelector(selector) {
      return (
        {
          "#searchInput": input,
          ".search-clear-btn": clearButton,
          ".search-discover-btn.focusable": discover,
          ".search-voice-btn.focusable": voice,
          "#searchInput.focusable": input
        }[selector] || null
      );
    }
  };
  const screen = { ...searchMethods, container, navModel: { header: [] } };

  screen.updateSearchClearButton();
  assert.equal(clearButton.classList.contains("hidden"), false);
  assert.equal(clearButton.tabIndex, 0);
  assert.equal(clearButton.attributes["aria-hidden"], "false");
  assert.equal(screen.navModel.header.length, 4);
  assert.equal(screen.navModel.header[0], discover);
  assert.equal(screen.navModel.header[1], voice);
  assert.equal(screen.navModel.header[2], input);
  assert.equal(screen.navModel.header[3], clearButton);
  assert.equal(clearButton.dataset.navZone, "header");
  assert.equal(clearButton.dataset.navCol, "3");

  input.value = "";
  screen.updateSearchClearButton();
  assert.equal(clearButton.classList.contains("hidden"), true);
  assert.equal(clearButton.tabIndex, -1);
  assert.equal(clearButton.attributes["aria-hidden"], "true");
  assert.equal(screen.navModel.header.length, 3);
  assert.equal(screen.navModel.header[2], input);
});

test("clearing resets the search state independently from QueryChanged", () => {
  const input = {
    value: "alien",
    blurred: 0,
    blur() {
      this.blurred += 1;
    }
  };
  const content = { scrollTop: 120 };
  const calls = [];
  const screen = {
    ...searchMethods,
    container: {
      querySelector(selector) {
        return selector === "#searchInput"
          ? input
          : selector === ".search-content"
            ? content
            : null;
      }
    },
    query: "alien",
    mode: "search",
    rows: [[{ items: [{}] }]],
    resultsQuery: "alien",
    lastSubmittedQuery: "alien",
    pendingAutoFocusResults: true,
    searchBackToFieldLatched: true,
    lastContentFocus: { zone: "results" },
    restoredFocusedDescriptor: { rowKey: "r" },
    lastSearchInputWasVoice: true,
    focusZone: "results",
    loadToken: 4,
    cancelScheduledInputSearch: () => calls.push("cancelTimer"),
    cancelActiveSearchRequests: () => calls.push("cancelRequests"),
    captureLiveViewState: () => calls.push("capture"),
    requestRender: () => calls.push("render")
  };

  screen.clearSearchQuery();
  assert.equal(input.value, "");
  assert.equal(input.blurred, 1);
  assert.equal(content.scrollTop, 0);
  assert.equal(screen.query, "");
  assert.equal(screen.mode, "idle");
  assert.equal(screen.rows.length, 0);
  assert.equal(screen.resultsQuery, null);
  assert.equal(screen.lastSubmittedQuery, "");
  assert.equal(screen.pendingAutoFocusResults, false);
  assert.equal(screen.searchBackToFieldLatched, false);
  assert.equal(screen.lastContentFocus, null);
  assert.equal(screen.focusZone, "content");
  assert.equal(screen.loadToken, 5);
  assert.deepEqual(calls, ["cancelTimer", "capture", "cancelRequests", "render"]);
});

test("the clear button activates its own action and the Enter allowlist", async () => {
  let cleared = 0;
  const screen = {
    ...searchMethods,
    activationGuardUntil: 0,
    clearSearchQuery() {
      cleared += 1;
    }
  };
  screen.activateActionNode({ dataset: { action: "clearSearchQuery" } });
  assert.equal(cleared, 1);

  const source06 = await readFile(
    new URL("./searchScreenMethods-06-activate-action-node.js", import.meta.url),
    "utf8"
  );
  assert.match(source06, /action === "clearSearchQuery"\) this\.clearSearchQuery\(\)/);
  assert.match(source06, /action === "clearSearchQuery" \|\|/);
});

test("focusing the field keeps the caret at the end of an external query", async () => {
  const listeners = {};
  const input = {
    value: "alien",
    selection: null,
    addEventListener(type, callback) {
      listeners[type] = callback;
    },
    setSelectionRange(start, end) {
      this.selection = [start, end];
    }
  };
  const screen = {
    ...searchMethods,
    container: {
      querySelector(selector) {
        return selector === "#searchInput" || selector === ".focusable.focused" ? input : null;
      }
    },
    imeDismissed: true,
    focusNode() {
      assert.fail("already focused input must not be moved");
    }
  };
  screen.bindSearchInputEvents();
  listeners.focus();
  assert.deepEqual(input.selection, [5, 5]);
  assert.equal(screen.imeDismissed, false);

  input.value = "another query";
  screen.placeSearchInputCaretAtEnd(input);
  assert.deepEqual(input.selection, [13, 13]);
});

test("search markup and CSS expose the clear button beside the field", async () => {
  const markup = await readFile(
    new URL("./searchScreenMethods-03-render-recent-searches.js", import.meta.url),
    "utf8"
  );
  assert.match(markup, /class="search-input-wrap"/);
  assert.match(markup, /class="search-clear-btn focusable\$\{queryText \? "" : " hidden"\}"/);
  assert.match(markup, /data-action="clearSearchQuery"/);
  assert.match(markup, /t\("cd_clear_search", \{\}, "Clear search"\)/);

  const css = await readFile(new URL("../../../../css/components-09.css", import.meta.url), "utf8");
  assert.match(css, /\.search-input-wrap\s*\{[^}]*display:\s*flex;/);
  assert.match(css, /\.search-clear-btn\s*\{[^}]*width:\s*110px;[^}]*height:\s*110px;/);
  assert.match(css, /\.search-clear-btn\.hidden\s*\{\s*display:\s*none;/);
});
