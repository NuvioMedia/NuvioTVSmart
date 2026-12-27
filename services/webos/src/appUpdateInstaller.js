"use strict";

// Downloads a release IPK inside the app's companion service, verifies its
// SHA-256 and installs it with LG's own developer install service. The install
// runs in a detached shell so it survives the app being replaced and closes.

var childProcess = require("child_process");
var crypto = require("crypto");
var fs = require("fs");
var https = require("https");
var path = require("path");
var urlModule = require("url");
var trustedCa = require("./trustedCa");

var APP_ID = "space.nuvio.webos";
var MAX_IPK_BYTES = 64 * 1024 * 1024;
var DOWNLOAD_IDLE_TIMEOUT_MS = 45000;
var MAX_REDIRECTS = 5;
var STAGING_DIRS = ["/media/developer/temp", "/tmp"];
var RUNTIME_DIR = "/tmp";
var INSTALL_START_TIMEOUT_MS = 15000;
var INSTALL_TIMEOUT_MS = 330000;
var POLL_INTERVAL_MS = 500;
var LUNA_SEND_CANDIDATES = ["/usr/bin/luna-send-pub", "/bin/luna-send-pub", "luna-send-pub"];

function isValidReleaseUrl(value) {
  var parsed;
  try {
    parsed = urlModule.parse(String(value || ""));
  } catch (_) {
    return false;
  }
  if (!parsed || parsed.protocol !== "https:" || parsed.hostname !== "github.com" || parsed.auth) {
    return false;
  }
  if (parsed.port && parsed.port !== "443") return false;
  if (parsed.search || parsed.hash) return false;
  return /^\/NuvioMedia\/NuvioTVSmart\/releases\/download\/[A-Za-z0-9._~-]+\/[A-Za-z0-9._~-]+\.ipk$/.test(
    parsed.pathname || ""
  );
}

function isValidRedirectUrl(value) {
  var parsed;
  try {
    parsed = urlModule.parse(String(value || ""));
  } catch (_) {
    return false;
  }
  if (!parsed || parsed.protocol !== "https:" || parsed.auth) return false;
  if (parsed.port && parsed.port !== "443") return false;
  var host = String(parsed.hostname || "").toLowerCase();
  return host === "github.com" || /(^|\.)githubusercontent\.com$/.test(host);
}

function normalizePayload(payload) {
  var releaseUrl = String((payload && payload.url) || "").trim();
  var sha256 = String((payload && payload.sha256) || "")
    .trim()
    .toLowerCase();
  if (!isValidReleaseUrl(releaseUrl)) {
    throw new Error("Invalid update URL");
  }
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error("Invalid update checksum");
  }
  return { url: releaseUrl, sha256: sha256 };
}

function buildInstallScript() {
  return [
    'LUNA="$NUVIO_LUNA_SEND"',
    'if [ ! -x "$LUNA" ]; then LUNA=luna-send-pub; fi',
    'OUT="$NUVIO_UPDATE_LOG"',
    'STATUS="$NUVIO_UPDATE_STATUS"',
    'rm -f "$OUT" "$STATUS" "$STATUS.tmp"',
    'printf "installing\\n" > "$STATUS"',
    '"$LUNA" -i -w 300000 luna://com.webos.appInstallService/dev/install "$NUVIO_UPDATE_PAYLOAD" > "$OUT" 2>&1 </dev/null &',
    "PID=$!",
    "RESULT=failed",
    "i=0",
    "while [ $i -lt 300 ]; do",
    '  if grep -q \'"state"[[:space:]]*:[[:space:]]*"installed"\' "$OUT" 2>/dev/null; then RESULT=installed; break; fi',
    '  if grep -q \'"returnValue"[[:space:]]*:[[:space:]]*false\' "$OUT" 2>/dev/null; then break; fi',
    "  if ! kill -0 $PID 2>/dev/null; then",
    '    if grep -q \'"state"[[:space:]]*:[[:space:]]*"installed"\' "$OUT" 2>/dev/null; then RESULT=installed; fi',
    "    break",
    "  fi",
    "  i=$((i+1))",
    "  sleep 1",
    "done",
    "kill $PID 2>/dev/null",
    "wait $PID 2>/dev/null",
    'printf "%s\\n" "$RESULT" > "$STATUS.tmp"',
    'mv "$STATUS.tmp" "$STATUS"',
    'rm -f "$NUVIO_UPDATE_IPK"',
    'if [ "$RESULT" = installed ]; then',
    "  sleep 2",
    '  "$LUNA" -n 1 -w 5000 luna://com.webos.applicationManager/launch "$NUVIO_UPDATE_LAUNCH" >/dev/null 2>&1',
    "fi",
    "exit 0"
  ].join("\n");
}

