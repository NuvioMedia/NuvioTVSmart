import assert from "node:assert/strict";
import test from "node:test";
import { Platform } from "../../platform/index.js";
import { WebOsLunaService } from "../../platform/webos/webosLunaService.js";
import { createPlayerControllerMethods02 } from "./playerControllerMethods-02-is-likely-direct-file-url.js";
import { createStreamScreenMethods11 } from "../../ui/screens/stream/streamScreenMethods-11-cleanup.js";
import { PlayerController } from "./playerController.js";

test("the source list starts the webOS service each time and keeps it running until it closes", (t) => {
  const calls = [];
  t.mock.method(Platform, "isWebOS", () => true);
  t.mock.method(Platform, "getName", () => "webos");
  t.mock.method(Platform, "getWebOsMajorVersion", () => 5);
  t.mock.method(WebOsLunaService, "isAvailable", () => true);
  t.mock.method(WebOsLunaService, "request", async (_, { method }) => {
    calls.push(method);
    return { returnValue: true };
  });
  t.mock.method(WebOsLunaService, "subscribe", (_, { method }) => {
    calls.push(method);
    return { cancel: () => calls.push("cancel") };
  });

  const player = createPlayerControllerMethods02();
  player.warmWebOsPlaybackService();
  player.warmWebOsPlaybackService();
  assert.deepEqual(calls, ["playbackServiceKeepAlive", "status", "status"]);
  player.stopWebOsServiceKeepAlive();
  assert.equal(calls.pop(), "cancel");

  Platform.isWebOS.mock.mockImplementation(() => false);
  player.warmWebOsPlaybackService();
  assert.equal(calls.length, 3);
});

test("closing the source list releases the webOS service", (t) => {
  const stop = t.mock.method(PlayerController, "stopWebOsServiceKeepAlive", () => {});
  const screen = new Proxy(createStreamScreenMethods11(), {
    get: (target, key) =>
      key in target ? target[key] : /^(unbind|cancel|stop)/.test(String(key)) ? () => {} : undefined
  });
  screen.cleanup();
  assert.equal(stop.mock.callCount(), 1);
});
