"use strict";

// Renews the LG Developer Mode session from the TV itself. The session token
// stays on the device: it is only sent to LG's official renewal endpoint, never
// persisted in renewal state and never logged.

var fs = require("fs");
var https = require("https");
var path = require("path");
var trustedCa = require("./trustedCa");

var TOKEN_PATH = "/var/luna/preferences/devmode_enabled";
var DEFAULT_STATE_PATH = "/tmp/nuvio-webos-devmode-renewal.json";
// LG sessions last 1000 hours; renewing below 40 days keeps them close to full,
// so the TV can stay off for weeks without the app being removed.
var RENEW_WINDOW_SECONDS = 40 * 24 * 60 * 60;
var DAY_MS = 24 * 60 * 60 * 1000;
// An app launch checks again even inside the daily cooldown, but never renews twice within this.
var FORCED_RENEW_GAP_MS = 12 * 60 * 60 * 1000;
var RETRY_DELAYS_MS = [15 * 60 * 1000, 60 * 60 * 1000, 6 * 60 * 60 * 1000, DAY_MS];
var MAX_TOKEN_LENGTH = 4096;
var MAX_RESPONSE_BYTES = 16384;
var REQUEST_TIMEOUT_MS = 10000;

function validToken(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_TOKEN_LENGTH &&
    /^[a-zA-Z0-9]+$/.test(value)
  );
}

