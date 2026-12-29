import assert from "node:assert/strict";
import test from "node:test";

const { createCalendarScreenMethods01 } = await import("./calendarScreenMethods-01-lifecycle.js");
const { createCalendarScreenMethods04 } = await import("./calendarScreenMethods-04-navigation.js");

class MockClassList {
  constructor(initial = []) {
    this.set = new Set(initial);
  }
  add(name) {
    this.set.add(name);
  }
  remove(name) {
    this.set.delete(name);
  }
  contains(name) {
    return this.set.has(name);
  }
}

class MockNode {
  constructor({
    classes = [],
    dataset = {},
    rect = { left: 0, top: 0, width: 100, height: 100 }
  } = {}) {
    this.classList = new MockClassList(classes);
    this.dataset = { ...dataset };
    this.children = [];
    this.parentElement = null;
    this.rect = rect;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  getBoundingClientRect() {
    return {
      left: this.rect.left,
      top: this.rect.top,
      width: this.rect.width,
      height: this.rect.height
    };
  }
  matchesSingle(part) {
    const attrMatch = part.match(/\[([a-zA-Z0-9_-]+)\]$/);
    const base = attrMatch ? part.slice(0, -attrMatch[0].length) : part;
    const classes = base
      .split(".")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (!classes.length || !classes.every((name) => this.classList.contains(name))) {
      return false;
    }
    if (attrMatch) {
      const attr = attrMatch[1];
      const dataKey = attr.startsWith("data-")
        ? attr.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
        : attr;
      return this.dataset[dataKey] !== undefined;
    }
    return true;
  }
  matches(selector) {
    return String(selector)
      .split(",")
      .map((part) => part.trim())
      .some((part) => this.matchesSingle(part));
  }
  matchesDescendant(selector) {
    const parts = String(selector).trim().split(/\s+/);
    if (!this.matchesSingle(parts[parts.length - 1])) {
      return false;
    }
    let node = this.parentElement;
    for (let index = parts.length - 2; index >= 0; index -= 1) {
      while (node && !node.matchesSingle(parts[index])) {
        node = node.parentElement;
      }
      if (!node) {
        return false;
      }
      node = node.parentElement;
    }
    return true;
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches(selector)) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      node.children.forEach((child) => {
        if (child.matchesDescendant(selector)) {
          results.push(child);
        }
        walk(child);
      });
    };
    walk(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createScreen() {
  const methods = createCalendarScreenMethods04();
  let focused = null;
  let sidebarFocused = false;
  const screen = {
    ...methods,
    container: new MockNode({ classes: ["calendar-root"] }),
    viewMode: "month",
    isSidebarNode(node) {
      return Boolean(node?.classList?.contains("sidebar-item"));
    },
    setCalendarFocus(node) {
      if (!node) {
        return false;
      }
      screen.container
        .querySelectorAll(".focused")
        .forEach((entry) => entry.classList.remove("focused"));
      node.classList.add("focused");
      focused = node;
      return true;
    },
    focusSidebarNode() {
      sidebarFocused = true;
      return true;
    },
    focusViewModeButton(mode) {
      const target = screen.container.querySelector(`.calendar-view-mode.${mode}`);
      return target ? screen.setCalendarFocus(target) : false;
    },
    focusSelectedCell() {
      focusSelectedCellCalled += 1;
      return true;
    },
    get focused() {
      return focused;
    },
    get sidebarFocused() {
      return sidebarFocused;
    }
  };
  let focusSelectedCellCalled = 0;
  screen.getFocusSelectedCellCalls = () => focusSelectedCellCalled;
  return screen;
}

function buildMonthScreen() {
  const screen = createScreen();
  const header = screen.container.appendChild(new MockNode({ classes: ["calendar-header"] }));
  const monthTab = header.appendChild(
    new MockNode({ classes: ["calendar-view-mode", "month", "focusable"] })
  );
  const agendaTab = header.appendChild(
    new MockNode({ classes: ["calendar-view-mode", "agenda", "focusable"] })
  );
  const nav = screen.container.appendChild(new MockNode({ classes: ["calendar-month-nav"] }));
  const prev = nav.appendChild(
    new MockNode({
      classes: ["calendar-month-arrow", "focusable"],
      rect: { left: 100, top: 200, width: 72, height: 72 }
    })
  );
  const next = nav.appendChild(
    new MockNode({
      classes: ["calendar-month-arrow", "focusable"],
      rect: { left: 700, top: 200, width: 72, height: 72 }
    })
  );
  const today = nav.appendChild(
    new MockNode({
      classes: ["calendar-today-button", "focusable"],
      rect: { left: 1000, top: 200, width: 140, height: 80 }
    })
  );
  const grid = screen.container.appendChild(new MockNode({ classes: ["calendar-grid"] }));
  const cells = Array.from({ length: 42 }, (_, index) =>
    grid.appendChild(
      new MockNode({
        classes: ["calendar-cell", "focusable"],
        dataset: { calendarDate: `2026-12-${String(index + 1).padStart(2, "0")}` },
        rect: {
          left: 100 + (index % 7) * 132,
          top: 300 + Math.floor(index / 7) * 124,
          width: 120,
          height: 112
        }
      })
    )
  );
  const panel = screen.container.appendChild(new MockNode({ classes: ["calendar-day-panel"] }));
  const panelFirst = panel.appendChild(
    new MockNode({
      classes: ["calendar-episode-row", "focusable"],
      rect: { left: 1200, top: 300, width: 576, height: 133 }
    })
  );
  const panelSecond = panel.appendChild(
    new MockNode({
      classes: ["calendar-episode-row", "focusable"],
      rect: { left: 1200, top: 450, width: 576, height: 133 }
    })
  );
  return { screen, monthTab, agendaTab, prev, next, today, cells, panelFirst, panelSecond };
}

test("Month grid Up/Down keeps the same weekday column", () => {
  const { screen, cells } = buildMonthScreen();
  const firstRowCell = cells[2];
  const secondRowCell = cells[9];
  const thirdRowCell = cells[16];

  assert.equal(screen.handleCalendarDpadNavigation(40, firstRowCell), true);
  assert.equal(screen.focused, secondRowCell);
  assert.equal(screen.handleCalendarDpadNavigation(38, secondRowCell), true);
  assert.equal(screen.focused, firstRowCell);
  screen.setCalendarFocus(secondRowCell);
  assert.equal(screen.handleCalendarDpadNavigation(40, secondRowCell), true);
  assert.equal(screen.focused, thirdRowCell);
});

test("Month grid horizontal navigation moves by one day instead of jumping to Today", () => {
  const { screen, cells } = buildMonthScreen();
  const lastColumnCell = cells[6];
  const previousColumnCell = cells[5];

  assert.equal(screen.handleCalendarDpadNavigation(37, lastColumnCell), true);
  assert.equal(screen.focused, previousColumnCell);
});

test("Month grid edges open the sidebar on the left and the day panel on the right", () => {
  const { screen, cells, panelFirst, panelSecond } = buildMonthScreen();
  screen.handleCalendarDpadNavigation(37, cells[0]);
  assert.equal(screen.sidebarFocused, true);

  screen.setCalendarFocus(cells[6]);
  assert.equal(screen.handleCalendarDpadNavigation(39, cells[6]), true);
  assert.equal(screen.focused, panelFirst);

  screen.setCalendarFocus(cells[20]);
  assert.equal(screen.handleCalendarDpadNavigation(39, cells[20]), true);
  assert.equal(screen.focused, panelSecond);
});

test("Month grid top row Up targets the nearest month navigation control", () => {
  const { screen, cells, today } = buildMonthScreen();

  screen.handleCalendarDpadNavigation(38, cells[6]);
  assert.equal(screen.focused, today);
});

test("Month navigation Down enters the first grid row and Up returns to the month tab", () => {
  const { screen, today, monthTab, cells } = buildMonthScreen();

  screen.handleCalendarDpadNavigation(40, today);
  assert.equal(screen.focused, cells[6]);
  screen.handleCalendarDpadNavigation(38, today);
  assert.equal(screen.focused, monthTab);
});

test("Month navigation Left/Right stays on the navigation row and Left at the edge opens the sidebar", () => {
  const { screen, prev, next, today } = buildMonthScreen();

  screen.handleCalendarDpadNavigation(39, prev);
  assert.equal(screen.focused, next);
  screen.handleCalendarDpadNavigation(39, next);
  assert.equal(screen.focused, today);
  screen.handleCalendarDpadNavigation(37, prev);
  assert.equal(screen.sidebarFocused, true);
});

test("Day panel Up/Down moves between its controls and Left goes back to the grid", () => {
  const { screen, panelFirst, panelSecond } = buildMonthScreen();

  screen.setCalendarFocus(panelFirst);
  assert.equal(screen.handleCalendarDpadNavigation(40, panelFirst), true);
  assert.equal(screen.focused, panelSecond);
  assert.equal(screen.handleCalendarDpadNavigation(40, panelSecond), true);
  assert.equal(screen.focused, panelSecond);
  assert.equal(screen.handleCalendarDpadNavigation(37, panelSecond), true);
  assert.equal(screen.getFocusSelectedCellCalls(), 1);
});

test("Header tabs Down enters calendar content instead of the sidebar", () => {
  const { screen, monthTab, today } = buildMonthScreen();

  assert.equal(screen.handleCalendarHeaderNavigation(40, monthTab), true);
  assert.equal(screen.focused, today);
  screen.viewMode = "agenda";
  const agenda = screen.container.appendChild(new MockNode({ classes: ["calendar-agenda"] }));
  const day = agenda.appendChild(new MockNode({ classes: ["calendar-agenda-day"] }));
  const row = day.appendChild(new MockNode({ classes: ["calendar-agenda-row"] }));
  const card = row.appendChild(new MockNode({ classes: ["home-continue-card", "focusable"] }));
  assert.equal(screen.handleCalendarHeaderNavigation(40, monthTab), true);
  assert.equal(screen.focused, card);
});

test("Agenda Up/Down moves between day rows and stays inside its horizontal row", () => {
  const screen = createScreen();
  const agenda = screen.container.appendChild(new MockNode({ classes: ["calendar-agenda"] }));
  const dayOne = agenda.appendChild(new MockNode({ classes: ["calendar-agenda-day"] }));
  const rowOne = dayOne.appendChild(new MockNode({ classes: ["calendar-agenda-row"] }));
  const cardA = rowOne.appendChild(
    new MockNode({
      classes: ["home-continue-card", "focusable"],
      rect: { left: 200, top: 200, width: 380, height: 214 }
    })
  );
  const cardB = rowOne.appendChild(
    new MockNode({
      classes: ["home-continue-card", "focusable"],
      rect: { left: 600, top: 200, width: 380, height: 214 }
    })
  );
  const dayTwo = agenda.appendChild(new MockNode({ classes: ["calendar-agenda-day"] }));
  const rowTwo = dayTwo.appendChild(new MockNode({ classes: ["calendar-agenda-row"] }));
  const nextDayA = rowTwo.appendChild(
    new MockNode({
      classes: ["home-continue-card", "focusable"],
      rect: { left: 200, top: 500, width: 380, height: 214 }
    })
  );
  const nextDayB = rowTwo.appendChild(
    new MockNode({
      classes: ["home-continue-card", "focusable"],
      rect: { left: 600, top: 500, width: 380, height: 214 }
    })
  );

  screen.setCalendarFocus(cardB);
  assert.equal(screen.handleCalendarDpadNavigation(39, cardB), true);
  assert.equal(screen.focused, cardB);
  assert.equal(screen.handleCalendarDpadNavigation(37, cardB), true);
  assert.equal(screen.focused, cardA);
  assert.equal(screen.handleCalendarDpadNavigation(40, cardA), true);
  assert.equal(screen.focused, nextDayA);
  assert.equal(screen.handleCalendarDpadNavigation(39, nextDayA), true);
  assert.equal(screen.focused, nextDayB);
  assert.equal(screen.handleCalendarDpadNavigation(38, nextDayB), true);
  assert.equal(screen.focused, cardB);
  assert.equal(screen.handleCalendarDpadNavigation(37, cardA), true);
  assert.equal(screen.sidebarFocused, true);
});

test("In RTL the day panel is on the left of the grid and the sidebar beyond it", () => {
  const { screen, cells, panelFirst } = buildMonthScreen();
  screen.isCalendarRtl = () => true;

  screen.setCalendarFocus(cells[0]);
  screen.handleCalendarDpadNavigation(39, cells[0]);
  assert.equal(screen.focused, cells[0], "nothing is on the right of the first column");
  screen.handleCalendarDpadNavigation(37, cells[0]);
  assert.equal(screen.focused, cells[1]);
  screen.handleCalendarDpadNavigation(37, cells[6]);
  assert.equal(screen.focused, panelFirst);
  assert.equal(screen.sidebarFocused, false);

  screen.handleCalendarDpadNavigation(39, panelFirst);
  assert.equal(screen.getFocusSelectedCellCalls(), 1);
  screen.handleCalendarDpadNavigation(37, panelFirst);
  assert.equal(screen.sidebarFocused, true);
});

test("OK (keyCode 13) activates any focused calendar node with data-action", () => {
  const methods01 = createCalendarScreenMethods01();
  const cell = new MockNode({
    classes: ["calendar-cell", "focusable"],
    dataset: { action: "selectCalendarDay", calendarDate: "2026-12-28" }
  });
  const activated = [];
  let prevented = false;
  const screen = {
    container: new MockNode({ classes: ["calendar-root"] }),
    getFocusedNode: () => cell,
    activateCalendarNode: (node) => activated.push(node),
    onKeyDown: methods01.onKeyDown
  };

  screen.onKeyDown({
    keyCode: 13,
    preventDefault: () => {
      prevented = true;
    }
  });
  assert.equal(prevented, true);
  assert.deepEqual(activated, [cell]);
});
