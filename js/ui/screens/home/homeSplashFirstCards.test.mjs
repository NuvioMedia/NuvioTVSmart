import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = (
  await readFile(new URL("./homeScreenMethods-04-get-hero-focus-delay.js", import.meta.url), "utf8")
)
  .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
  .replace(/^export /gm, "");

function release({ force = false, isStatic = true } = {}) {
  let ready = 0;
  let card = null;
  let route = "home";
  const frames = [];
  const timers = [];
  const internals = new Proxy(
    { HOME_STABLE_GATE_TIMEOUT_MS: 5000, Router: { getCurrent: () => route } },
    { get: (target, key) => (key in target ? target[key] : () => {}) }
  );
  const api = new Function(
    "internals",
    "document",
    "requestAnimationFrame",
    "setTimeout",
    "clearTimeout",
    "globalThis",
    `${source}\nreturn createHomeScreenMethods04();`
  )(
    internals,
    {
      getElementById: () => ({ classList: { contains: () => isStatic } }),
      querySelector: () => card
    },
    (run) => frames.push(run),
    (run, ms) => timers.push({ run, ms }),
    () => {},
    {
      NuvioBootGuard: {
        isSplashVisible: () => true,
        isActive: () => false,
        ready: () => (ready += 1)
      }
    }
  );
  Object.assign(Object.create(api), {
    continueWatchingInitialResolved: true,
    homeGateStartedAt: Date.now(),
    cancelInitialHomeLoadTimeout() {}
  }).releaseInitialHomeLoading({ force });
  return {
    ready: () => ready,
    frame: () => frames.shift()?.(),
    draw: () => (card = {}),
    leave: () => (route = "detail"),
    timers
  };
}

test("the static splash stays until the first card is drawn", () => {
  const home = release();
  home.frame();
  assert.equal(home.ready(), 0);
  home.draw();
  home.frame();
  assert.equal(home.ready(), 1);
});

test("the wait for cards ends at its limit and when Home is left", () => {
  const slow = release();
  assert.ok(slow.timers[0].ms <= 3000);
  slow.timers[0].run();
  assert.equal(slow.ready(), 1);
  const left = release();
  left.leave();
  left.frame();
  assert.equal(left.ready(), 1);
});

test("a forced release and the animated intro do not wait", () => {
  assert.equal(release({ force: true }).ready(), 1);
  assert.equal(release({ isStatic: false }).ready(), 1);
});
