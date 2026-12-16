import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  SIDEBAR_EXIT_DURATION_MS,
  SIDEBAR_ROOT_ROUTES,
  createSidebarExitLayer,
  shouldAnimateSidebarExit,
  startSidebarExitTransition
} from "./sidebarExitTransition.js";

class FakeClassList {
  constructor(...names) {
    this.names = new Set(names);
  }
  add(...names) {
    names.forEach((name) => this.names.add(name));
  }
  remove(...names) {
    names.forEach((name) => this.names.delete(name));
  }
  contains(name) {
    return this.names.has(name);
  }
}

class FakeNode {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.className = "";
    this.classList = new FakeClassList();
    this.attributes = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.tabIndex = "0";
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  addEventListener(type, callback) {
    this.listeners[type] = callback;
  }
  emit(type, event = {}) {
    this.listeners[type]?.({ target: this, ...event });
  }
  cloneNode() {
    const clone = new FakeNode(this.tagName);
    clone.className = this.className;
    clone.classList = new FakeClassList(...this.classList.names, ...this.className.split(/\s+/).filter(Boolean));
    clone.attributes = { ...this.attributes };
    clone.children = this.children.map((child) => child.cloneNode(true));
    return clone;
  }
  querySelectorAll(selector) {
    if (selector === ".focusable, [tabindex]") {
      return [...this.children, ...this.children.flatMap((child) => child.querySelectorAll(selector))].filter(
        (node) => node.classList.contains("focusable") || node.hasAttribute("tabindex")
      );
    }
    return [];
  }
}

function createDocument({ reducedMotion = false } = {}) {
  const body = new FakeNode("body");
  return {
    body,
    defaultView: { matchMedia: () => ({ matches: reducedMotion }) },
    createElement: (tag) => new FakeNode(tag)
  };
}

function createSidebar() {
  const sidebar = new FakeNode("aside");
  sidebar.classList.add("home-sidebar", "root-sidebar-legacy");
  const focusable = new FakeNode("button");
  focusable.classList.add("focusable", "focused");
  sidebar.appendChild(focusable);
  return sidebar;
}

test("root to non-root navigation animates the sidebar out", () => {
  for (const root of SIDEBAR_ROOT_ROUTES) {
    assert.equal(shouldAnimateSidebarExit(root, "detail"), true, `${root} -> detail`);
    assert.equal(shouldAnimateSidebarExit(root, "search"), false, `${root} -> root`);
  }
  assert.equal(shouldAnimateSidebarExit("detail", "home"), false);
  assert.equal(shouldAnimateSidebarExit("player", "detail"), false);
});

test("the exit layer clones the sidebar, strips focus, and slides out once", () => {
  const document = createDocument();
  const sidebar = createSidebar();
  const frames = [];
  const timers = [];
  const cleared = [];
  const options = {
    requestAnimationFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
    setTimeout: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.length;
    },
    clearTimeout: (id) => cleared.push(id)
  };

  const transition = createSidebarExitLayer(document, sidebar, options);
  assert.ok(transition);
  assert.equal(document.body.children.length, 1);
  assert.equal(transition.layer.className, "home-shell nuvio-sidebar-exit-layer");
  assert.equal(transition.clone.parentNode, transition.layer);
  assert.equal(transition.clone.attributes["aria-hidden"], "true");
  assert.equal(transition.clone.children[0].hasAttribute("tabindex"), false);
  assert.equal(transition.clone.children[0].classList.contains("focused"), false);
  assert.equal(transition.clone.children[0].classList.contains("focusable"), false);
  assert.equal(transition.clone.classList.contains("focusable"), false);
  assert.equal(timers[0].delay, 700);

  frames[0]();
  assert.equal(transition.layer.classList.contains("is-leaving"), true);

  transition.clone.emit("transitionend", { target: transition.clone.children[0], propertyName: "width" });
  assert.equal(document.body.children.length, 1, "child motion does not end the exit");

  transition.clone.emit("transitionend", { target: transition.clone, propertyName: "opacity" });
  assert.equal(document.body.children.length, 0);
  assert.ok(cleared.length >= 2);
});

test("reduced motion or a missing sidebar skips the overlay", () => {
  const reduced = createDocument({ reducedMotion: true });
  const container = { querySelector: () => createSidebar() };
  assert.equal(startSidebarExitTransition(container, "home", "detail", reduced), null);
  assert.equal(reduced.body.children.length, 0);

  const normal = createDocument();
  assert.equal(startSidebarExitTransition({ querySelector: () => null }, "home", "detail", normal), null);
  assert.equal(startSidebarExitTransition(container, "home", "search", normal), null);
  assert.equal(normal.body.children.length, 0);
});

test("router calls the sidebar exit before hiding the previous root screen", async () => {
  const router = await readFile(new URL("./routerMethods-02-complete-route-return-back-guard.js", import.meta.url), "utf8");
  const exitIndex = router.indexOf("startSidebarExitTransition(this.routes[this.current]?.container, this.current, routeName)");
  const cleanupIndex = router.indexOf("this.routes[this.current].cleanup?.()", exitIndex);
  assert.ok(exitIndex >= 0 && cleanupIndex > exitIndex);
});

test("sidebar exit CSS matches Android TV duration and translation", async () => {
  const css = await readFile(new URL("../../../css/components-07.css", import.meta.url), "utf8");
  assert.equal(SIDEBAR_EXIT_DURATION_MS, 520);
  assert.match(css, /\.nuvio-sidebar-exit-layer\.is-leaving \.root-sidebar-legacy,\s*\.nuvio-sidebar-exit-layer\.is-leaving \.modern-sidebar-shell\s*\{[^}]*opacity:\s*0;[^}]*transform:\s*translateX\(-80px\);/);
  assert.match(css, /transition:\s*opacity 520ms cubic-bezier\(0\.4, 0, 0\.2, 1\),\s*transform 520ms cubic-bezier\(0\.4, 0, 0\.2, 1\)/);
});
