import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (await readFile(new URL("./nuvioDialog.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

function fakeEl() {
  const listeners = {};
  const classes = new Set();
  return {
    dataset: {},
    style: {},
    children: [],
    listeners,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c)
    },
    appendChild(c) {
      this.children.push(c);
      return c;
    },
    addEventListener: (name, fn) => (listeners[name] = fn),
    setAttribute() {}
  };
}

let rtl = false;
function createDialog(options) {
  const document = {
    createElement: fakeEl,
    createElementNS: fakeEl,
    createTextNode: () => fakeEl(),
    addEventListener() {},
    body: Object.assign(fakeEl(), { classList: fakeEl().classList })
  };
  const context = vm.createContext({
    I18n: { isRtl: () => rtl },
    document,
    window: { addEventListener() {} },
    focusWithoutScroll() {},
    requestAnimationFrame() {}
  });
  vm.runInContext(`${source}\nglobalThis.NuvioDialog = NuvioDialog;`, context);
  const dialog = new context.NuvioDialog({
    title: "t",
    ...options,
    buttons: [{ label: "a" }, { label: "b" }, { label: "c" }]
  });
  dialog.mount(fakeEl());
  return dialog;
}

test("pointer entering a dialog button moves the highlight to it", () => {
  const dialog = createDialog();
  dialog._buttonEls[2].listeners.mouseenter();
  assert.equal(dialog._focusedIndex, 2);
  assert.ok(dialog._buttonEls[2].classList.contains("focused"));
  assert.ok(!dialog._buttonEls[0].classList.contains("focused"));
});

test("the end key jumps from a list to Save, the start key stays", () => {
  const press = (dialog, key) => dialog._onKey({ key, preventDefault() {}, stopPropagation() {} });
  const picker = createDialog({ endKeyFocusesLast: true });
  press(picker, "ArrowLeft");
  assert.equal(picker._focusedIndex, 0);
  press(picker, "ArrowRight");
  assert.equal(picker._focusedIndex, 2);
  press(picker, "ArrowUp");
  assert.equal(picker._focusedIndex, 1);
  rtl = true;
  press(picker, "ArrowRight");
  assert.equal(picker._focusedIndex, 1);
  press(picker, "ArrowLeft");
  assert.equal(picker._focusedIndex, 2);
  rtl = false;
  const plain = createDialog();
  press(plain, "ArrowRight");
  assert.equal(plain._focusedIndex, 1, "other dialogs still step through their buttons");
});
