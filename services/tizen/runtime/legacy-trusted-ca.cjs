/* global module, require, process, __dirname */
"use strict";

// Tizen 5.0/5.5 run the local services on Node 4.4.3. Its built-in root store
// predates current CAs such as ISRG Root X1 (Let's Encrypt), so HTTPS range
// reads from those hosts fail with "unable to get local issuer certificate"
// (#1984). plugin-http.cjs already verifies against the Mozilla roots shipped
// as services/plugin-ca.pem on legacy Node; the media and subtitle readers use
// the same list. Newer runtimes keep their default store, and TLS
// verification stays on everywhere.

var PEM_CERTIFICATE_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
var caList;

function isLegacyNode() {
  var version = (typeof process !== "undefined" && process.versions && process.versions.node) || "";
  var major = Number(String(version).split(".")[0]) || 0;
  return major > 0 && major < 6;
}

function readCaList(pemPath) {
  try {
    var pem = require("fs").readFileSync(pemPath, "utf8");
    return pem.match(PEM_CERTIFICATE_PATTERN) || null;
  } catch (_) {
    return null;
  }
}

// services/tizen/runtime -> services/plugin-ca.pem, in the source tree and in
// the packaged WGT alike.
function defaultPemPath() {
  return require("path").join(__dirname, "..", "..", "plugin-ca.pem");
}

function legacyTrustedCa() {
  if (!isLegacyNode()) return null;
  if (caList === undefined) caList = readCaList(defaultPemPath());
  return caList;
}

module.exports = legacyTrustedCa;
module.exports.legacyTrustedCa = legacyTrustedCa;
module.exports._test = {
  isLegacyNode: isLegacyNode,
  readCaList: readCaList,
  defaultPemPath: defaultPemPath,
  reset: function () {
    caList = undefined;
  }
};
