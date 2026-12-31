import assert from "node:assert/strict";
import test from "node:test";

globalThis.window = globalThis;
globalThis.document = {
  getElementById: () => null,
  addEventListener() {},
  documentElement: { classList: { contains: () => false } }
};
const frames = new Map();
let nextFrame = 0;
globalThis.requestAnimationFrame = (callback) => {
  frames.set((nextFrame += 1), callback);
  return nextFrame;
};
globalThis.cancelAnimationFrame = (id) => frames.delete(id);
const runFrames = () => {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback());
};

const { ConsoleDebugScreen } = await import("./consoleDebugScreen.js");
const { PluginServiceClient } = await import("../../../platform/pluginServiceClient.js");
const { ingestConsoleDebugEvents } =
  await import("../../../core/diagnostics/consoleDebugBuffer.js");
const { Router } = await import("../../navigation/routerState.js");
const { ScreenUtils } = await import("../../navigation/screen.js");

const container = { addEventListener() {}, removeEventListener() {}, querySelector: () => null };

function openScreen(t, diagnostics) {
  let renders = 0;
  document.getElementById = () => container;
  t.mock.method(ScreenUtils, "show", () => {});
  t.mock.method(ScreenUtils, "hide", () => {});
  Router.getCurrent = () => "debugConsole";
  t.mock.method(ConsoleDebugScreen, "render", async () => {
    renders += 1;
  });
  t.mock.method(PluginServiceClient, "diagnostics", diagnostics);
  return () => renders;
}

test("the console opens without waiting for the service", async (t) => {
  const renders = openScreen(t, () => new Promise(() => {}));
  await ConsoleDebugScreen.mount();
  assert.equal(renders(), 1);
  ConsoleDebugScreen.cleanup();
});

test("a service log is drawn once and not after leaving the screen", async (t) => {
  const renders = openScreen(t, async () => ({}));
  await ConsoleDebugScreen.mount();
  const entries = (name) =>
    Array.from({ length: 200 }, (_, id) => ({
      id: `${name}${id}`,
      timestamp: id + 1,
      level: "warn",
      message: `${name} ${id}`
    }));
  ingestConsoleDebugEvents(entries("first"));
  runFrames();
  assert.equal(renders(), 2);
  ingestConsoleDebugEvents(entries("second"));
  ConsoleDebugScreen.cleanup();
  runFrames();
  assert.equal(renders(), 2);
});
