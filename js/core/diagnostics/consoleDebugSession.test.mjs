import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
const listeners = new Map();
const originalWarn = console.warn;
const originalError = console.error;
const originalInfo = console.info;
console.warn = () => {};
console.error = () => {};
console.info = () => {};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.addEventListener = (type, callback) => {
  if (!listeners.has(type)) listeners.set(type, []);
  listeners.get(type).push(callback);
};
globalThis.removeEventListener = () => {};

storage.set(
  "nuvio.consoleDebug.previousSession.v1",
  JSON.stringify({
    entries: [
      {
        level: "error",
        timestamp: 1000,
        isoTime: new Date(1000).toISOString(),
        source: "app",
        args: ["previous crash line"],
        message: "previous crash line"
      }
    ]
  })
);

const {
  getConsoleDebugEvents,
  getPreviousConsoleDebugEvents,
  ingestConsoleDebugEvents,
  flushConsoleDebugPreviousSession
} = await import(`./consoleDebugBuffer.js?session=${Date.now()}`);

test("previous session is loaded once and survives as a labelled event", () => {
  const previous = getPreviousConsoleDebugEvents();
  assert.equal(previous.length, 1);
  assert.equal(previous[0].message, "previous crash line");
  assert.equal(previous[0].previous, true);
  assert.equal(storage.has("nuvio.consoleDebug.previousSession.v1"), false);
});

test("uncaught errors, failed resources and unhandled rejections enter the console buffer", () => {
  const errorHandlers = listeners.get("error") || [];
  assert.ok(errorHandlers.length >= 1);
  for (const handler of errorHandlers) {
    handler({ message: "boom", filename: "app.js", lineno: 4, colno: 2, error: new Error("boom") });
    handler({ target: { tagName: "IMG", src: "https://cdn.example/a.jpg" } });
  }
  for (const handler of listeners.get("unhandledrejection") || []) {
    handler({ reason: new Error("rejected task") });
  }
  const messages = getConsoleDebugEvents().map((event) => event.message);
  assert.ok(messages.some((message) => message.includes("Uncaught boom")));
  assert.ok(messages.some((message) => message.includes("Failed to load <img>")));
  assert.ok(
    messages.some((message) => message.includes("Unhandled rejection: Error: rejected task"))
  );
});

test("service logs are merged, deduplicated and previous service logs stay marked", () => {
  const added = ingestConsoleDebugEvents(
    [
      { id: 1, level: "warn", timestamp: 3000, message: "service warning", source: "service" },
      { id: 2, level: "error", timestamp: 3001, message: "service error", source: "service" }
    ],
    { source: "service", keyPrefix: "service" }
  );
  assert.equal(added, 2);
  assert.equal(
    ingestConsoleDebugEvents(
      [{ id: 1, level: "warn", timestamp: 3000, message: "service warning", source: "service" }],
      { source: "service", keyPrefix: "service" }
    ),
    0,
    "the same service entry is not duplicated"
  );
  const events = getConsoleDebugEvents();
  assert.ok(
    events.some((event) => event.message === "service warning" && event.source === "service")
  );
  assert.equal(
    ingestConsoleDebugEvents(
      [{ id: 9, level: "error", timestamp: 900, message: "old service error", source: "service" }],
      { source: "service", keyPrefix: "service-previous", previous: true }
    ),
    1
  );
  assert.ok(
    getPreviousConsoleDebugEvents().some(
      (event) => event.message === "old service error" && event.previous === true
    )
  );
});

test("current warnings are mirrored for the next launch", () => {
  console.warn("persist me");
  flushConsoleDebugPreviousSession();
  const saved = JSON.parse(storage.get("nuvio.consoleDebug.previousSession.v1"));
  assert.ok(saved.entries.some((entry) => entry.message === "persist me"));
  assert.equal(
    saved.entries.some((entry) => entry.source === "service"),
    false
  );
});

test.after(() => {
  console.warn = originalWarn;
  console.error = originalError;
  console.info = originalInfo;
  delete globalThis.localStorage;
  delete globalThis.addEventListener;
  delete globalThis.removeEventListener;
});
