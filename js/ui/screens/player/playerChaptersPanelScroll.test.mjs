import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

function createFakeDom(chaptersCount) {
  const root = {
    scrollLeft: 0,
    scrollTop: 0,
    children: [],
    querySelector(selector) {
      if (selector === "#playerChaptersPanel") {
        return panel;
      }
      return null;
    },
    appendChild(node) {
      this.children.push(node);
      return node;
    }
  };

  let currentList = null;
  let currentButtons = [];
  let scrollIntoViewCalls = 0;

  const panelClasses = new Set(["player-sources-panel", "player-chapters-panel", "hidden"]);

  const panel = {
    id: "playerChaptersPanel",
    className: "player-sources-panel player-chapters-panel hidden",
    attrs: {},
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    classList: {
      toggle(name, on) {
        if (on) {
          panelClasses.add(name);
        } else {
          panelClasses.delete(name);
        }
      },
      add(name) {
        panelClasses.add(name);
      },
      has(name) {
        return panelClasses.has(name);
      }
    },
    _innerHTML: "",
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(markup) {
      this._innerHTML = String(markup || "");
      if (!this._innerHTML) {
        currentList = null;
        currentButtons = [];
        return;
      }

      // Simulates innerHTML creating a fresh .player-chapters-list with scrollTop = 0.
      const list = {
        scrollTop: 0,
        getBoundingClientRect() {
          return { top: 100, bottom: 500, left: 1920, right: 2960 };
        }
      };
      currentList = list;

      const indices = Array.from(
        this._innerHTML.matchAll(/data-chapters-index="(\d+)"/g),
        (match) => Number(match[1])
      );
      currentButtons = indices.map((index) => ({
        index,
        closest(selector) {
          return selector === ".player-chapters-list" ? list : null;
        },
        getBoundingClientRect() {
          const top = 108 + index * 100 - list.scrollTop;
          return { top, bottom: top + 100, left: 1920, right: 2960 };
        },
        scrollIntoView() {
          scrollIntoViewCalls += 1;
          // Simulates Chromium scrolling the overflow-hidden #playerUiRoot horizontally
          // when the panel is still translated off-screen right during its slide-in.
          root.scrollLeft = 1040;
        }
      }));

      // Keep chaptersCount referenced so test data stays aligned with rendered markup.
      assert.equal(currentButtons.length, chaptersCount);
    },
    querySelector(selector) {
      if (selector === ".player-chapters-list") {
        return currentList;
      }
      const match = selector.match(/^\[data-chapters-index="(\d+)"\]$/);
      if (match) {
        const targetIndex = Number(match[1]);
        return currentButtons.find((button) => button.index === targetIndex) || null;
      }
      return null;
    }
  };

  return {
    root,
    panel,
    getCurrentList: () => currentList,
    getScrollIntoViewCalls: () => scrollIntoViewCalls
  };
}

