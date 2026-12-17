import assert from "node:assert/strict";
import test from "node:test";

// Smart TV dialogs follow Android TV's platform dialog width: NuvioDialog with
// usePlatformDefaultWidth caps at 878px on 1080p (45.73vw), while dialogs
// Android opens with usePlatformDefaultWidth = false keep their nominal width.

function makeEl() {
  return {
    className: "",
    dataset: {},
    children: [],
    childNodes: [],
    firstChild: null,
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    appendChild(child) {
      this.children.push(child);
      this.childNodes.push(child);
      return child;
    },
    addEventListener() {}
  };
}

const created = [];
globalThis.document = {
  createElement: () => {
    const element = makeEl();
    created.push(element);
    return element;
  },
  addEventListener() {},
  removeEventListener() {},
  body: { classList: { add() {}, remove() {} } }
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame = () => {};

const { NuvioDialog } = await import("./nuvioDialog.js");

function mountWidth(options) {
  created.length = 0;
  new NuvioDialog({ title: "t", ...options }).mount({ appendChild() {} });
  const panel = created.find((element) => {
    const className = String(element.className);
    return (
      className.includes("nuvio-dialog-panel") ||
      className.includes("nuvio-episode-overlay-content")
    );
  });
  assert.ok(panel, "dialog panel was mounted");
  return panel.style.maxWidth;
}

test("default dialog width matches Android's 878px platform cap", () => {
  assert.equal(mountWidth({}), "45.73vw");
});

test("narrower dialog widths are unchanged", () => {
  assert.equal(mountWidth({ widthVw: 37.5 }), "37.5vw");
});

test("wider requested widths are capped to Android's platform width", () => {
  assert.equal(mountWidth({ widthVw: 70.8 }), "45.73vw");
  assert.equal(mountWidth({ widthVw: 100 }), "45.73vw");
});

test("dialogs that bypass the Android platform width keep their requested width", () => {
  assert.equal(mountWidth({ widthVw: 54.2, usePlatformDefaultWidth: false }), "54.2vw");
});

test("full-screen episode overlays keep no max-width", () => {
  assert.equal(mountWidth({ fullscreen: true, widthVw: 54.2 }), "");
});
