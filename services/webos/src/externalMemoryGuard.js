"use strict";

// Node lets about 64 MB of dead buffers pile up before it collects them. While
// a torrent streams that doubles the engine's memory and webOS restarts the app.
var CHECK_MS = 1000;
var GROWTH_BYTES = 12 * 1024 * 1024;
var timer = null;

function resolveGc() {
  try {
    require("v8").setFlagsFromString("--expose_gc");
    var gc = require("vm").runInNewContext("gc");
    return typeof gc === "function" ? gc : null;
  } catch (_) {
    return null;
  }
}

function createExternalMemoryCheck(gc, readExternal) {
  var floor = readExternal();
  return function check() {
    var external = readExternal();
    if (external < floor) floor = external;
    if (external - floor < GROWTH_BYTES) return false;
    gc();
    floor = readExternal();
    return true;
  };
}

function startExternalMemoryGuard() {
  if (timer) return true;
  var gc = resolveGc();
  if (!gc) return false;
  timer = setInterval(
    createExternalMemoryCheck(gc, function () {
      return process.memoryUsage().external;
    }),
    CHECK_MS
  );
  // The guard must never keep an idle service alive.
  timer.unref();
  return true;
}

module.exports = {
  createExternalMemoryCheck: createExternalMemoryCheck,
  startExternalMemoryGuard: startExternalMemoryGuard
};