function messageOf(error) {
  var message = String((error && error.message) || error || "Update failed");
  return message.slice(0, 300);
}

function findLunaSend(fsImpl, candidates) {
  for (var index = 0; index < candidates.length; index += 1) {
    var candidate = candidates[index];
    if (candidate.indexOf("/") !== 0) return candidate;
    try {
      if (fsImpl.existsSync(candidate)) return candidate;
    } catch (_) {
      // Try the next location.
    }
  }
  return "luna-send-pub";
}

function openStagingFile(fsImpl, directories, fileName) {
  for (var index = 0; index < directories.length; index += 1) {
    var directory = directories[index];
    try {
      if (!fsImpl.existsSync(directory)) {
        fsImpl.mkdirSync(directory, 0o777);
      }
      var fullPath = path.join(directory, fileName);
      var fd = fsImpl.openSync(fullPath, "wx", 0o644);
      try {
        if (typeof fsImpl.fchmodSync === "function") fsImpl.fchmodSync(fd, 0o644);
      } catch (_) {
        // The default umask still creates a readable file.
      }
      return { path: fullPath, fd: fd };
    } catch (_) {
      // Try the next writable staging directory.
    }
  }
  return null;
}

function extractInstallError(logFile, fsImpl) {
  try {
    var text = String(fsImpl.readFileSync(logFile, "utf8") || "");
    var patterns = [
      /"errorText"\s*:\s*"([^"]{1,300})"/,
      /"reason"\s*:\s*"([^"]{1,300})"/,
      /"state"\s*:\s*"([^"]*(?:fail|error)[^"]*)"/i
    ];
    for (var index = 0; index < patterns.length; index += 1) {
      var match = patterns[index].exec(text);
      if (match) return match[1];
    }
  } catch (_) {
    // No log available.
  }
  return "";
}

