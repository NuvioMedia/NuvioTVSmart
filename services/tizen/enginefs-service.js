/* global module, require, process */
"use strict";

var SERVICE_TAG = "[Nuvio Tizen EngineFS]";
var started = false;
var trackedHttpServers = [];
var tizenMediaRuntimePatch = require("./runtime/tizen-media-runtime-patch.cjs");
var serviceRefreshWatch = null;

function isLoopbackAddress(value) {
  var address = String(value || "")
    .trim()
    .toLowerCase();
  if (!address) return false;
  address = address.split("%", 1)[0];
  if (address === "::1" || address === "0:0:0:0:0:0:0:1") return true;
  address = address.replace(/^::ffff:/, "");
  return /^127(?:\.\d{1,3}){3}$/.test(address);
}

function isLoopbackRequest(request) {
  var socket = request && (request.socket || request.connection);
  return isLoopbackAddress(socket && socket.remoteAddress);
}

function wrapTizenLoopbackListener(listener) {
  if (typeof listener !== "function" || listener.__nuvioLoopbackWrapped) {
    return listener;
  }
  var wrapped = function (request, response) {
    if (!isLoopbackRequest(request)) {
      if (response && !response.headersSent) {
        response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      }
      if (response) {
        response.end("Loopback clients only");
      }
      return;
    }
    return listener.apply(this, arguments);
  };
  wrapped.__nuvioLoopbackWrapped = true;
  return wrapped;
}

function installTizenLoopbackHttpGuard() {
  var http = require("http");
  var originalCreateServer = http.createServer;
  http.createServer = function () {
    var args = Array.prototype.slice.call(arguments);
    if (typeof args[0] === "function") {
      args[0] = wrapTizenLoopbackListener(args[0]);
    } else if (typeof args[1] === "function") {
      args[1] = wrapTizenLoopbackListener(args[1]);
    }
    var server = originalCreateServer.apply(http, args);
    trackedHttpServers.push(server);
    if (module.exports.onListening) {
      server.once("listening", function () {
        if (server.address().port === Number(process.env.PORT)) module.exports.onListening();
      });
    }
    ["on", "addListener", "once", "prependListener"].forEach(function (methodName) {
      if (typeof server[methodName] !== "function") {
        return;
      }
      var original = server[methodName];
      server[methodName] = function (eventName, listener) {
        if (eventName === "request" && typeof listener === "function") {
          return original.call(this, eventName, wrapTizenLoopbackListener(listener));
        }
        return original.apply(this, arguments);
      };
    });
    return server;
  };
  return function restore() {
    http.createServer = originalCreateServer;
  };
}

function warn() {
  var args = Array.prototype.slice.call(arguments);
  args.unshift(SERVICE_TAG);
  console.warn.apply(console, args);
}

function diagnosticError(error) {
  var details = {
    name: error && error.name ? String(error.name) : "Error",
    message: error && error.message ? String(error.message) : String(error || "Unknown error")
  };
  if (error && error.code) details.code = String(error.code);
  if (error && error.stack) details.stack = String(error.stack).slice(0, 1600);
  return details;
}

function diagnostic() {
  // Diagnostic console output is intentionally disabled in normal builds.
}

function loadTizenMediaRuntime() {
  // Tizen's Web Service runtime exposes CommonJS, but older firmware builds
  // may not expose Node's Module loader helpers. Keep the original require()
  // path as a compatibility fallback for those runtimes.
  var runtimeFs;
  var runtimePath;
  var RuntimeModule;
  try {
    runtimeFs = require("fs");
    runtimePath = require("path");
    RuntimeModule = require("module");
  } catch (_) {
    return require("./runtime/media-http.cjs");
  }

  if (
    !runtimeFs ||
    typeof runtimeFs.readFileSync !== "function" ||
    !runtimePath ||
    typeof runtimePath.join !== "function" ||
    !RuntimeModule ||
    typeof RuntimeModule !== "function" ||
    typeof RuntimeModule._nodeModulePaths !== "function"
  ) {
    return require("./runtime/media-http.cjs");
  }

  var filename = runtimePath.join(__dirname, "runtime", "media-http.cjs");
  var source = runtimeFs.readFileSync(filename, "utf8");
  var mod = new RuntimeModule(filename, module);
  mod.filename = filename;
  mod.paths = RuntimeModule._nodeModulePaths(runtimePath.dirname(filename));
  mod._compile(tizenMediaRuntimePatch.buildTizenMediaRuntimeSource(source, filename), filename);
  return mod.exports;
}

function probeNodeRuntime() {
  var requiredModules = [
    "fs",
    "http",
    "net",
    "dgram",
    "stream",
    "events",
    "path",
    "url",
    "crypto",
    "buffer"
  ];
  var missing = [];
  var loaded = [];
  requiredModules.forEach(function (moduleName) {
    try {
      require(moduleName);
      loaded.push(moduleName);
    } catch (error) {
      missing.push(moduleName + ": " + (error && error.message ? error.message : String(error)));
    }
  });
  diagnostic("runtime probe", {
    requiredModules: requiredModules,
    loadedModules: loaded,
    missingModules: missing
  });
  if (missing.length) {
    var missingError = new Error("Missing Node-compatible modules: " + missing.join("; "));
    diagnostic("runtime probe failed", { error: diagnosticError(missingError) });
    throw missingError;
  }

  var http = require("http");
  var net = require("net");
  var dgram = require("dgram");
  if (typeof http.createServer !== "function") {
    throw new Error("http.createServer is unavailable");
  }
  if (typeof net.createServer !== "function") {
    throw new Error("net.createServer is unavailable");
  }
  if (typeof dgram.createSocket !== "function") {
    throw new Error("dgram.createSocket is unavailable");
  }
  diagnostic("runtime probe success", {
    httpCreateServer: true,
    netCreateServer: true,
    dgramCreateSocket: true
  });
}

