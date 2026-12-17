"use strict";

var devModeRenewal = require("./devModeRenewal");

var SERVICE_ID = "space.nuvio.webos.service";
var APP_ID = "space.nuvio.webos";
var ACTIVITY_NAME = SERVICE_ID + ".devmode-renewal";
var ACTIVITY_TIMEOUT_MS = 10000;

function summarize(result) {
  result = result || {};
  var summary = {
    returnValue: true,
    status: String(result.status || "unknown"),
    checkedAt: Number(result.checkedAt) || 0,
    nextAt: Number(result.nextAt) || 0
  };
  if (Number.isFinite(result.remainingSeconds)) summary.remainingSeconds = result.remainingSeconds;
  if (Number.isFinite(result.lastRenewedAt)) summary.lastRenewedAt = result.lastRenewedAt;
  return summary;
}

function createServiceCall(service, timeoutMs) {
  timeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : ACTIVITY_TIMEOUT_MS;
  return function (uri, payload) {
    return new Promise(function (resolve) {
      var finished = false;
      var request = null;
      var timer = setTimeout(function () {
        finish({ returnValue: false, errorText: "timeout" });
      }, timeoutMs);
      function finish(result) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (request && typeof request.cancel === "function") {
          try {
            request.cancel();
          } catch (_) {
            // The service already answered.
          }
        }
        resolve(result || { returnValue: false });
      }
      try {
        if (!service || typeof service.call !== "function") {
          finish({ returnValue: false, errorText: "service.call unavailable" });
          return;
        }
        request = service.call(uri, payload, function (message) {
          finish((message && message.payload) || { returnValue: false });
        });
      } catch (_) {
        finish({ returnValue: false, errorText: "service.call failed" });
      }
    });
  };
}

function registerDevModeRenewalCommands(service, options) {
  options = options || {};
  var serviceId = options.serviceId || SERVICE_ID;
  var appId = options.appId || APP_ID;
  var activityName = options.activityName || ACTIVITY_NAME;
  var renewal = options.renewal || devModeRenewal.createRenewal();
  var callLuna = options.callLuna || createServiceCall(service);
  var scheduleActivity =
    options.scheduleActivity ||
    function () {
      return callLuna("luna://com.palm.activitymanager/create", {
        activity: {
          name: activityName,
          description: "Keep the webOS Developer Mode session active",
          type: { foreground: true, persist: true },
          schedule: { interval: "1h" },
          callback: {
            method: "luna://" + serviceId + "/devModeRenewalTick",
            params: {}
          }
        },
        start: true,
        replace: true,
        subscribe: false
      });
    };
  var cancelActivity =
    options.cancelActivity ||
    function () {
      return callLuna("luna://com.palm.activitymanager/cancel", {
        activityName: activityName
      });
    };

  function isOwnAppMessage(message) {
    try {
      var raw = message && message.ls2Message;
      if (!raw || typeof raw.applicationID !== "function") return true;
      var identifier = String(raw.applicationID() || "")
        .trim()
        .split(/\s+/)[0];
      return identifier === "" || identifier === appId;
    } catch (_) {
      return false;
    }
  }

  function runOnce(force) {
    return Promise.resolve()
      .then(function () {
        return renewal.run(force);
      })
      .catch(function () {
        return { status: "unavailable" };
      });
  }

  function configure(enabled) {
    if (enabled) {
      renewal.setEnabled(true);
      return Promise.resolve()
        .then(scheduleActivity)
        .then(function (result) {
          if (!result || result.returnValue !== true) {
            renewal.setEnabled(false);
            return {
              returnValue: false,
              errorText: String((result && result.errorText) || "activity schedule failed")
            };
          }
          void runOnce();
          return { returnValue: true, enabled: true };
        })
        .catch(function (error) {
          renewal.setEnabled(false);
          return {
            returnValue: false,
            errorText: String((error && error.message) || error || "activity schedule failed")
          };
        });
    }
    renewal.setEnabled(false);
    return Promise.resolve()
      .then(cancelActivity)
      .then(
        function (result) {
          if (result && (result.returnValue === true || result.errorCode === 2)) {
            return { returnValue: true, enabled: false };
          }
          return {
            returnValue: false,
            errorText: String((result && result.errorText) || "activity cancel failed")
          };
        },
        function (error) {
          return {
            returnValue: false,
            errorText: String((error && error.message) || error || "activity cancel failed")
          };
        }
      );
  }

  function completeActivity(message, restart, done) {
    var activity = message && message.activity;
    try {
      if (
        activity &&
        service &&
        service.activityManager &&
        typeof service.activityManager.complete === "function"
      ) {
        service.activityManager.complete(activity, { restart: Boolean(restart) }, function () {
          done();
        });
        return;
      }
    } catch (_) {
      // Report the result even if ActivityManager could not complete the job.
    }
    done();
  }

  function respond(message, payload) {
    if (message && typeof message.respond === "function") {
      message.respond(payload);
    }
  }

  service.register("devModeRenewalConfigure", function (message) {
    if (!isOwnAppMessage(message)) {
      respond(message, { returnValue: false, errorText: "caller-not-authorized" });
      return;
    }
    var payload = (message && message.payload) || {};
    if (typeof payload.enabled !== "boolean") {
      respond(message, { returnValue: false, errorText: "enabled must be a boolean" });
      return;
    }
    configure(payload.enabled).then(function (result) {
      respond(message, result);
    });
  });

  service.register("devModeRenewalTick", function (message) {
    // The app asks with force on every launch; the hourly activity keeps the daily cooldown.
    var force = Boolean(
      message && message.payload && message.payload.force === true && isOwnAppMessage(message)
    );
    runOnce(force).then(function (result) {
      completeActivity(message, renewal.isEnabled(), function () {
        respond(message, summarize(result));
      });
    });
  });

  return {
    configure: configure,
    runOnce: runOnce
  };
}

module.exports = {
  createServiceCall: createServiceCall,
  registerDevModeRenewalCommands: registerDevModeRenewalCommands
};
