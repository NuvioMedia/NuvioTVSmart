import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildRtlCss, mirrorDeclaration } from "./rtlCss.mjs";
import { contentTextDirection } from "../js/core/util/contentTextDirection.js";

const mirrored = (prop, value) => {
  const result = mirrorDeclaration(prop, value);
  return `${result.prop}: ${result.value}`;
};

test("directional declarations are exchanged, the others are left alone", () => {
  for (const [prop, value, expected] of [
    ["left", "10px", "right: 10px"],
    ["margin-right", "4px !important", "margin-left: 4px !important"],
    ["padding", "1px 2px 3px 4px", "padding: 1px 4px 3px 2px"],
    ["padding", "1px 2px", "padding: 1px 2px"],
    ["border-radius", "1px 2px 3px 4px", "border-radius: 2px 1px 4px 3px"],
    ["border-top-left-radius", "8px", "border-top-right-radius: 8px"],
    ["text-align", "left", "text-align: right"],
    ["transform-origin", "left center", "transform-origin: right center"],
    ["color", "red", "color: red"],
    ["background-image", 'url("arrow-left.svg")', 'background-image: url("arrow-left.svg")']
  ]) {
    assert.equal(mirrored(prop, value), expected);
  }
  assert.match(mirrored("transform", "translateX(10px)"), /-10px|\(10px\)\s*\*\s*-1/);
  assert.match(mirrored("background", "linear-gradient(90deg, red, blue)"), /270deg|-90deg/);
  assert.match(mirrored("background", "linear-gradient(to right, red, blue)"), /to left/);
});

test("left-to-right areas and hand-written right-to-left rules are kept", async () => {
  const css = await buildRtlCss(
    '.player-progress-fill{left:0}[dir="rtl"] .a{left:1px}.b,.player-control-btn{left:2px}'
  );
  assert.match(css, /\.player-progress-fill\{left:0\}/);
  assert.match(css, /\[dir="rtl"\] \.a\{left:1px\}/);
  assert.match(css, /\.player-control-btn\{left:2px\}/);
  assert.match(css, /\.b\{right:2px\}/);
});

test("the build ships the mirrored stylesheet next to the normal one", () => {
  const css = readFileSync(new URL("../dist/css/bundle-rtl.css", import.meta.url), "utf8");
  assert.match(css, /icon-directional/);
  // Both must walk the loader and launch sheets in the same frame order.
  const normal = readFileSync(new URL("../dist/css/bundle.css", import.meta.url), "utf8");
  const loader = (source) =>
    source.match(
      /@keyframes (?:homeLoadingSprite\w*|nuvio-launch-sprite)\{(?:[^{}]+\{[^{}]*\})+\}|(?:\.has-loader-sprite[^{},]*:before|\.nuvio-launch-sprite)\{[^}]*\}/g
    );
  assert.ok(loader(normal).length >= 6);
  assert.deepEqual(loader(css), loader(normal));
});

test("mixed titles follow the Android rule", () => {
  assert.equal(contentTextDirection("Breaking Bad"), "ltr");
  assert.equal(contentTextDirection("2024"), "ltr");
  assert.equal(contentTextDirection("1 فيلم"), "rtl");
  assert.equal(contentTextDirection("Netflix מציגה סדרה חדשה"), "rtl");
  assert.equal(contentTextDirection("Fast X: מהיר"), "ltr");
});

// A minimal page: a mirrored root, a normal box and an area kept left to right.
function installPage({ countsDown }) {
  const listeners = {};
  class Element {
    constructor(dir, parent) {
      Object.assign(this, { dir, parentElement: parent, tagName: "DIV", style: {}, native: 0 });
      Object.assign(this, { scrollWidth: 500, clientWidth: 100, scrollTop: 0 });
    }
    get scrollLeft() {
      return this.probe && countsDown ? 4 : this.native;
    }
    set scrollLeft(value) {
      this.native = value;
    }
    getBoundingClientRect() {
      return { left: 700, right: 900, top: 5, bottom: 25, width: 200, height: 20 };
    }
    getAttribute() {
      return this.dir || null;
    }
    setAttribute(name, value) {
      if (name === "dir") this.dir = value;
    }
    closest(selector) {
      for (let node = this; node; node = node.parentElement) {
        if (node.dir && selector.includes(`"${node.dir}"`)) return node;
      }
      return null;
    }
  }
  class HTMLElement extends Element {
    get offsetLeft() {
      return 60;
    }
  }
  const root = new HTMLElement("ltr", null);
  const sheet = { getAttribute: () => "css/bundle.css?v=1", parentNode: {} };
  let link = null;
  sheet.parentNode.insertBefore = (node) => {
    link = node;
    node.onload();
  };
  Object.assign(globalThis, {
    Element,
    HTMLElement,
    window: { innerWidth: 1000, addEventListener: (type, fn) => (listeners[type] = fn) },
    document: {
      documentElement: root,
      activeElement: null,
      body: { appendChild: (node) => (node.probe = true), removeChild() {} },
      createElement: () => new HTMLElement("", null),
      querySelector: () => sheet
    }
  });
  return { root, sheet, listeners, HTMLElement, link: () => link };
}

for (const countsDown of [false, true]) {
  test(`positions and keys are read from the start edge (countsDown=${countsDown})`, async () => {
    const page = installPage({ countsDown });
    const layout = await import(`../js/i18n/layoutDirection.js?countsDown=${countsDown}`);
    await layout.prepareLayoutDirection(true);
    assert.equal(page.link().href, "css/bundle-rtl.css?v=1");

    const box = new page.HTMLElement("", page.root);
    const island = new page.HTMLElement("ltr", box);
    layout.applyLayoutDirection(true);
    assert.equal(page.root.dir, "rtl");
    assert.equal(page.sheet.disabled, true);

    box.scrollLeft = 120;
    assert.equal(box.native, countsDown ? 280 : -120);
    assert.equal(box.scrollLeft, 120);
    assert.equal(box.getBoundingClientRect().left, 100);
    island.scrollLeft = 30;
    assert.equal(island.native, 30);
    assert.equal(new page.HTMLElement("", island).getBoundingClientRect().left, 700);
    // The area itself is placed by the mirrored box around it.
    assert.equal(island.getBoundingClientRect().left, 100);

    const press = (focused, type = "keydown") => {
      const event = { type, keyCode: 37, key: "ArrowLeft" };
      globalThis.document.activeElement = focused;
      page.listeners[type](event);
      return event.key;
    };
    assert.equal(press(box), "ArrowRight");
    // The release keeps the meaning of the press even if focus moved.
    assert.equal(press(island, "keyup"), "ArrowRight");
    assert.equal(press(island), "ArrowLeft");
    press(island, "keyup");
    layout.setPhysicalArrowsProvider(() => true);
    assert.equal(press(box), "ArrowLeft");
    press(box, "keyup");

    layout.setPhysicalArrowsProvider(() => false);
    layout.applyLayoutDirection(false);
    assert.equal(page.sheet.disabled, false);
    assert.equal(press(box), "ArrowLeft");
    assert.equal(box.getBoundingClientRect().left, 700);
  });
}
