"use strict";

var path = require("path");

function readCaList(fsImpl) {
  fsImpl = fsImpl || require("fs");
  var candidates = [
    path.join(__dirname, "..", "plugin-ca.pem"),
    path.join(__dirname, "..", "..", "plugin-ca.pem")
  ];
  for (var index = 0; index < candidates.length; index += 1) {
    try {
      var pem = fsImpl.readFileSync(candidates[index], "utf8");
      var certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
      if (certs && certs.length) {
        return certs;
      }
    } catch (_) {
      // The source tree and the packaged service keep the bundle in different places.
    }
  }
  return [];
}

module.exports = {
  readCaList: readCaList
};
