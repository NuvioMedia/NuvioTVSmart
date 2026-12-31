// Fixed WGT entry point. Keep CommonJS compatible with Tizen's Node 4 runtime.
// The UI selects a verified snapshot before either service is launched.
function selectService(name, packageVersion, bundled, privateUri) {
  var entry = name + "-service.cjs";
  try {
    var fs = require("fs");
    var path = require("path");
    var crypto = require("crypto");
    var root = decodeURIComponent(String(privateUri).replace(/^file:\/\//, ""));
    var pointer = path.join(root, "nuvio-services-" + packageVersion + ".json");
    if (!fs.existsSync(pointer)) return bundled;
    var selected = JSON.parse(fs.readFileSync(pointer, "utf8"));
    if (!/^\d+\.\d+\.\d+$/.test(selected.version)) return bundled;
    var dir = path.join(root, "nuvio-update", selected.version);
    var attempts = path.join(dir, name + ".attempts");
    var count = fs.existsSync(attempts) ? Number(fs.readFileSync(attempts, "utf8")) : 0;
    if (!(count < 2)) return bundled;
    var bytes = fs.readFileSync(path.join(dir, "update.json"));
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== selected.digest) return bundled;
    var manifest = JSON.parse(bytes.toString("utf8"));
    var relative = "services/tizen/" + entry;
    if (manifest.version !== selected.version || !manifest.files[relative]) return bundled;
    Object.keys(manifest.files).forEach(function (file) {
      if (file.indexOf("services/") !== 0) return;
      var data = fs.readFileSync(path.join(dir, file));
      if (crypto.createHash("sha256").update(data).digest("hex") !== manifest.files[file][0]) {
        throw new Error("Service checksum mismatch");
      }
    });
    fs.writeFileSync(attempts, String(count + 1));
    var service = require(path.join(dir, relative));
    if (typeof service.onStart !== "function" || typeof service.onExit !== "function")
      return bundled;
    service.onListening = function () {
      try {
        fs.writeFileSync(attempts, "0");
      } catch (_) {}
    };
    return service;
  } catch (error) {
    console.warn("Using packaged service", name, error.message);
    return bundled;
  }
}

module.exports = function loadService(name, packageVersion) {
  var bundled = require("./" + name + "-service.cjs");
  var filesystem = typeof tizen !== "undefined" && tizen ? tizen.filesystem : null;
  if (!filesystem) return bundled;
  if (typeof filesystem.toURI === "function") {
    var uri;
    try {
      uri = filesystem.toURI("wgt-private");
    } catch (_) {
      return bundled;
    }
    return selectService(name, packageVersion, bundled, uri);
  }
  if (typeof filesystem.resolve !== "function") return bundled;

  // Tizen 3/4 only find the private folder asynchronously: choose on start.
  var service = null;
  var running = false;
  var timer = null;
  function choose(privateUri) {
    if (service) return;
    clearTimeout(timer);
    service = privateUri ? selectService(name, packageVersion, bundled, privateUri) : bundled;
    service.privateUri = privateUri;
    if (running) service.onStart();
  }
  function stop() {
    running = false;
    if (service) service.onExit();
  }
  return {
    onStart: function () {
      running = true;
      if (service) return service.onStart();
      if (timer) return;
      timer = setTimeout(choose, 2000);
      try {
        filesystem.resolve(
          "wgt-private",
          function (directory) {
            var privateUri;
            try {
              privateUri = directory.toURI();
            } catch (_) {}
            choose(privateUri);
          },
          function () {
            choose();
          },
          "r"
        );
      } catch (_) {
        choose();
      }
    },
    onExit: stop,
    onStop: stop
  };
};
