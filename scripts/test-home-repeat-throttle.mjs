import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

function setup({ legacy = false, constrained = false, legacyTizen = false, fast = true } = {}) {
  const state = { fast, reads: 0 };
  const context = vm.createContext({
    internals: {
      isFastHorizontalNavigationEnabled: () => {
        state.reads += 1;
        return state.fast;
      },
      MODERN_HOME_CONSTANTS: { keyRepeatThrottleMs: 80, verticalKeyRepeatThrottleMs: 112 },
      Platform: { isBrowser: () => false }
    },
    document: {
      body: { classList: { contains: (name) => name === "legacy-tizen" && legacyTizen } }
    }
  });
  const source = readFileSync(
    new URL(
      "../js/ui/screens/home/homeScreenMethods-03-is-scroll-animation-active.js",
      import.meta.url
    ),
    "utf8"
  )
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export function", "function");
  const screen = vm.runInContext(`${source}\ncreateHomeScreenMethods03()`, context);
  screen.isLegacyTvRuntime = () => legacy;
  screen.isPerformanceConstrained = () => constrained;
  return { screen, state };
}

for (const [options, horizontal, vertical] of [
  [{ legacy: true, constrained: true, legacyTizen: true }, 120, 120],
  [{ legacy: true }, 120, 120],
  [{ constrained: true }, 100, 112],
  [{ legacyTizen: true }, 80, 112]
]) {
  test(`Home repeats skip the fast navigation setting where it cannot apply: ${JSON.stringify(options)}`, () => {
    const { screen, state } = setup(options);
    assert.equal(screen.getDirectionalRepeatThrottleMs("right"), horizontal);
    assert.equal(screen.getDirectionalRepeatThrottleMs("left"), horizontal);
    assert.equal(screen.getDirectionalRepeatThrottleMs("down"), vertical);
    assert.equal(state.reads, 0);
  });
}

test("Home repeats follow the fast navigation setting at once on eligible devices", () => {
  const { screen, state } = setup({ fast: false });
  assert.equal(screen.getDirectionalRepeatThrottleMs("right"), 80);
  state.fast = true;
  assert.equal(screen.getDirectionalRepeatThrottleMs("right"), 48);
  assert.equal(screen.getDirectionalRepeatThrottleMs("left"), 48);
  assert.equal(state.reads, 3);
  assert.equal(screen.getDirectionalRepeatThrottleMs("up"), 112);
  assert.equal(state.reads, 3);
});
