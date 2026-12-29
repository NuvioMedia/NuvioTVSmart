"use strict";

/** The TV's IPv4 address on the home network, or "" when it has none. */
module.exports = function lanAddress() {
  var address = "";
  try {
    var interfaces = require("os").networkInterfaces();
    Object.keys(interfaces).some(function (name) {
      return interfaces[name].some(function (entry) {
        if (entry.internal || (entry.family !== "IPv4" && entry.family !== 4)) return false;
        // webOS can list a link-local interface before Wi-Fi; a phone cannot open that address.
        if (entry.address.indexOf("169.254.") === 0) return false;
        address = entry.address;
        return true;
      });
    });
  } catch (_) {}
  return address;
};
