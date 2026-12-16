"use strict";

var appUpdateInstaller = require("./appUpdateInstaller");

var SERVICE_ID = "space.nuvio.webos.service";
var APP_ID = "space.nuvio.webos";

function registerAppUpdateCommands(service, options) {
  options = options || {};
  var appId = options.appId || APP_ID;
  var installer = options.installer || appUpdateInstaller.createAppUpdateInstaller();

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

  function respond(message, payload) {
    if (message && typeof message.respond === "function") {
      message.respond(payload);
    }
  }

  service.register("startAppUpdate", function (message) {
    if (!isOwnAppMessage(message)) {
      respond(message, { returnValue: false, errorText: "caller-not-authorized" });
      return;
    }
    respond(message, installer.start((message && message.payload) || {}));
  });

  service.register("appUpdateStatus", function (message) {
    respond(message, installer.status());
  });

  return installer;
}

module.exports = {
  registerAppUpdateCommands: registerAppUpdateCommands
};
