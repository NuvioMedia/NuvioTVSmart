import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = (
  await readFile(new URL("./homeScreenMethods-04-get-hero-focus-delay.js", import.meta.url), "utf8")
)
  .replace(/^import [\s\S]*?";$/m, "")
  .replace(/^import [^;]+;$/gm, "")
  .replace(/^export /gm, "");

function buildScreen() {
  const timers = [];
  const context = vm.createContext({
    console,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    },
    clearInterval: () => {},
    internals: {
      HERO_ROTATE_INTERVAL_MS: 10000,
      preloadHeroAssets: () => new Promise(() => {}),
      buildHeroIdentity: () => ""
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.api = createHomeScreenMethods04();`, context);
  const screen = Object.assign(Object.create(context.api), {
    layoutMode: "classic",
    isPerformanceConstrained: () => false,
    heroCandidates: [{ id: "a" }, { id: "b" }, { id: "c" }],
    heroIndex: 0,
    heroDescriptionScrollHolding: false,
    getEnrichedHero: (hero) => hero
  });
  const pending = () => timers.filter((timer) => !timer.cleared);
  const fire = () => {
    const [timer] = pending();
    timer.cleared = true;
    timer.fn();
  };
  return { screen, pending, fire };
}

test("the Classic hero advances every interval even while it has focus", () => {
  const { screen, pending, fire } = buildScreen();
  screen.startHeroRotation();
  assert.deepEqual(
    pending().map((timer) => timer.ms),
    [10000]
  );
  fire();
  assert.equal(screen.heroIndex, 1);
  assert.deepEqual(
    pending().map((timer) => timer.ms),
    [10000]
  );
});

test("a manual change restarts the interval and a scrolling description holds the slide", () => {
  const { screen, pending, fire } = buildScreen();
  screen.startHeroRotation();
  screen.rotateHero(-1);
  assert.equal(screen.heroIndex, 2);
  assert.equal(pending().length, 1);
  screen.heroDescriptionScrollHolding = true;
  fire();
  assert.equal(screen.heroIndex, 2);
  screen.heroDescriptionScrollHolding = false;
  fire();
  assert.equal(screen.heroIndex, 0);
});
