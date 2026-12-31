/*
 * Nuvio TV for Tizen: picks the code that runs at start-up.
 *
 * This file, index.html, config.xml, icon.png and the service entry points
 * stay as the installer wrote them. Everything else can be replaced by a newer
 * copy that the app downloads into its private storage (tizenSelfUpdate.js).
 * When such a copy is newer than this package, a <base> element points every
 * following relative URL (scripts, styles, workers, translations) at it.
 *
 * Watch every cold start, including previously healthy copies. ES3, no dependencies.
 */
(function (window, document) {
  "use strict";

  var SHELL = 3;
  var PACKAGE_VERSION = "__NUVIO_PACKAGE_VERSION__";
  var KEY = "nuvio.selfUpdate";
  var MAX_TRIALS = 2;
  var READY_TIMEOUT_MS = 60000;
  var POLL_MS = 500;

  function compare(a, b) {
    a = String(a || "0").split(".");
    b = String(b || "0").split(".");
    for (var i = 0; i < Math.max(a.length, b.length); i += 1) {
      var x = parseInt(a[i] || "0", 10) || 0;
      var y = parseInt(b[i] || "0", 10) || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  function read() {
    try {
      var state = JSON.parse(window.localStorage.getItem(KEY) || "null");
      return state && typeof state === "object" && !Array.isArray(state) ? state : {};
    } catch (error) {
      return {};
    }
  }

  function write(state) {
    try {
      var text = JSON.stringify(state);
      window.localStorage.setItem(KEY, text);
      return window.localStorage.getItem(KEY) === text;
    } catch (error) {
      return false;
    }
  }

  function usable(state, entry) {
    if (!entry || !/^\d+\.\d+\.\d+$/.test(entry.version)) return false;
    var dir = String(entry.dir || "");
    var suffix = "/nuvio-update/" + entry.version + "/";
    var fs = window.tizen && window.tizen.filesystem;
    if (fs && fs.toURI) {
      try {
        if (dir !== fs.toURI("wgt-private").replace(/\/$/, "") + suffix) return false;
      } catch (error) {
        return false;
      }
    }
    return (
      /^file:\/\/\/[^?#"<>]+\/$/.test(dir) &&
      dir.indexOf("..") < 0 &&
      dir.slice(-suffix.length) === suffix &&
      Number(entry.minShell || 1) <= SHELL &&
      compare(entry.version, PACKAGE_VERSION) > 0 &&
      !(state.bad && state.bad[entry.version])
    );
  }

  // Tizen 3/4 only have the asynchronous API. The last selection wins; a write
  // that fails leaves the previous services and is repeated at the next start.
  var selection = null;
  function selectServicesAsync(fs, name, text) {
    selection = text;
    function ignore() {}
    fs.resolve(
      "wgt-private",
      function (directory) {
        var file;
        try {
          try {
            file = directory.resolve(name);
          } catch (missing) {
            if (selection === "{}") return;
            file = directory.createFile(name);
          }
          file.openStream(
            "w",
            function (stream) {
              try {
                stream.write(selection);
              } catch (error) {}
              stream.close();
            },
            ignore,
            "UTF-8"
          );
        } catch (error) {}
      },
      ignore,
      "rw"
    );
  }

  function selectServices(entry) {
    var fs = window.tizen && window.tizen.filesystem;
    if (!fs || !(fs.openFile || fs.resolve)) return !(entry && entry.services);
    var name = "nuvio-services-" + PACKAGE_VERSION + ".json";
    var path = "wgt-private/" + name;
    var text = JSON.stringify(
      entry && entry.services ? { version: entry.version, digest: entry.digest } : {}
    );
    try {
      if (!fs.openFile) {
        selectServicesAsync(fs, name, text);
        return true;
      }
      if (!(entry && entry.services) && !fs.pathExists(path)) return true;
      var handle = fs.openFile(path, "w");
      try {
        handle.writeString(text);
      } finally {
        handle.close();
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  function discard(state, entry, reason) {
    if (!state.bad || typeof state.bad !== "object") state.bad = {};
    state.bad[entry.version] = reason;
    if (state.next && state.next.version === entry.version) state.next = null;
    if (state.active && state.active.version === entry.version) {
      state.active = state.previous;
      state.previous = null;
      state.announced = state.active ? state.active.version : null;
    }
    state.trials = 0;
  }

  var state = read();
  var candidate = null;
  var trial = false;
  var installed = state.packageVersion;
  var stamp = 0;
  try {
    stamp = window.tizen.application.getCurrentApplication().appInfo.installDate.getTime();
  } catch (error) {}
  if (
    (installed && installed !== PACKAGE_VERSION) ||
    (stamp && state.stamp && stamp !== state.stamp) ||
    (!installed &&
      ((state.active && state.active.minShell < 2) || (state.next && state.next.minShell < 2)))
  ) {
    // An explicit package install supersedes any queued or active download.
    // Automatic installs stay off by default and pause after a downgrade.
    var downgraded =
      compare(installed, PACKAGE_VERSION) > 0 ||
      !!(state.active && compare(state.active.version, PACKAGE_VERSION) > 0);
    state = { autoInstall: state.autoInstall === true && !downgraded };
  }
  state.packageVersion = PACKAGE_VERSION;
  if (stamp) state.stamp = stamp;
  for (var attempt = 0; attempt < 3; attempt++) {
    trial = usable(state, state.next);
    candidate = trial ? state.next : usable(state, state.active) ? state.active : null;
    if (!candidate) break;
    state.trials = (Number(state.trials) || 0) + 1;
    if (state.trials <= MAX_TRIALS && selectServices(candidate)) break;
    discard(state, candidate, "startup unavailable");
    candidate = null;
  }
  // Never run an overlay if the crash counter cannot be persisted.
  var persisted = write(state);
  if (!persisted) {
    candidate = null;
    trial = false;
  }
  if (!candidate) selectServices(null);

  var api = {
    shell: SHELL,
    packageVersion: PACKAGE_VERSION,
    packageBase: String(window.location.href)
      .replace(/[?#].*$/, "")
      .replace(/[^/]*$/, ""),
    running: candidate ? candidate.version : PACKAGE_VERSION,
    dir: candidate ? candidate.dir : "",
    fromUpdate: !!candidate,
    trial: trial,
    persisted: persisted,
    compare: compare,
    read: read,
    write: write
  };
  window.NuvioUpdateLoader = api;

  if (!candidate) {
    return;
  }

  // Every relative URL parsed after this line resolves into the update.
  document.write('<base href="' + candidate.dir.replace(/"/g, "%22") + '">');

  var finished = false;
  var visibleMs = 0;

  function finish(ok, reason) {
    if (finished) return;
    finished = true;
    window.clearInterval(timer);
    var current = read();
    if (ok) {
      if (trial) current.previous = current.active || null;
      current.active = candidate;
      if (current.next && current.next.version === candidate.version) current.next = null;
      current.trials = 0;
      write(current);
      return;
    }
    discard(current, candidate, String(reason || "failed").slice(0, 200));
    if (!write(current)) {
      // Removing an item does not require spare quota. If storage is blocked
      // entirely, the next boot will refuse to start an untracked copy.
      try {
        window.localStorage.removeItem(KEY);
      } catch (error) {}
    }
    selectServices(null);
    window.location.reload();
  }

  var timer = window.setInterval(function () {
    var guard = window.NuvioBootGuard;
    if (document.getElementById("nuvio-boot-error")) {
      finish(false, "start-up error page");
    } else if (guard && typeof guard.isActive === "function" && !guard.isActive()) {
      finish(true);
    } else if (!document.hidden && (visibleMs += POLL_MS) >= READY_TIMEOUT_MS) {
      finish(false, "no first screen");
    }
  }, POLL_MS);

  // A script or stylesheet of the update that cannot be read.
  window.addEventListener(
    "error",
    function (event) {
      var target = event && event.target;
      var url = target && (target.src || target.href);
      if (target && target.tagName && !/^(SCRIPT|LINK)$/i.test(target.tagName)) return;
      if (url && String(url).indexOf(candidate.dir) === 0) {
        finish(false, "missing " + String(url).slice(candidate.dir.length));
      }
    },
    true
  );
})(window, document);
