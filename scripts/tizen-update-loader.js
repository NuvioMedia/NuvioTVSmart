/*
 * Nuvio TV for Tizen: picks the code that runs at start-up.
 *
 * This file, index.html, config.xml and the services stay as the installer
 * wrote them. Everything else can be replaced by a newer copy that the app
 * downloads into its private storage (js/core/update/tizenSelfUpdate.js).
 * When such a copy is newer than this package, a <base> element points every
 * following relative URL (scripts, styles, workers, translations) at it.
 *
 * A copy that has never reached the first screen is on trial: an error page,
 * a missing file or no first screen within the time limit sets it aside for
 * good and the app reloads from the package. Kept ES3, no dependencies.
 */
(function (window, document) {
  "use strict";

  var SHELL = 1;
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
      return state && typeof state === "object" ? state : {};
    } catch (error) {
      return {};
    }
  }

  function write(state) {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(state));
    } catch (error) {
      // Without storage the next start simply runs the package.
    }
  }

  function usable(state, entry) {
    return !!(
      entry &&
      entry.version &&
      /^file:\/\/\/.+\/$/.test(String(entry.dir || "")) &&
      Number(entry.minShell || 1) <= SHELL &&
      compare(entry.version, PACKAGE_VERSION) > 0 &&
      !(state.bad && state.bad[entry.version])
    );
  }

  var state = read();
  var candidate = null;
  var trial = false;

  if (usable(state, state.next)) {
    candidate = state.next;
    trial = true;
  } else if (usable(state, state.active)) {
    candidate = state.active;
  }

  if (trial) {
    state.trials = (Number(state.trials) || 0) + 1;
    if (state.trials > MAX_TRIALS) {
      state.bad = state.bad || {};
      state.bad[candidate.version] = "no first screen";
      state.next = null;
      state.trials = 0;
      candidate = usable(state, state.active) ? state.active : null;
      trial = false;
    }
    write(state);
  }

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

  if (!trial) {
    return;
  }

  var finished = false;
  var visibleMs = 0;

  function finish(ok, reason) {
    if (finished) return;
    finished = true;
    window.clearInterval(timer);
    var current = read();
    if (ok) {
      current.active = candidate;
      current.next = null;
      current.trials = 0;
      write(current);
      return;
    }
    current.bad = current.bad || {};
    current.bad[candidate.version] = String(reason || "failed").slice(0, 200);
    current.next = null;
    current.trials = 0;
    write(current);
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
      if (url && String(url).indexOf(candidate.dir) === 0) {
        finish(false, "missing " + String(url).slice(candidate.dir.length));
      }
    },
    true
  );
})(window, document);
