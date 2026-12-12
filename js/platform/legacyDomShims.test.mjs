import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = await readFile(path.join(rootDir, "js/platform/legacyDomShims.js"), "utf8");

function createWindow() {
  function Element() {}
  function Node() {}
  const root = {
    nodeType: 1,
    contains(node) {
      return node === root || node?.parentNode === root;
    }
  };
  const document = {
    documentElement: root,
    createDocumentFragment() {
      const fragment = {
        children: [],
        appendChild(child) {
          this.children.push(child);
        }
      };
      return fragment;
    },
    createTextNode(value) {
      return { nodeType: 3, textContent: value };
    }
  };
  return {
    Element,
    Node,
    document,
    KeyboardEvent: function KeyboardEvent() {},
    navigator: { userAgent: "" }
  };
}

test("legacy DOM shims install the APIs the ES5 bundle needs", () => {
  const window = createWindow();
  const context = vm.createContext({ window, globalThis: window });
  vm.runInContext(source, context);

  const element = new window.Element();
  element.nodeType = 1;
  const parent = {
    nodeType: 1,
    parentNode: null,
    replaceChild(fragment, child) {
      this.replaced = [fragment, child];
    }
  };
  element.parentNode = parent;
  element.scrollLeft = 0;
  element.scrollTop = 0;
  element.scrollTo({ left: 12, top: 34 });
  assert.equal(element.scrollLeft, 12);
  assert.equal(element.scrollTop, 34);

  const target = new window.Element();
  target.nodeType = 1;
  target.matches = () => true;
  element.matches = () => false;
  element.parentNode = target;
  assert.equal(element.closest(".target"), target);

  const controller = new window.AbortController();
  let aborted = false;
  controller.signal.addEventListener("abort", () => {
    aborted = true;
  });
  controller.abort("now");
  assert.equal(controller.signal.aborted, true);
  assert.equal(controller.signal.reason, "now");
  assert.equal(aborted, true);
});

test("custom property reads return a string on engines without CSS variables", () => {
  const window = createWindow();
  // Chromium 38 answers getPropertyValue("--name") with null, not "".
  function CSSStyleDeclaration() {}
  CSSStyleDeclaration.prototype.getPropertyValue = function getPropertyValue(name) {
    return name === "color" ? "rgb(0, 0, 0)" : null;
  };
  window.CSSStyleDeclaration = CSSStyleDeclaration;
  const context = vm.createContext({ window, globalThis: window });
  vm.runInContext(source, context);

  const style = new window.CSSStyleDeclaration();
  assert.equal(style.getPropertyValue("--secondary-color"), "");
  assert.equal(style.getPropertyValue("--secondary-color").trim() || "#f5f5f5", "#f5f5f5");
  assert.equal(style.getPropertyValue("color"), "rgb(0, 0, 0)");
});
