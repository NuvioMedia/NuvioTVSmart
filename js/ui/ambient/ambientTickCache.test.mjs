import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("AmbientMode.tick avoids redundant AmbientModeStore.get calls while localStorage and profile stay unchanged", async () => {
  const source =
    (await readFile(new URL("./ambientMode.js", import.meta.url), "utf8"))
      .replace(/^import .*;$/gm, "")
      .replace(/export const /g, "const ") + "\nglobalThis.subject = AmbientMode;";

  let storeReads = 0;
  let rawSettingText = '{"enabled":true}';
  let profileId = "1";
  let settings = { enabled: true, timeoutMinutes: 5, catalogKeys: [] };

  const context = vm.createContext({
    Event,
    setTimeout: () => 1,
    clearTimeout() {},
    performance: { now: () => 1000 },
    console: { warn() {} },
    document: { hidden: false },
    localStorage: { getItem: (k) => (k === "ambientModeSettings" ? rawSettingText : null) },
    Platform: { isWebOS: () => false, isTizen: () => false },
    TizenScreenSaver: { block() {}, unblock() {} },
    isAmbientTrailerPlaying: () => false,
    Router: { getCurrent: () => "home", getCurrentScreen: () => null },
    ProfileManager: { getActiveProfileId: () => profileId },
    AmbientModeStore: {
      get: () => {
        storeReads += 1;
        return settings;
      }
    },
    loadAmbientSlides: () => new Promise(() => {})
  });
  context.globalThis = context;
  vm.runInContext(source, context);

  const ambient = context.subject;
  ambient.dismiss = () => {};
  ambient.show = () => {};

  for (let i = 0; i < 5; i += 1) {
    ambient.tick();
  }
  assert.equal(storeReads, 1, "repeated ticks with unchanged localStorage must read settings once");

  rawSettingText = '{"enabled":true,"timeoutMinutes":10}';
  settings = { enabled: true, timeoutMinutes: 10, catalogKeys: [] };
  ambient.tick();
  assert.equal(storeReads, 2, "external settings edit invalidates tick cache");

  profileId = "2";
  ambient.tick();
  assert.equal(storeReads, 3, "profile change invalidates tick cache");
});

test("AmbientMode slows its chained idle tick on constrained runtimes and keeps the 1s cadence elsewhere", async () => {
  const source =
    (await readFile(new URL("./ambientMode.js", import.meta.url), "utf8"))
      .replace(/^import .*;$/gm, "")
      .replace(/export const /g, "const ") + "\nglobalThis.subject = AmbientMode;";

  const loadAmbient = (constrained) => {
    const timers = [];
    let clock = 0;
    const context = vm.createContext({
      Event,
      setTimeout: (callback, delay) => {
        const timer = { callback, delay, at: clock + delay, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (timer) => {
        if (timer) timer.cleared = true;
      },
      setInterval: () => {
        throw new Error("AmbientMode must use the chained timeout scheduler");
      },
      clearInterval() {},
      performance: { now: () => clock },
      console: { warn() {} },
      document: { hidden: false, addEventListener() {} },
      window: { addEventListener() {} },
      localStorage: { getItem: () => '{"enabled":false}' },
      Platform: { isWebOS: () => false, isTizen: () => false },
      TizenScreenSaver: { block() {}, unblock() {} },
      getTvRuntimePerformanceProfile: () => ({ isPerformanceConstrained: constrained }),
      isAmbientTrailerPlaying: () => false,
      Router: { getCurrent: () => "home", getCurrentScreen: () => null },
      ProfileManager: { getActiveProfileId: () => "1" },
      AmbientModeStore: { get: () => ({ enabled: false, timeoutMinutes: 5, catalogKeys: [] }) },
      loadAmbientSlides: () => new Promise(() => {})
    });
    vm.runInContext(source, context);
    const ambient = context.subject;
    ambient.dismiss = () => {};
    let ticks = 0;
    const originalTick = ambient.tick;
    ambient.tick = function tick() {
      ticks += 1;
      return originalTick.call(this);
    };
    return {
      ambient,
      timers,
      get ticks() {
        return ticks;
      },
      advance(ms) {
        clock += ms;
      }
    };
  };

  const constrained = loadAmbient(true);
  constrained.ambient.start();
  assert.equal(constrained.timers.length, 1);
  assert.equal(constrained.timers[0].delay, 3000);
  constrained.advance(3000);
  constrained.timers[0].callback();
  assert.equal(
    constrained.ticks,
    2,
    "the start tick ran immediately and the chained tick ran next"
  );
  assert.equal(constrained.timers.length, 2);
  assert.equal(constrained.timers[1].delay, 3000, "subsequent constrained ticks stay slowed");

  const regular = loadAmbient(false);
  regular.ambient.start();
  assert.equal(regular.timers[0].delay, 1000);
  regular.advance(1000);
  regular.timers[0].callback();
  assert.equal(regular.ticks, 2);
  assert.equal(regular.timers[1].delay, 1000);
});
