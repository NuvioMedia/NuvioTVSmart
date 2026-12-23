import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { createPlayerScreenMethods70 } =
  await import("./playerScreenMethods-70-on-pointer-activate.js");

test("a click on a party panel row runs its action once, only while the panel is open", async () => {
  const activated = [];
  const row = { closest: (selector) => (selector === "[data-party-action]" ? row : null) };
  const screen = {
    ...createPlayerScreenMethods70(),
    partyPanelVisible: true,
    isExternalFrameMode: () => false,
    isPostPlayVisible: () => false,
    isStartupErrorVisible: () => false,
    syncPointerFocus() {},
    activatePartyPanelAction: (node) => activated.push(node)
  };

  assert.equal(await screen.onPointerActivate(row, {}), true);
  assert.deepEqual(activated, [row]);

  screen.partyPanelVisible = false;
  assert.equal(await screen.onPointerActivate(row, {}), false);
  assert.equal(activated.length, 1);
});
