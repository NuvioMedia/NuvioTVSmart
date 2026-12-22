import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const load = async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8"));
// Anything a test does not name is a function that does nothing.
const internalsWith = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => {}) });

const source = await load("./folderDetailScreenMethods-02-load-tab.js");

function restore({ rowKeyNow }) {
  const calls = [];
  const card = { rowKey: rowKeyNow };
  const HomeScreen = internalsWith({
    getNodeRowKey: (node) => node.rowKey,
    restoreModernFocusState: () => {
      calls.push("restore page and focus");
      return true;
    },
    setFocusedNode: () => calls.push("focus only"),
    ensureTrackHorizontalVisibility: () => calls.push("align card in row"),
    ensureMainVerticalVisibility: () => calls.push("scroll to row")
  });
  const api = new Function("internals", `${source}\nreturn createFolderDetailScreenMethods02();`)(
    internalsWith({ HomeScreen })
  );
  const screen = Object.assign(Object.create(api), {
    useHomeFollowLayout: true,
    container: { querySelector: () => null },
    findRestoredFocusedItem: () => card,
    restoredFocusedItem: {},
    restoredFollowLayoutFocusState: { rowKey: "source_9" }
  });
  screen.restoreFocus();
  assert.equal(screen.restoredFollowLayoutFocusState, null);
  return calls;
}

test("Back into a folder restores the page position together with the focused card", () => {
  assert.deepEqual(restore({ rowKeyNow: "source_9" }), [
    "restore page and focus",
    "align card in row"
  ]);
});

test("a card that moved to another row is scrolled into view", () => {
  assert.deepEqual(restore({ rowKeyNow: "source_2" }), [
    "focus only",
    "align card in row",
    "scroll to row"
  ]);
});