function configureRuntimeEnv() {
  process.argv = Array.isArray(process.argv)
    ? process.argv
    : ["nuvio-enginefs-service", "runtime/media-http.cjs"];
  process.env = process.env || {};
  if (!process.env.HOME) {
    try {
      process.env.HOME = process.cwd ? process.cwd() : ".";
    } catch (_) {
      process.env.HOME = ".";
    }
  }
  try {
    if (!process.execPath) {
      process.execPath = process.env.HOME;
    }
  } catch (_) {
    // Some runtimes may expose process.execPath as read-only.
  }
  process.env.PORT = process.env.PORT || "2710";
  process.env.NO_CORS = "1";
  process.env.NO_HTTPS_SERVER = "1";
  process.env.HLS_V2_DISABLED = "1";
  process.env.CASTING_DISABLED = "1";
  process.env.LOCAL_ADDON_DISABLED = "1";
  process.env.NO_NETWORK_INTERFACES = process.env.NO_NETWORK_INTERFACES || "";
  diagnostic("runtime environment configured", {
    port: process.env.PORT,
    noCors: process.env.NO_CORS,
    noHttpsServer: process.env.NO_HTTPS_SERVER,
    hlsV2Disabled: process.env.HLS_V2_DISABLED,
    castingDisabled: process.env.CASTING_DISABLED,
    localAddonDisabled: process.env.LOCAL_ADDON_DISABLED
  });
}

function startEngineFsRuntime() {
  if (started) {
    diagnostic("start ignored", { reason: "runtime already requested" });
    return;
  }
  diagnostic("start begin", { runtimeModule: "./runtime/media-http.cjs" });
  probeNodeRuntime();
  configureRuntimeEnv();
  tizenMediaRuntimePatch.ensureRuntimeAppDirectory();
  started = true;
  require("./runtime/node-runtime-compat.cjs")({ Buffer: Buffer, stream: require("stream") });
  var restoreHttpGuard = installTizenLoopbackHttpGuard();
  try {
    loadTizenMediaRuntime();
  } finally {
    restoreHttpGuard();
    // AVPlay can expose text tracks without rendering them. Keep the fallback
    // extractors (and the DTS/TrueHD audio conversion) beside the existing
    // runtime so Tizen 4+ devices with the packaged web service can use them.
    // They do not depend on the media runtime: on a UE50RU7400 (Node 4.4.3)
    // the runtime throws ENOENT creating its downloads folder after 2710 is
    // already listening, which used to leave this server unstarted.
    require("./runtime/tx3g-subtitle-service.cjs").start();
    diagnostic("subtitle service start requested", { port: process.env.PORT });
  }
  diagnostic("EngineFS runtime module loaded", { port: process.env.PORT });
}

// Closing the listener before /removeAll completes makes the request fail, so
// keep the runtime alive until the cache cleanup answered or gave up.
function requestRemoveAll(onDone) {
  var done = false;
  function finish() {
    if (done) return;
    done = true;
    if (typeof onDone === "function") onDone();
  }
  try {
    var http = require("http");
    var port = Number(process.env.PORT || 2710) || 2710;
    http
      .get("http://127.0.0.1:" + port + "/removeAll", function (response) {
        response.resume();
        response.on("end", finish);
        response.on("aborted", finish);
        response.on("error", finish);
      })
      .on("error", finish);
  } catch (_) {
    finish();
  }
}

function closeTrackedHttpServers() {
  trackedHttpServers.splice(0).forEach(function (server) {
    try {
      if (server && typeof server.close === "function") {
        server.close();
      }
    } catch (_) {}
  });
}

module.exports.onStart = function () {
  diagnostic("onStart", { service: "EngineFsService" });
  try {
    startEngineFsRuntime();
  } catch (error) {
    started = false;
    diagnostic("onStart failed", { error: diagnosticError(error) });
    warn("local EngineFS runtime failed to start", error && error.stack ? error.stack : error);
  }
  if (!serviceRefreshWatch) {
    serviceRefreshWatch = require("./service-refresh-watch.cjs")({
      privateUri: module.exports.privateUri
    });
  }
};

function stopEngineFsRuntime() {
  diagnostic("onExit", { service: "EngineFsService", port: process.env.PORT || "2710" });
  if (serviceRefreshWatch) {
    serviceRefreshWatch.stop();
    serviceRefreshWatch = null;
  }
  started = false;
  try {
    require("./runtime/tx3g-subtitle-service.cjs").stop();
  } catch (_) {}
  requestRemoveAll(closeTrackedHttpServers);
}

// onExit is the documented Tizen Web Service lifecycle callback. Keep onStop
// as a harmless compatibility alias for older service runtimes.
module.exports.onExit = stopEngineFsRuntime;
module.exports.onStop = stopEngineFsRuntime;
