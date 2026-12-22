import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key))
};

const { LayoutPreferences } = await import("../../data/local/layoutPreferences.js");
const { syncSidebarStateClasses } =
  await import("./sidebarNavigationHelpers-01-root-sidebar-items.js");
const { renderModernSidebar } =
  await import("./sidebarNavigationHelpers-02-get-sidebar-avatar-catalog.js");

test("Hide Floating Pill is kept with the modern sidebar", () => {
  LayoutPreferences.set({ modernSidebar: true, collapseSidebar: true });
  assert.equal(LayoutPreferences.get().collapseSidebar, true);
});

test("Hide Floating Pill removes the pill and keeps the sidebar panel", () => {
  const shown = renderModernSidebar({ layout: { modernSidebar: true } });
  const hidden = renderModernSidebar({ layout: { modernSidebar: true, collapseSidebar: true } });
  assert.match(shown, /modern-sidebar-pill"/);
  assert.doesNotMatch(hidden, /modern-sidebar-pill/);
  assert.match(hidden, /modern-sidebar-panel/);
  assert.match(hidden, /data-nav-index="0"/);
});

test("The shell is marked only when the modern sidebar has no pill", () => {
  const marked = (selectors) => {
    const classes = new Set();
    const node = { classList: { contains: () => false }, getAttribute: () => null };
    syncSidebarStateClasses({
      matches: () => true,
      querySelector: (selector) => (selectors.includes(selector) ? node : null),
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) }
    });
    return classes.has("has-hidden-pill");
  };
  assert.equal(marked([".modern-sidebar-shell"]), true);
  assert.equal(marked([".modern-sidebar-shell", ".modern-sidebar-pill"]), false);
  assert.equal(marked([".root-sidebar-legacy"]), false);
});
