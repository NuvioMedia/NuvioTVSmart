import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};
globalThis.document = globalThis.document || { documentElement: { dataset: {}, style: {} } };

const { CalendarScreen, CalendarRepository, Router, addLocalDays, calendarItemKey } =
  await import("./calendarScreen.js");

function scheduleSnapshot(dayOffsets) {
  const today = new Date();
  return {
    series: dayOffsets.map((offset) => ({
      contentId: `tt${offset + 100}`,
      contentType: "series",
      name: `Show ${offset}`,
      episodes: [
        {
          season: 1,
          episode: 1,
          title: "Episode",
          released: addLocalDays(today, offset).toISOString()
        }
      ]
    }))
  };
}

function createScreen(t, snapshot) {
  Router.getCurrent = () => "calendar";
  t.mock.method(CalendarRepository, "getTargets", async () => null);
  t.mock.method(CalendarRepository, "getCachedSnapshot", () => snapshot.current);
  const screen = {
    ...CalendarScreen,
    container: {},
    destroyed: false,
    calendarMountToken: 1,
    viewMode: "agenda",
    layoutPrefs: {},
    selectedDate: new Date(),
    selectedMonth: CalendarScreen.monthKeyOf(new Date()),
    agendaWindowSize: 18,
    agendaStart: 0,
    autoFocusPending: false,
    pendingFocus: null,
    pendingRestoreKey: "",
    focused: null,
    captureFocusDescriptor: () => screen.focused,
    updateCalendarUpdatingLabel() {},
    render() {
      screen.focused = screen.pendingFocus;
      screen.pendingFocus = null;
    }
  };
  return screen;
}

const cardFor = (screen, index) => ({
  kind: "card",
  key: calendarItemKey(screen.agendaDays[index].items[0])
});

test("a refresh keeps the selection made while it was running", async (t) => {
  const snapshot = { current: scheduleSnapshot([0, 1, 2]) };
  const screen = createScreen(t, snapshot);
  screen.focused = { kind: "cell", key: "2026-06-12" };
  t.mock.method(CalendarRepository, "refresh", async () => {
    screen.focused = { kind: "cell", key: "2026-06-13" };
  });

  await screen.loadCalendarData();

  assert.deepEqual(screen.focused, { kind: "cell", key: "2026-06-13" });
});

test("the agenda window follows the focused episode, not the one restored from detail", async (t) => {
  const range = (from, to) => Array.from({ length: to - from }, (_, index) => from + index);
  const snapshot = { current: scheduleSnapshot(range(30, 70)) };
  const screen = createScreen(t, snapshot);
  screen.computeCalendarModel();
  screen.pendingRestoreKey = cardFor(screen, 35).key;
  screen.focused = cardFor(screen, 2);
  const focusedKey = screen.focused.key;
  t.mock.method(CalendarRepository, "refresh", async () => {
    // Earlier episodes push the focused one past the rendered window.
    snapshot.current = scheduleSnapshot(range(0, 70));
  });

  await screen.loadCalendarData();

  const rendered = screen.agendaDays
    .slice(screen.agendaStart, screen.agendaStart + screen.agendaRenderedCount)
    .flatMap((day) => day.items.map((item) => calendarItemKey(item)));
  assert.equal(screen.focused.key, focusedKey);
  assert.ok(rendered.includes(focusedKey));
});

/** Loads an agenda without stored shows; returns the focus kept for the first render with shows. */
async function focusAfterFirstShows(t, movedTo) {
  const snapshot = { current: scheduleSnapshot([]) };
  const screen = createScreen(t, snapshot);
  screen.autoFocusPending = true;
  screen.container = {
    contains: () => true,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const focus = (dataset) => {
    screen.setCalendarFocus({
      dataset,
      classList: { add() {}, contains: () => false },
      focus() {}
    });
    screen.focused = dataset;
  };
  focus({ action: "setCalendarView", viewMode: "agenda" });
  t.mock.method(CalendarRepository, "refresh", async () => {
    if (movedTo) focus(movedTo);
    snapshot.current = scheduleSnapshot([0, 1]);
  });

  await screen.loadCalendarData();

  return screen.focused;
}

test("the first shows leave the focus alone when the user has moved it", async (t) => {
  for (const movedTo of [
    { action: "gotoLibrary" },
    { action: "setCalendarView", viewMode: "month" }
  ]) {
    assert.deepEqual(await focusAfterFirstShows(t, movedTo), movedTo);
  }
});

test("the first shows take the focus when the user has not moved it", async (t) => {
  assert.equal(await focusAfterFirstShows(t), null);
});
