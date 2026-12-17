import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ??= {
  getItem: () => null,
  setItem() {},
  removeItem() {},
  key: () => null,
  length: 0
};
const { createSupportersContributorsScreenMethods02 } =
  await import("./supportersContributorsScreenMethods-02-render-contributor-card.js");

function node(top, card) {
  return {
    dataset: { action: "showMembershipQr" },
    classList: { contains: () => false },
    getAttribute: () => null,
    getBoundingClientRect: () => ({ left: 0, top, width: 300, height: 60 }),
    closest: (selector) =>
      selector === ".supporters-membership-card"
        ? card
        : selector === ".supporters-brand-face"
          ? card.front
          : null
  };
}

test("up/down/left from the membership card never jump into the list beside it", () => {
  const card = { front: { querySelectorAll: () => [refresh, primary] } };
  const refresh = node(800, card);
  const primary = node(900, card);
  const screen = {
    ...createSupportersContributorsScreenMethods02(),
    container: {
      querySelector: (selector) => (selector.includes("contributors") ? "contributors-tab" : null)
    },
    selectedTab: "contributors",
    dialog: null
  };
  assert.equal(screen.getDirectionalTarget(primary, "down"), null);
  assert.equal(screen.getDirectionalTarget(primary, "up"), refresh);
  assert.equal(screen.getDirectionalTarget(primary, "left"), null);
  assert.equal(screen.getDirectionalTarget(primary, "right"), "contributors-tab");
});

test("up from Retry returns to the selected tab, not a neighbouring one", () => {
  const retry = { dataset: { action: "retry" }, closest: () => null };
  const screen = {
    ...createSupportersContributorsScreenMethods02(),
    container: {
      querySelector: (selector) =>
        selector.includes('"contributors"') ? "contributors-tab" : "other"
    },
    selectedTab: "contributors",
    dialog: null
  };
  assert.equal(screen.getDirectionalTarget(retry, "up"), "contributors-tab");
  assert.equal(screen.getDirectionalTarget(retry, "down"), null);
});