function parseRemainingSeconds(response) {
  if (!response || response.result !== "success" || typeof response.errorMsg !== "string") {
    return null;
  }
  var match = /^(\d{1,6}):([0-5]\d):([0-5]\d)$/.exec(response.errorMsg);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

function readCaList(fsImpl) {
  return trustedCa.readCaList(fsImpl);
}

function readState(stateFile, fsImpl) {
  try {
    var parsed = JSON.parse(fsImpl.readFileSync(stateFile, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function writeState(stateFile, fsImpl, state) {
  var clean = {
    enabled: state.enabled !== false,
    status: typeof state.status === "string" ? state.status.slice(0, 40) : "",
    checkedAt: finiteNumber(state.checkedAt) || 0,
    nextAt: finiteNumber(state.nextAt) || 0,
    failures: Math.min(Math.max(Number(state.failures) || 0, 0), 3)
  };
  var remaining = finiteNumber(state.remainingSeconds);
  if (remaining !== undefined) clean.remainingSeconds = remaining;
  var lastRenewedAt = finiteNumber(state.lastRenewedAt);
  if (lastRenewedAt !== undefined) clean.lastRenewedAt = lastRenewedAt;
  try {
    if (typeof fsImpl.writeFileSync === "function" && typeof fsImpl.renameSync === "function") {
      var temp = stateFile + ".tmp";
      fsImpl.writeFileSync(temp, JSON.stringify(clean), { mode: 384 });
      fsImpl.renameSync(temp, stateFile);
    }
  } catch (_) {
    // State is only a cooldown cache; renewal still works if /tmp cannot be written.
  }
  return clean;
}

function createRenewal(options) {
  options = options || {};
  var fsImpl = options.fs || fs;
  var httpsImpl = options.https || https;
  var now = typeof options.now === "function" ? options.now : Date.now;
  var tokenPath = options.tokenPath || TOKEN_PATH;
  var stateFile = options.stateFile || DEFAULT_STATE_PATH;
  var caList = Array.isArray(options.caList) ? options.caList : readCaList(fsImpl);
  var timeoutMs = finiteNumber(options.timeoutMs) || REQUEST_TIMEOUT_MS;
  var running = null;

  function loadState() {
    return readState(stateFile, fsImpl);
  }

  function saveState(state) {
    return writeState(stateFile, fsImpl, state);
  }

  function setEnabled(enabled) {
    var state = loadState();
    state.enabled = Boolean(enabled);
    return saveState(state);
  }

  function isEnabled() {
    return loadState().enabled !== false;
  }

  function readToken() {
    try {
      if (typeof fsImpl.statSync === "function") {
        var stat = fsImpl.statSync(tokenPath);
        if (stat && typeof stat.isFile === "function" && !stat.isFile()) {
          return { code: "ROOTED", token: "" };
        }
      }
      var token = String(fsImpl.readFileSync(tokenPath, "utf8") || "").trim();
      return validToken(token) ? { code: "OK", token: token } : { code: "INVALID", token: "" };
    } catch (error) {
      return {
        code: error && error.code === "EISDIR" ? "ROOTED" : "UNAVAILABLE",
        token: ""
      };
    }
  }

  function request(operation, token) {
    if ((operation !== "check" && operation !== "reset") || !validToken(token)) {
      return Promise.reject(new Error("invalid-request"));
    }
    return new Promise(function (resolve, reject) {
      var settled = false;
      var req = null;
      var timer = null;
      function fail(code) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (req && typeof req.destroy === "function") req.destroy();
        reject(new Error(code));
      }
      timer = setTimeout(function () {
        fail("timeout");
      }, timeoutMs);
      try {
        var requestOptions = {
          hostname: "developer.lge.com",
          servername: "developer.lge.com",
          port: 443,
          method: "GET",
          agent: false,
          rejectUnauthorized: true,
          path:
            "/secure/" +
            (operation === "check" ? "Check" : "Reset") +
            "DevModeSession.dev?sessionToken=" +
            encodeURIComponent(token),
          headers: { Accept: "application/json" }
        };
        if (caList.length) requestOptions.ca = caList;
        req = httpsImpl.request(requestOptions, function (res) {
          if (res.statusCode !== 200) {
            if (typeof res.resume === "function") res.resume();
            fail("http-status");
            return;
          }
          var chunks = [];
          var size = 0;
          res.on("data", function (chunk) {
            if (settled) return;
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              fail("response-too-large");
              return;
            }
            chunks.push(chunk);
          });
          res.on("error", function () {
            fail("network-error");
          });
          res.on("aborted", function () {
            fail("network-error");
          });
          res.on("end", function () {
            if (settled) return;
            var data;
            try {
              data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            } catch (_) {
              fail("invalid-response");
              return;
            }
            if (!data || typeof data !== "object" || Array.isArray(data)) {
              fail("invalid-response");
              return;
            }
            settled = true;
            clearTimeout(timer);
            resolve(data);
          });
        });
        req.on("error", function () {
          fail("network-error");
        });
        req.end();
      } catch (_) {
        fail("network-error");
      }
    });
  }

  function attempt(force) {
    var checkedAt = now();
    var state = loadState();
    var lastRenewedAt = finiteNumber(state.lastRenewedAt);
    if (state.enabled === false) {
      return Promise.resolve({ status: "disabled", checkedAt: checkedAt, nextAt: checkedAt });
    }
    var recentlyRenewed =
      lastRenewedAt !== undefined && checkedAt - lastRenewedAt < FORCED_RENEW_GAP_MS;
    if (Number.isFinite(state.nextAt) && state.nextAt > checkedAt && (!force || recentlyRenewed)) {
      return Promise.resolve({
        status: "cooldown",
        checkedAt: state.checkedAt,
        nextAt: state.nextAt,
        remainingSeconds: finiteNumber(state.remainingSeconds)
      });
    }
    var current = readToken();
    if (!current.token) {
      return Promise.resolve({
        status: current.code === "ROOTED" ? "rooted" : "unavailable",
        checkedAt: checkedAt,
        nextAt: checkedAt
      });
    }
    var token = current.token;
    var failures = Math.min(Math.max(Number(state.failures) || 0, 0), 3);
    var pending = {
      enabled: true,
      status: "retry",
      checkedAt: checkedAt,
      nextAt: checkedAt + RETRY_DELAYS_MS[failures],
      failures: failures + 1,
      lastRenewedAt: lastRenewedAt
    };
    saveState(pending);
    return Promise.resolve()
      .then(function () {
        return request("check", token);
      })
      .then(function (beforeResponse) {
        var before = parseRemainingSeconds(beforeResponse);
        if (before === null) {
          pending.status = "unverified";
          return pending;
        }
        if (before === 0) {
          pending.status = "expired";
          pending.nextAt = checkedAt + DAY_MS;
          return pending;
        }
        if (before > RENEW_WINDOW_SECONDS) {
          return {
            enabled: true,
            status: "healthy",
            remainingSeconds: before,
            checkedAt: checkedAt,
            nextAt: checkedAt + DAY_MS,
            failures: 0,
            lastRenewedAt: lastRenewedAt
          };
        }
        if (readToken().token !== token) {
          pending.status = "session-changed";
          return pending;
        }
        return request("reset", token).then(function (resetResponse) {
          if (!resetResponse || resetResponse.result !== "success") {
            pending.status = "unverified";
            return pending;
          }
          if (readToken().token !== token) {
            pending.status = "session-changed";
            return pending;
          }
          return request("check", token).then(function (afterResponse) {
            var after = parseRemainingSeconds(afterResponse);
            if (after !== null && after > before + 60) {
              return {
                enabled: true,
                status: "renewed",
                remainingSeconds: after,
                checkedAt: checkedAt,
                nextAt: checkedAt + DAY_MS,
                failures: 0,
                lastRenewedAt: checkedAt
              };
            }
            pending.status = "unverified";
            return pending;
          });
        });
      })
      .catch(function () {
        pending.status = "retry";
        return pending;
      })
      .then(function (result) {
        saveState(result);
        return result;
      });
  }

  function run(force) {
    if (!running) {
      running = attempt(Boolean(force)).then(
        function (result) {
          running = null;
          return result;
        },
        function () {
          running = null;
          return { status: "unavailable", checkedAt: now(), nextAt: now() };
        }
      );
    }
    return running;
  }

  return {
    isEnabled: isEnabled,
    readToken: readToken,
    request: request,
    run: run,
    saveState: saveState,
    setEnabled: setEnabled
  };
}

module.exports = {
  createRenewal: createRenewal,
  parseRemainingSeconds: parseRemainingSeconds,
  readCaList: trustedCa.readCaList,
  validToken: validToken
};
