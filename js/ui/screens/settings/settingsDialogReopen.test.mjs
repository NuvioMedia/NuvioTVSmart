import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (
  await readFile(
    new URL("./settingsScreenMethods-12-render-trakt-stats-strip.js", import.meta.url),
    "utf8"
  )
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");
const internals = new Proxy({}, { get: () => () => "" });
const methods = new Function("internals", `${source}\nreturn createSettingsScreenMethods12();`)(
  internals
);

// Every innerHTML write builds a new backdrop and a list scrolled to the top.
function makeSlot() {
  let html = "";
  let list = null;
  return {
    firstElementChild: null,
    get innerHTML() {
      return html;
    },
    set innerHTML(value) {
      html = value;
      const classes = new Set();
      list = value ? { scrollTop: 0 } : null;
      this.firstElementChild = value
        ? { classList: { add: (name) => classes.add(name), contains: (name) => classes.has(name) } }
        : null;
    },
    focusedId: null,
    querySelector(selector) {
      if (selector === ".settings-dialog-list") {
        return list;
      }
      return list && { dataset: { dialogOptionId: this.focusedId } };
    }
  };
}

function makeScreen() {
  const slot = makeSlot();
  let renders = 0;
  const screen = Object.assign(Object.create(methods), {
    optionDialog: null,
    renderOptionDialog() {
      renders += 1;
      return `${this.optionDialog.title}:${renders}`;
    },
    renderTextDialog: () => ""
  });
  return {
    show(title, focusIndex = 7) {
      const options = Array.from({ length: 16 }, (_, id) => ({ id }));
      screen.optionDialog = title ? { title, dialogClassName: "", options } : null;
      screen.dialogFocusIndex = focusIndex;
      screen.renderDialogSlot(slot);
      slot.focusedId = String(focusIndex);
    },
    moveFocus(index) {
      slot.focusedId = String(index);
    },
    list: () => slot.querySelector(".settings-dialog-list"),
    reopened: () => slot.firstElementChild.classList.contains("is-reopened")
  };
}

test("a dialog that stays open after a change keeps its scroll position", () => {
  const screen = makeScreen();
  screen.show("Appearance");
  assert.equal(screen.reopened(), false, "the first opening is animated");
  screen.list().scrollTop = 555;
  screen.show("Appearance");
  assert.equal(screen.list().scrollTop, 555);
  assert.equal(screen.reopened(), true);
});

test("a dialog keeps its scroll position across one of its own pickers", () => {
  const screen = makeScreen();
  screen.show("Appearance");
  screen.list().scrollTop = 555;
  screen.show("Text Color");
  assert.equal(screen.list().scrollTop, 0);
  assert.equal(screen.reopened(), false);
  screen.show("Appearance");
  assert.equal(screen.list().scrollTop, 555);
  assert.equal(screen.reopened(), true);
});

test("a cancelled picker opens on its selected value, not where it was left", () => {
  const screen = makeScreen();
  screen.show("Appearance");
  screen.show("Size", 2);
  screen.moveFocus(15);
  screen.list().scrollTop = 900;
  screen.show("Appearance");
  screen.show("Size", 2);
  assert.equal(screen.list().scrollTop, 0);
  assert.equal(screen.reopened(), false);
});

test("a dialog that was closed opens from the top again", () => {
  const screen = makeScreen();
  screen.show("Appearance");
  screen.list().scrollTop = 555;
  screen.show(null);
  screen.show("Appearance");
  assert.equal(screen.list().scrollTop, 0);
  assert.equal(screen.reopened(), false);
});

test("a picker left on its selected value is animated again the next time", () => {
  const screen = makeScreen();
  screen.show("Appearance");
  screen.show("Size", 2);
  screen.moveFocus(9);
  screen.list().scrollTop = 400;
  screen.show("Appearance");
  assert.equal(screen.reopened(), true);
  screen.show("Size", 9);
  assert.equal(screen.reopened(), false);
  screen.show("Appearance");
  assert.equal(screen.reopened(), true);
});
