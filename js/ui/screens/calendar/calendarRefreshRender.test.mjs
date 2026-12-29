import assert from "node:assert/strict";
import test from "node:test";

const { CalendarRepository } = await import("./calendarScreen.js");
const { createCalendarScreenMethods02 } = await import("./calendarScreenMethods-02-data.js");

function mountCalendar(t, refresh) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(CalendarRepository, "getTargets", async () => null);
  t.mock.method(CalendarRepository, "getCachedSnapshot", () => "final");
  t.mock.method(CalendarRepository, "refresh", refresh);
  const rendered = [];
  const screen = {
    ...createCalendarScreenMethods02(),
    container: {},
    calendarMountToken: 1,
    autoFocusPending: true,
    isCalendarMounted: () => true,
    captureFocusDescriptor: () => null,
    updateCalendarUpdatingLabel() {},
    computeCalendarModel() {},
    render() {
      rendered.push(this.snapshot);
    }
  };
  return { screen, rendered };
}

test("the final render replaces the one still scheduled", async (t) => {
  const { screen, rendered } = mountCalendar(t, async ({ onSnapshot }) => {
    onSnapshot("first batch");
    t.mock.timers.tick(85);
    onSnapshot("final");
  });
  await screen.loadCalendarData();
  assert.deepEqual(rendered, ["final"]);
  t.mock.timers.tick(500);
  assert.deepEqual(rendered, ["final"]);
});

test("a slow refresh still renders its intermediate batches", async (t) => {
  const { screen, rendered } = mountCalendar(t, async ({ onSnapshot }) => {
    onSnapshot("first batch");
    t.mock.timers.tick(120);
    onSnapshot("second batch");
    t.mock.timers.tick(120);
    onSnapshot("final");
  });
  await screen.loadCalendarData();
  t.mock.timers.tick(500);
  assert.deepEqual(rendered, ["first batch", "second batch", "final"]);
});
