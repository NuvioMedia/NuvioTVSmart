/* global module, require, process */
// Tizen keeps a Web Service process in memory across package updates and
// self-update reloads. Exit when this service's files or the selected service
// snapshot change so the next launch picks up the new code instead of the
// module that was loaded at process start.
module.exports = function watchServiceRefresh(options) {
  var opts = options || {};
  var fs = opts.fs || require("fs");
  var path = opts.path || require("path");
  var intervalMs = Number(opts.intervalMs) > 0 ? Number(opts.intervalMs) : 8000;
  var root = opts.dir || __dirname;
  var depth = opts.depth === undefined ? 1 : opts.depth;
  var exit =
    opts.exit ||
    function () {
      process.exit(0);
    };
  var timer = null;

  function appendFileStamp(out, file) {
    try {
      var stat = fs.statSync(file);
      out.push(file + ":" + stat.size + ":" + stat.mtime.getTime());
    } catch (_) {}
  }

  function walk(dir, remainingDepth, out) {
    var names;
    try {
      names = fs.readdirSync(dir).sort();
    } catch (_) {
      return;
    }
    for (var index = 0; index < names.length; index += 1) {
      var fullPath = path.join(dir, names[index]);
      var stat;
      try {
        stat = fs.statSync(fullPath);
      } catch (_) {
        continue;
      }
      if (stat.isFile()) {
        out.push(fullPath + ":" + stat.size + ":" + stat.mtime.getTime());
      } else if (stat.isDirectory() && remainingDepth > 0) {
        walk(fullPath, remainingDepth - 1, out);
      }
    }
  }

  function appendSnapshotPointer(out) {
    try {
      var tizenRuntime = opts.tizen || (typeof tizen !== "undefined" && tizen ? tizen : null);
      var filesystem = tizenRuntime && tizenRuntime.filesystem;
      var uri =
        opts.privateUri || (filesystem && filesystem.toURI ? filesystem.toURI("wgt-private") : "");
      var directory = decodeURIComponent(String(uri || "").replace(/^file:\/\//, ""));
      if (!directory) return;
      var names = fs.readdirSync(directory);
      for (var index = 0; index < names.length; index += 1) {
        if (!/^nuvio-services-.*\.json$/.test(names[index])) continue;
        var pointerPath = path.join(directory, names[index]);
        appendFileStamp(out, pointerPath);
        try {
          out.push(fs.readFileSync(pointerPath, "utf8"));
        } catch (_) {}
      }
    } catch (_) {}
  }

  function fingerprint() {
    var parts = [];
    walk(root, depth, parts);
    appendSnapshotPointer(parts);
    return parts.join("|");
  }

  var initial = fingerprint();
  timer = setInterval(function () {
    var current = fingerprint();
    if (!current || !initial || current === initial) return;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    try {
      if (typeof opts.onChange === "function") opts.onChange();
    } catch (_) {}
    try {
      exit();
    } catch (_) {}
  }, intervalMs);
  if (timer && typeof timer.unref === "function") timer.unref();

  return {
    fingerprint: fingerprint,
    stop: function () {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  };
};
