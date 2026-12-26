import assert from "node:assert/strict";
import test from "node:test";
import { PlayerPanelRows } from "./playerPanelRows.js";

const ROW = 100;
const GAP = 10;
const VIEWPORT = 800;

globalThis.getComputedStyle = () => ({ marginBottom: `${GAP}px` });

// A scrolling list with just enough layout for the rows: spacers use their height, rows `rowHeight`.
function createList(rowHeight = () => ROW) {
  const list = { children: [], clientHeight: VIEWPORT, scrollTop: 0, style: {}, listeners: [] };
  const parse = (html) =>
    (html.match(/<[^>]+>(?=<|$)/g) || []).map((tag) => {
      const side = tag.match(/data-panel-spacer="(\w+)"/)?.[1];
      const index = Number(tag.match(/row (\d+)/)?.[1]);
      const node = {
        side,
        index,
        style: { height: tag.match(/height:([\d.]+)px/)?.[1] || "" },
        get offsetHeight() {
          return side ? parseFloat(node.style.height) : rowHeight(index);
        },
        get offsetTop() {
          const before = list.children.slice(0, list.children.indexOf(node));
          return before.reduce((sum, item) => sum + item.offsetHeight + (item.side ? 0 : GAP), 0);
        },
        get nextElementSibling() {
          return list.children[list.children.indexOf(node) + 1];
        },
        remove: () => list.children.splice(list.children.indexOf(node), 1),
        insertAdjacentHTML(position, markup) {
          const at = list.children.indexOf(node) + (position === "afterend" ? 1 : 0);
          list.children.splice(at, 0, ...parse(markup));
        }
      };
      return node;
    });
  list.querySelector = (selector) =>
    list.children.find((node) => node.side && selector.includes(`"${node.side}"`));
  list.addEventListener = (_, listener) => list.listeners.push(listener);
  list.fill = (html) => (list.children = parse(html.replace(/<\/div>/g, "")));
  list.scrollTo = (top) => {
    list.scrollTop = top;
    list.listeners.forEach((listener) => listener());
  };
  list.rows = () => list.children.filter((node) => !node.side);
  list.visible = () =>
    list
      .rows()
      .filter(
        (node) =>
          node.offsetTop < list.scrollTop + VIEWPORT &&
          node.offsetTop + node.offsetHeight > list.scrollTop
      )
      .map((node) => node.index);
  return list;
}

const items = Array.from({ length: 300 }, (_, id) => ({ id }));
const renderRow = (_item, index) => `<row ${index}>`;

function open(rows, list, options) {
  list.fill(rows.markup({ items, renderRow, key: "all", ...options }));
  rows.attach(list);
}

test("a long list only mounts the rows near the viewport", () => {
  const list = createList();
  open(new PlayerPanelRows(), list);
  assert.deepEqual(list.visible(), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(list.rows().length < 20);
  const total = list.children.at(-1).offsetTop + list.children.at(-1).offsetHeight;
  assert.equal(total, 300 * (ROW + GAP), "the spacers keep the full scroll height");
});

test("scrolling adds the next rows and keeps the nodes still in range", () => {
  const rows = new PlayerPanelRows();
  const list = createList();
  open(rows, list);
  const kept = list.rows().at(-1);
  list.scrollTo(900);
  assert.ok(list.rows().includes(kept));
  assert.ok(list.visible().includes(15));
  assert.equal(rows.moved, true);

  list.scrollTo(20000);
  assert.ok(!list.rows().includes(kept));
  assert.equal(list.scrollTop, 20000);
  assert.equal(list.visible()[0], 181);
  assert.ok(list.rows().length < 30);
});

test("the focused row is mounted and visible even far down the list", () => {
  const list = createList((index) => (index % 2 ? 300 : 80));
  open(new PlayerPanelRows(), list, { focusIndex: 250 });
  assert.ok(list.visible().includes(250));
});

test("rows measured above the viewport do not move the visible ones", () => {
  const list = createList((index) => (index < 240 ? 300 : 80));
  open(new PlayerPanelRows(), list, { focusIndex: 250 });
  for (let step = 0; step < 40; step += 1) {
    const first = list.rows().find((node) => node.index === list.visible()[0]);
    const before = first.offsetTop - list.scrollTop;
    list.scrollTo(list.scrollTop - 100);
    assert.equal(first.offsetTop - list.scrollTop, before + 100);
  }
});

test("a new render keeps the scroll position until the key changes", () => {
  const rows = new PlayerPanelRows();
  const list = createList();
  open(rows, list);
  list.scrollTo(5000);
  open(rows, list);
  assert.equal(list.scrollTop, 5000);
  open(rows, list, { key: "addon" });
  assert.equal(list.scrollTop, 0);
});

test("short and empty lists are mounted in full", () => {
  const list = createList();
  open(new PlayerPanelRows(), list, { items: items.slice(0, 5) });
  assert.equal(list.rows().length, 5);
  open(new PlayerPanelRows(), list, { items: [] });
  assert.equal(list.children.length, 0);
});
