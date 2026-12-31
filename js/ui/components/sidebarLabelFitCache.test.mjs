import assert from "node:assert/strict";
import test from "node:test";
import {
  fitRootSidebarText,
  fitSidebarLabel
} from "./sidebarNavigationHelpers-01-root-sidebar-items.js";

test("the sidebar labels share the size of the longest one", () => {
  const prevGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ fontSize: "32px" });
  try {
    const makeNode = (className, textContent, widthPerFontPx) => ({
      isConnected: true,
      className,
      textContent,
      style: { fontSize: "" },
      clientWidth: 160,
      matches: (selector) => selector === `.${className}`,
      getBoundingClientRect: () => ({ width: 160 }),
      get scrollWidth() {
        return Math.round((Number.parseFloat(this.style.fontSize) || 32) * widthPerFontPx);
      }
    });
    const labels = [
      makeNode("home-nav-label", "Główna", 3.5),
      makeNode("home-nav-label", "Kalendarz", 5.02),
      makeNode("home-nav-label", "Ustawienia", 5.55)
    ];
    const profileName = makeNode("modern-sidebar-profile-name", "Jan", 2);
    const container = { querySelectorAll: () => [...labels, profileName] };

    for (const pass of ["first", "repeated"]) {
      fitRootSidebarText(container);
      const sizes = new Set(labels.map((label) => label.style.fontSize));
      assert.equal(sizes.size, 1, `${pass} fit leaves one size`);
      assert.ok(Number.parseFloat([...sizes][0]) < 32, `${pass} fit follows the longest label`);
      assert.ok(labels.every((label) => label.scrollWidth <= label.clientWidth));
      assert.equal(profileName.style.fontSize, "", "other sidebar text keeps its own size");
    }

    const short = [makeNode("home-nav-label", "Home", 2), makeNode("home-nav-label", "Search", 3)];
    fitRootSidebarText({ querySelectorAll: () => short });
    assert.deepEqual(
      short.map((label) => label.style.fontSize),
      ["", ""],
      "labels that all fit keep the CSS size"
    );
  } finally {
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});

test("fitSidebarLabel caches repeated non-empty labels to skip binary-search layout reads", () => {
  const prevGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ fontSize: "36px" });
  try {
    let scrollReads = 0;
    const makeNode = (text, width = 100) => ({
      isConnected: true,
      className: "modern-sidebar-nav-label",
      textContent: text,
      style: { fontSize: "" },
      clientWidth: Math.round(width),
      getBoundingClientRect: () => ({ width }),
      get scrollWidth() {
        scrollReads += 1;
        const size = Number.parseFloat(this.style.fontSize) || 36;
        return Math.round(size * 4);
      }
    });

    const node1 = makeNode("SettingsLabel");
    assert.equal(fitSidebarLabel(node1, 14), true);
    const readsAfterFirst = scrollReads;
    assert.equal(readsAfterFirst > 1, true);

    assert.equal(fitSidebarLabel(node1, 14), true);
    assert.equal(scrollReads, readsAfterFirst, "repeat call on same node skips binary search");

    const node2 = makeNode("SettingsLabel");
    assert.equal(fitSidebarLabel(node2, 14), true);
    assert.equal(node2.style.fontSize, node1.style.fontSize);
    assert.equal(scrollReads, readsAfterFirst, "matching label+width hits shared cache");

    const narrower = makeNode("SettingsLabel", 99.9);
    assert.equal(fitSidebarLabel(narrower, 14), true);
    assert.notEqual(scrollReads, readsAfterFirst, "a different slot width is measured again");
    assert.ok(
      Number.parseFloat(narrower.style.fontSize) <= Number.parseFloat(node1.style.fontSize),
      "a narrower slot never reuses the wider fit"
    );
  } finally {
    globalThis.getComputedStyle = prevGetComputedStyle;
  }
});
