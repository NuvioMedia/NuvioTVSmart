// Keep the Node 8 media bundle out of the Node 0.12 maintenance process.
if (process.versions.node.split(".")[0] === "0") {
  var Service = require("webos-service");
  var service = new Service("space.nuvio.webos.service");
  require("./devModeRenewalService").registerDevModeRenewalCommands(service);
  require("./appUpdateService").registerAppUpdateCommands(service);
} else {
  // Node 8 (webOS 5 and 6) offers P-256 only by default and rejects P-384 certificates.
  require("tls").DEFAULT_ECDH_CURVE = "auto";
  require("./media-service.js");
}