function createAppUpdateInstaller(options) {
  options = options || {};
  var fsImpl = options.fs || fs;
  var httpsImpl = options.https || https;
  var spawnImpl = options.spawn || childProcess.spawn;
  var cryptoImpl = options.crypto || crypto;
  var urlImpl = options.url || urlModule;
  var now = typeof options.now === "function" ? options.now : Date.now;
  var appId = options.appId || APP_ID;
  var stagingDirs = Array.isArray(options.stagingDirs) ? options.stagingDirs : STAGING_DIRS;
  var runtimeDir = options.runtimeDir || RUNTIME_DIR;
  var pollIntervalMs =
    Number(options.pollIntervalMs) > 0 ? Number(options.pollIntervalMs) : POLL_INTERVAL_MS;
  var installStartTimeoutMs =
    Number(options.installStartTimeoutMs) > 0
      ? Number(options.installStartTimeoutMs)
      : INSTALL_START_TIMEOUT_MS;
  var installTimeoutMs =
    Number(options.installTimeoutMs) > 0 ? Number(options.installTimeoutMs) : INSTALL_TIMEOUT_MS;
  var caList = Array.isArray(options.caList) ? options.caList : trustedCa.readCaList(fsImpl);
  var lunaSendPath = options.lunaSendPath || findLunaSend(fsImpl, LUNA_SEND_CANDIDATES);
  var installScript = options.installScript || buildInstallScript();
  var currentJob = null;
  var jobCounter = 0;

  function cleanupRuntimeFiles(job) {
    var files = [job.statusFile, job.statusFile + ".tmp", job.logFile];
    for (var index = 0; index < files.length; index += 1) {
      try {
        fsImpl.unlinkSync(files[index]);
      } catch (_) {
        // Already removed.
      }
    }
  }

  function cleanupStagedFile(job) {
    if (!job.file) return;
    try {
      fsImpl.unlinkSync(job.file);
    } catch (_) {
      // The detached installer already removed it.
    }
    job.file = null;
  }

  function downloadIpk(job) {
    return new Promise(function (resolve, reject) {
      var staged = openStagingFile(
        fsImpl,
        stagingDirs,
        "nuvio-update-" + job.stamp + "-" + job.id + ".ipk"
      );
      if (!staged) {
        reject(new Error("Update staging unavailable"));
        return;
      }
      job.file = staged.path;
      var fd = staged.fd;
      var fdClosed = false;
      var settled = false;
      var currentReq = null;
      var redirects = 0;
      var hash = cryptoImpl.createHash("sha256");
      var bytes = 0;
      var declaredSize = 0;
      var maxBytes = Number(options.maxIpkBytes) > 0 ? Number(options.maxIpkBytes) : MAX_IPK_BYTES;

      function closeFd() {
        if (fdClosed) return;
        fdClosed = true;
        try {
          fsImpl.closeSync(fd);
        } catch (_) {
          // Already closed.
        }
      }

      function removeFile() {
        closeFd();
        try {
          fsImpl.unlinkSync(staged.path);
        } catch (_) {
          // Already gone.
        }
        job.file = null;
      }

      function fail(message) {
        if (settled) return;
        settled = true;
        if (currentReq && typeof currentReq.destroy === "function") {
          try {
            currentReq.destroy();
          } catch (_) {
            // Ignore transport teardown failures.
          }
        }
        removeFile();
        reject(new Error(message));
      }

      function writeAll(buffer) {
        var offset = 0;
        while (offset < buffer.length) {
          offset += fsImpl.writeSync(fd, buffer, offset, buffer.length - offset);
        }
      }

      function request(targetUrl) {
        var parsed;
        try {
          parsed = urlImpl.parse(targetUrl);
        } catch (_) {
          fail("Invalid update URL");
          return;
        }
        var requestOptions = {
          hostname: parsed.hostname,
          servername: parsed.hostname,
          port: 443,
          method: "GET",
          path: parsed.path,
          agent: false,
          rejectUnauthorized: true,
          headers: {
            Accept: "*/*",
            "User-Agent": "NuvioTV webOS updater"
          }
        };
        if (caList.length) requestOptions.ca = caList;
        var req;
        try {
          req = httpsImpl.request(requestOptions, function (res) {
            if (settled) return;
            var statusCode = Number(res.statusCode) || 0;
            if (statusCode >= 300 && statusCode < 400 && statusCode !== 304) {
              if (typeof res.resume === "function") res.resume();
              if (typeof req.setTimeout === "function") req.setTimeout(0);
              var location = res.headers && res.headers.location;
              if (!location || redirects >= MAX_REDIRECTS) {
                fail("Update redirect failed");
                return;
              }
              var nextUrl;
              try {
                nextUrl = urlImpl.resolve(targetUrl, location);
              } catch (_) {
                fail("Update redirect failed");
                return;
              }
              redirects += 1;
              if (!isValidRedirectUrl(nextUrl)) {
                fail("Update redirect rejected");
                return;
              }
              request(nextUrl);
              return;
            }
            if (statusCode !== 200) {
              if (typeof res.resume === "function") res.resume();
              fail("Update download failed: HTTP " + statusCode);
              return;
            }
            var length = Number(res.headers && res.headers["content-length"]);
            if (Number.isFinite(length) && length > maxBytes) {
              fail("Update package too large");
              return;
            }
            declaredSize = Number.isFinite(length) && length > 0 ? length : 0;
            res.on("data", function (chunk) {
              if (settled) return;
              var buffer = Buffer.isBuffer(chunk)
                ? chunk
                : Buffer.from
                  ? Buffer.from(chunk)
                  : new Buffer(chunk);
              bytes += buffer.length;
              if (bytes > maxBytes) {
                fail("Update package too large");
                return;
              }
              try {
                writeAll(buffer);
              } catch (_) {
                fail("Could not save update package");
                return;
              }
              hash.update(buffer);
              job.progress =
                declaredSize > 0
                  ? Math.min(99, Math.floor((bytes * 100) / declaredSize))
                  : Math.min(99, Math.floor((bytes * 100) / maxBytes));
            });
            res.on("error", function () {
              fail("Update download interrupted");
            });
            res.on("aborted", function () {
              fail("Update download interrupted");
            });
            res.on("end", function () {
              if (settled) return;
              if (typeof req.setTimeout === "function") req.setTimeout(0);
              var digest = hash.digest("hex");
              if (digest !== job.sha256) {
                fail("Update checksum mismatch");
                return;
              }
              settled = true;
              closeFd();
              job.progress = 100;
              resolve({ bytes: bytes, digest: digest });
            });
          });
        } catch (_) {
          fail("Update download failed");
          return;
        }
        currentReq = req;
        req.setTimeout(DOWNLOAD_IDLE_TIMEOUT_MS, function () {
          fail("Update download timed out");
        });
        req.on("error", function () {
          fail("Update download failed");
        });
        req.end();
      }

      request(job.url);
    });
  }

  function launchDetachedInstall(job) {
    return new Promise(function (resolve, reject) {
      var installPayload = JSON.stringify({ id: appId, ipkUrl: job.file, subscribe: true });
      var launchPayload = JSON.stringify({ id: appId });
      var env = {};
      Object.keys(process.env || {}).forEach(function (key) {
        env[key] = process.env[key];
      });
      env.NUVIO_LUNA_SEND = lunaSendPath;
      env.NUVIO_UPDATE_PAYLOAD = installPayload;
      env.NUVIO_UPDATE_LAUNCH = launchPayload;
      env.NUVIO_UPDATE_IPK = job.file;
      env.NUVIO_UPDATE_STATUS = job.statusFile;
      env.NUVIO_UPDATE_LOG = job.logFile;
      var child;
      try {
        child = spawnImpl("/bin/sh", ["-c", installScript], {
          detached: true,
          stdio: "ignore",
          env: env
        });
      } catch (_) {
        reject(new Error("Could not start update installer"));
        return;
      }
      if (!child) {
        reject(new Error("Could not start update installer"));
        return;
      }
      if (typeof child.unref === "function") child.unref();
      try {
        child.on("error", function () {
          // The watcher reports the timeout if the shell never wrote a status.
        });
      } catch (_) {
        // Minimal child_process stubs may not expose events.
      }
      resolve();
    });
  }

  function watchInstall(job) {
    return new Promise(function (resolve, reject) {
      var startedAt = now();
      var timer = setInterval(function () {
        var status = "";
        try {
          status = String(fsImpl.readFileSync(job.statusFile, "utf8") || "").trim();
        } catch (_) {
          status = "";
        }
        if (status === "installed") {
          clearInterval(timer);
          cleanupStagedFile(job);
          cleanupRuntimeFiles(job);
          resolve();
          return;
        }
        if (status === "failed") {
          clearInterval(timer);
          var errorText = extractInstallError(job.logFile, fsImpl);
          cleanupStagedFile(job);
          cleanupRuntimeFiles(job);
          reject(new Error(errorText || "Update installation failed"));
          return;
        }
        var elapsed = now() - startedAt;
        if (!status && elapsed > installStartTimeoutMs) {
          clearInterval(timer);
          cleanupStagedFile(job);
          cleanupRuntimeFiles(job);
          reject(new Error("Update installer did not start"));
          return;
        }
        if (elapsed > installTimeoutMs) {
          clearInterval(timer);
          cleanupStagedFile(job);
          cleanupRuntimeFiles(job);
          reject(new Error("Update installation timed out"));
        }
      }, pollIntervalMs);
    });
  }

  function failJob(job, error) {
    job.state = "failed";
    job.errorText = messageOf(error);
    cleanupStagedFile(job);
    cleanupRuntimeFiles(job);
  }

  function runJob(job) {
    return downloadIpk(job)
      .then(function () {
        if (currentJob !== job) throw new Error("Update superseded");
        job.state = "verifying";
        return launchDetachedInstall(job);
      })
      .then(function () {
        if (currentJob !== job) throw new Error("Update superseded");
        job.state = "installing";
        job.progress = 100;
        return watchInstall(job);
      })
      .then(function () {
        if (currentJob === job) {
          job.state = "installed";
          job.progress = 100;
          job.errorText = "";
        }
      })
      .catch(function (error) {
        if (currentJob === job) failJob(job, error);
      });
  }

  function start(payload) {
    if (
      currentJob &&
      (currentJob.state === "downloading" ||
        currentJob.state === "verifying" ||
        currentJob.state === "installing")
    ) {
      return { returnValue: false, errorText: "Update already in progress" };
    }
    var normalized;
    try {
      normalized = normalizePayload(payload);
    } catch (error) {
      return { returnValue: false, errorText: messageOf(error) };
    }
    var stamp = now();
    var id = ++jobCounter;
    var job = {
      id: id,
      stamp: stamp,
      state: "downloading",
      progress: 0,
      errorText: "",
      url: normalized.url,
      sha256: normalized.sha256,
      file: null,
      statusFile: path.join(runtimeDir, "nuvio-webos-update-" + stamp + "-" + id + ".status"),
      logFile: path.join(runtimeDir, "nuvio-webos-update-" + stamp + "-" + id + ".log")
    };
    currentJob = job;
    runJob(job);
    return { returnValue: true, state: job.state, progress: 0 };
  }

  function status() {
    if (!currentJob) {
      return { returnValue: true, state: "idle", progress: 0 };
    }
    var result = {
      returnValue: true,
      state: currentJob.state,
      progress: Math.max(0, Math.min(100, Number(currentJob.progress) || 0))
    };
    if (currentJob.errorText) result.errorText = currentJob.errorText;
    return result;
  }

  return {
    start: start,
    status: status
  };
}

module.exports = {
  buildInstallScript: buildInstallScript,
  createAppUpdateInstaller: createAppUpdateInstaller,
  isValidRedirectUrl: isValidRedirectUrl,
  isValidReleaseUrl: isValidReleaseUrl,
  normalizePayload: normalizePayload
};