function loadChaptersMethods() {
  const source = readFileSync(
    path.join(ROOT, "js/ui/screens/player/playerScreenMethods-76-chapters-panel.js"),
    "utf8"
  )
    .replace(/^import \* as internals from .*$/m, "")
    .replace(/^export function/m, "function");

  const sandbox = {
    internals: {
      escapeHtml: (value) => String(value ?? ""),
      contentTextDirection: () => "ltr",
      t: (_key, _params, fallback) => fallback,
      clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
      isSelectKeyCode: (code) => code === 13,
      isBackEvent: () => false,
      PlayerSettingsStore: { get: () => ({ chaptersEnabled: true, chapterTitleEnabled: true }) }
    },
    document: {
      createElement: () => ({})
    },
    Number,
    String,
    Array,
    Math,
    Set
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${source}; globalThis.__factory = createPlayerScreenMethods76;`, sandbox);
  return sandbox.__factory();
}

function createChaptersScreen(chapters) {
  const dom = createFakeDom(chapters.length);
  const screen = {
    ...loadChaptersMethods(),
    uiRefs: { root: dom.root },
    playerChapters: chapters,
    chaptersPanelVisible: false,
    chaptersFocusIndex: 0,
    currentPositionSeconds: 0,
    getPlaybackDurationSeconds: () => 1000,
    getPlaybackCurrentSeconds() {
      return this.currentPositionSeconds;
    },
    isLivePlayback: () => false,
    setControlsVisible() {},
    resetControlsAutoHide() {},
    updateModalBackdrop() {},
    renderControlButtons() {}
  };
  return { screen, dom };
}

const SAMPLE_CHAPTERS = Array.from({ length: 10 }, (_, index) => ({
  startMs: index * 100000,
  title: `Chapter ${index + 1}`
}));

test("opening off-screen chapters panel scrolls only the chapter list without calling scrollIntoView or shifting root", () => {
  const { screen, dom } = createChaptersScreen(SAMPLE_CHAPTERS);
  screen.currentPositionSeconds = 650; // chapter 6 (top=708, bottom=808 when scrollTop=0)

  assert.equal(screen.openChaptersPanel(), true);

  assert.equal(dom.getScrollIntoViewCalls(), 0);
  assert.equal(dom.root.scrollLeft, 0);
  assert.equal(dom.root.scrollTop, 0);

  const list = dom.getCurrentList();
  assert.ok(list, "chapters list should be rendered");
  // Focused item 6 has top = 108 + 600 = 708, bottom = 808; list bottom - 8 = 492 -> scrollTop = 316
  assert.equal(list.scrollTop, 316);
});

test("navigating chapters preserves list scrollTop across innerHTML re-renders and scrolls cleanly at edges", () => {
  const { screen, dom } = createChaptersScreen(SAMPLE_CHAPTERS);
  screen.currentPositionSeconds = 550; // chapter 5 (bottom=708 -> scrollTop=216; visible window in items: [116..516] => items 2..4 fit inside, 5 at bottom edge)
  screen.openChaptersPanel();

  const initialList = dom.getCurrentList();
  assert.equal(initialList.scrollTop, 216);

  // Move up to chapter 4 (top = 508 - 216 = 292, bottom = 392): already inside [108, 492], so scrollTop must stay 216.
  assert.equal(screen.moveChaptersFocus("up"), true);
  assert.equal(dom.getCurrentList().scrollTop, 216);
  assert.equal(dom.getScrollIntoViewCalls(), 0);
  assert.equal(dom.root.scrollLeft, 0);

  // Move up to chapter 2 -> top = 308 - 216 = 92 < 108 -> scrollTop decreases by 16 to 200.
  assert.equal(screen.moveChaptersFocus("up"), true); // index 3 (top = 408 - 216 = 192 >= 108)
  assert.equal(dom.getCurrentList().scrollTop, 216);
  assert.equal(screen.moveChaptersFocus("up"), true); // index 2 (top = 308 - 216 = 92 < 108)
  assert.equal(dom.getCurrentList().scrollTop, 200);

  // Move back down to chapter 5 -> bottom = 708 - 200 = 508 > 492 -> scrollTop increases by 16 to 216.
  screen.moveChaptersFocus("down"); // 3
  screen.moveChaptersFocus("down"); // 4
  screen.moveChaptersFocus("down"); // 5
  assert.equal(dom.getCurrentList().scrollTop, 216);
  assert.equal(dom.getScrollIntoViewCalls(), 0);
  assert.equal(dom.root.scrollLeft, 0);
});

test("renderChaptersPanel and closeChaptersPanel reset any pre-existing root scroll offset", () => {
  const { screen, dom } = createChaptersScreen(SAMPLE_CHAPTERS);
  dom.root.scrollLeft = 1040;
  dom.root.scrollTop = 24;

  screen.openChaptersPanel();
  assert.equal(dom.root.scrollLeft, 0);
  assert.equal(dom.root.scrollTop, 0);

  dom.root.scrollLeft = 520;
  dom.root.scrollTop = 12;
  assert.equal(screen.closeChaptersPanel({ restoreFocus: false }), true);
  assert.equal(dom.root.scrollLeft, 0);
  assert.equal(dom.root.scrollTop, 0);
});
