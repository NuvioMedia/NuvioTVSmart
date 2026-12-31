"use strict";
// Nuvio TV update tool for VIDAA, started as a child process by the
// local service (vidaa/tv-service.cjs) or directly from the command line.
//   node update-tool.cjs status
//   node update-tool.cjs check [tag]
//   node update-tool.cjs install [tag]
//   node update-tool.cjs clean [id...]
//   node update-tool.cjs probe
// Prints one JSON object on stdout. Root: NUVIO_APP_ROOT,
// otherwise the script directory. No credentials are used.
const fs = require("fs");
const path = require("path");
const https = require("https");
const zlib = require("zlib");
const crypto = require("crypto");
const os = require("os");

function appRoot() {
  return process.env.NUVIO_APP_ROOT || path.resolve(__dirname, "..");
}
const API = "https://api.github.com/repos/NuvioMedia/NuvioTVSmart/releases";
const UA = "nuvio-vidaa-update/3";
const MAX_FILES = 4000;
const MAX_DECOMPRESSED = 400 * 1024 * 1024;
const MAX_ARCHIVE = 200 * 1024 * 1024;
const LOCK_MAX_AGE_MS = 10 * 60 * 1000;
const LOCK_EMPTY_GRACE_MS = 10 * 1000;
const REQUIRED = [
  "service.cjs",
  "engine.cjs",
  "engine-worker.cjs",
  "usenet-worker.cjs",
  "usenet-provider-tune.cjs",
  "web/index.html",
  "web/nuvio.env.js",
  "web/app.bundle.js"
];

function writeOut(o) {
  process.stdout.write(JSON.stringify(o) + "\n");
}
function hash(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}
function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) {
    return fallback;
  }
}
function timestamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
}

function openUrl(url, headers, timeout, n) {
  n = n || 0;
  return new Promise(function (resolve, reject) {
    if (n > 5) {
      reject(new Error("too many redirects"));
      return;
    }
    var u;
    try {
      u = new URL(url);
    } catch (e) {
      reject(new Error("invalid url"));
      return;
    }
    if (u.protocol !== "https:") {
      reject(new Error("https required"));
      return;
    }
    var rq = https.request(
      u,
      { method: "GET", headers: headers || { "User-Agent": UA } },
      function (rp) {
        var code = rp.statusCode || 0;
        if (code >= 300 && code < 400 && rp.headers && rp.headers.location) {
          rp.resume();
          var next;
          try {
            next = new URL(rp.headers.location, u).href;
          } catch (e) {
            reject(new Error("invalid redirect"));
            return;
          }
          openUrl(next, headers, timeout, n + 1).then(resolve, reject);
          return;
        }
        resolve({ rp: rp, code: code });
      }
    );
    rq.setTimeout(timeout || 15000, function () {
      rq.destroy(new Error("network timeout"));
    });
    rq.on("error", reject);
    rq.end();
  });
}

async function githubJson(url) {
  var r = await openUrl(url, { "User-Agent": UA, Accept: "application/vnd.github+json" }, 15000);
  if (r.code !== 200) {
    r.rp.resume();
    throw new Error("GitHub HTTP " + r.code);
  }
  var chunks = [],
    total = 0;
  for await (var c of r.rp) {
    total += c.length;
    if (total > 1048576) {
      r.rp.destroy();
      throw new Error("GitHub response too large");
    }
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function fetchRelease(tag) {
  if (tag && !/^[0-9A-Za-z._-]{1,40}$/.test(tag)) throw new Error("invalid tag");
  var j = await githubJson(tag ? API + "/tags/" + encodeURIComponent(tag) : API + "/latest");
  var a = (j.assets || []).filter(function (x) {
    return /^NuvioTV-VIDAA-.*\.zip$/.test(x.name || "");
  })[0];
  if (!a) throw new Error("VIDAA archive missing from release");
  var m = /^sha256:([0-9a-f]{64})$/i.exec(String(a.digest || ""));
  return {
    tag: String(j.tag_name || ""),
    prerelease: !!j.prerelease,
    published: j.published_at || "",
    asset: {
      name: a.name,
      size: Number(a.size || 0),
      digest: String(a.digest || ""),
      url: a.browser_download_url || ""
    },
    sha256: m ? m[1].toLowerCase() : ""
  };
}

function localState(root = appRoot()) {
  var active = readJson(path.join(root, "active.json"), null);
  var current = "";
  try {
    current = fs.readlinkSync(path.join(root, "current"));
  } catch (e) {}
  var versions = [];
  try {
    versions = fs
      .readdirSync(path.join(root, "versions"))
      .filter(function (n) {
        return n.charAt(0) !== ".";
      })
      .sort();
  } catch (e) {}
  return {
    active: active
      ? {
          version: active.version || "",
          id: active.id || "",
          installedAt: active.installedAt || "",
          previous: active.previous || null,
          files: active.files ? Object.keys(active.files).length : 0
        }
      : null,
    current: current,
    versions: versions
  };
}

async function probe() {
  var out = {
    ok: true,
    node: process.version,
    uid: typeof process.getuid === "function" ? process.getuid() : -1,
    execPath: process.execPath,
    zlib: typeof zlib.inflateRawSync === "function" && typeof zlib.gunzipSync === "function",
    crypto: typeof crypto.createHash === "function" && typeof crypto.timingSafeEqual === "function"
  };
  var t0 = Date.now();
  try {
    var r = await fetchRelease("");
    out.github = {
      ok: true,
      status: 200,
      ms: Date.now() - t0,
      tag: r.tag,
      prerelease: r.prerelease,
      published: r.published,
      asset: { name: r.asset.name, size: r.asset.size, digest: r.asset.digest, url: r.asset.url }
    };
    var t1 = Date.now();
    var h = await openUrl(r.asset.url, { "User-Agent": UA }, 15000);
    h.rp.resume();
    out.assetHead = { ok: h.code === 200, status: h.code, ms: Date.now() - t1 };
  } catch (e) {
    out.github = { ok: false, error: String((e && e.message) || e) };
  }
  out.done = true;
  return out;
}

function freeSpace(root = appRoot()) {
  try {
    var st = fs.statfsSync(root);
    return Number(st.bavail) * Number(st.bsize);
  } catch (e) {
    return null;
  }
}

function serviceInfoPath(root = appRoot()) {
  return process.env.NUVIO_SERVICEINFO || path.join(path.dirname(root), "pkgs", "serviceinfo.json");
}

// Version folders referenced directly by serviceinfo.json (older installs or
// installs where the launcher could not be written) must never be removed.
function referencedVersions(root = appRoot()) {
  var refs = {};
  try {
    var text = fs.readFileSync(serviceInfoPath(root), "utf8");
    var re = /versions[\\/]+([0-9A-Za-z._-]+)/g;
    var m;
    while ((m = re.exec(text))) refs[m[1]] = true;
  } catch (e) {}
  return refs;
}

// Keep the active version, the previous one and any folder referenced by
// serviceinfo.json; remove the rest of versions/.
async function clean(ids, root = appRoot()) {
  var local = localState(root);
  var active = local.active || {};
  var keep = referencedVersions(root);
  if (active.id) keep[active.id] = true;
  if (active.previous) keep[active.previous] = true;
  var requested = Array.isArray(ids) ? ids : [];
  var versionsRoot = path.join(root, "versions");
  var removed = [];
  var errors = [];
  var names = [];
  try {
    names = fs.readdirSync(versionsRoot);
  } catch (e) {}
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    if (!name || name.charAt(0) === "." || !/^[0-9A-Za-z._-]+$/.test(name)) continue;
    if (keep[name]) continue;
    if (requested.length && requested.indexOf(name) < 0) continue;
    try {
      fs.rmSync(path.join(versionsRoot, name), { recursive: true, force: true });
      removed.push(name);
    } catch (e) {
      errors.push(name + ": " + String((e && e.message) || e));
    }
  }
  return {
    ok: true,
    active: active.id || null,
    previous: active.previous || null,
    referenced: Object.keys(keep),
    removed: removed,
    errors: errors,
    freeSpace: freeSpace(root)
  };
}

async function status(root = appRoot()) {
  return { ok: true, local: localState(root), node: process.version };
}

function versionParts(value) {
  return String(value || "")
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map(function (part) {
      var n = parseInt(part, 10);
      return isNaN(n) ? 0 : n;
    });
}

function compareVersions(a, b) {
  var x = versionParts(a),
    y = versionParts(b);
  for (var i = 0; i < 3; i++) {
    var d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function check(tag) {
  var local = localState();
  var r = await fetchRelease(tag);
  var already = (local.versions || []).filter(function (v) {
    return v.indexOf(r.tag + "-") === 0;
  });
  var disposition = "available";
  if (!r.sha256) disposition = "digest missing";
  else if (local.active && compareVersions(r.tag, local.active.version) <= 0)
    disposition = "up to date";
  else if (r.prerelease) disposition = "prerelease refused";
  return {
    ok: true,
    local: local,
    latest: {
      tag: r.tag,
      published: r.published,
      prerelease: r.prerelease,
      asset: { name: r.asset.name, size: r.asset.size, sha256: r.sha256, url: r.asset.url }
    },
    alreadyPresent: already,
    disposition: disposition
  };
}

function download(url, dest, expectedSize, n) {
  n = n || 0;
  return new Promise(function (resolve, reject) {
    if (n > 5) {
      reject(new Error("too many redirects"));
      return;
    }
    var u;
    try {
      u = new URL(url);
    } catch (e) {
      reject(new Error("invalid url"));
      return;
    }
    if (u.protocol !== "https:") {
      reject(new Error("https required"));
      return;
    }
    var rq = https.request(u, { method: "GET", headers: { "User-Agent": UA } }, function (rp) {
      var code = rp.statusCode || 0;
      if (code >= 300 && code < 400 && rp.headers && rp.headers.location) {
        rp.resume();
        var next;
        try {
          next = new URL(rp.headers.location, u).href;
        } catch (e) {
          reject(new Error("invalid redirect"));
          return;
        }
        download(next, dest, expectedSize, n + 1).then(resolve, reject);
        return;
      }
      if (code !== 200) {
        rp.resume();
        reject(new Error("download HTTP " + code));
        return;
      }
      var out = fs.createWriteStream(dest);
      var h = crypto.createHash("sha256"),
        bytes = 0,
        done = false;
      function fail(e) {
        if (done) return;
        done = true;
        try {
          out.destroy();
        } catch (x) {}
        reject(e);
      }
      rp.on("data", function (c) {
        if (done) return;
        if (expectedSize && bytes + c.length > expectedSize) {
          rp.destroy();
          fail(new Error("archive larger than expected"));
          return;
        }
        h.update(c);
        bytes += c.length;
        if (!out.write(c)) {
          rp.pause();
          out.once("drain", function () {
            if (!done) rp.resume();
          });
        }
      });
      rp.on("end", function () {
        if (!done) out.end();
      });
      rp.on("error", fail);
      out.on("error", fail);
      out.on("finish", function () {
        if (done) return;
        done = true;
        resolve({ bytes: bytes, sha256: h.digest("hex") });
      });
    });
    rq.setTimeout(45000, function () {
      rq.destroy(new Error("network timeout"));
    });
    rq.on("error", reject);
    rq.end();
  });
}

function extractZip(buf, dest) {
  var eocd = -1;
  for (var i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: end of directory not found");
  var count = buf.readUInt16LE(eocd + 10),
    cdSize = buf.readUInt32LE(eocd + 12),
    cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff)
    throw new Error("zip64 not supported");
  if (cdOffset + cdSize > buf.length) throw new Error("zip: directory out of bounds");
  var p = cdOffset,
    files = 0,
    bytes = 0,
    totalDecompressed = 0,
    manifest = {};
  for (var j = 0; j < count; j++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50)
      throw new Error("zip: invalid central entry");
    var flags = buf.readUInt16LE(p + 8),
      method = buf.readUInt16LE(p + 10);
    var compressedSize = buf.readUInt32LE(p + 20),
      uncompressedSize = buf.readUInt32LE(p + 24);
    var nameLen = buf.readUInt16LE(p + 28),
      extraLen = buf.readUInt16LE(p + 30),
      commentLen = buf.readUInt16LE(p + 32);
    var offLocal = buf.readUInt32LE(p + 42);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || offLocal === 0xffffffff)
      throw new Error("zip64 not supported");
    var name = buf
      .slice(p + 46, p + 46 + nameLen)
      .toString("utf8")
      .replace(/\\/g, "/");
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error("encrypted zip refused");
    if (!name || name.charAt(name.length - 1) === "/") continue;
    if (name.charAt(0) === "/" || name.indexOf("\0") >= 0 || name.length > 300)
      throw new Error("zip: path refused " + name);
    var segments = name.split("/");
    for (var k = 0; k < segments.length; k++) {
      if (segments[k] === "" || segments[k] === "." || segments[k] === "..")
        throw new Error("zip: path refused " + name);
    }
    if (offLocal + 30 > buf.length || buf.readUInt32LE(offLocal) !== 0x04034b50)
      throw new Error("zip: invalid local entry " + name);
    var start = offLocal + 30 + buf.readUInt16LE(offLocal + 26) + buf.readUInt16LE(offLocal + 28);
    if (start + compressedSize > buf.length) throw new Error("zip: data out of bounds " + name);
    if (uncompressedSize > MAX_DECOMPRESSED - totalDecompressed)
      throw new Error("zip: too large " + name);
    var raw = buf.slice(start, start + compressedSize),
      content;
    if (method === 0) content = Buffer.from(raw);
    else if (method === 8) {
      try {
        content = zlib.inflateRawSync(raw, {
          maxOutputLength: MAX_DECOMPRESSED - totalDecompressed
        });
      } catch (e) {
        throw new Error("zip: inflate " + name + " " + String((e && e.message) || e));
      }
    } else throw new Error("zip: method " + method + " not supported");
    if (content.length !== uncompressedSize) throw new Error("zip: size " + name);
    files++;
    totalDecompressed += content.length;
    if (files > MAX_FILES || totalDecompressed > MAX_DECOMPRESSED)
      throw new Error("zip: too large");
    var output = path.join(dest, name);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, content);
    manifest[name] = hash(content);
    bytes += content.length;
  }
  return { files: files, bytes: bytes, manifest: manifest };
}

function validPath(name) {
  if (typeof name !== "string" || !name || name.includes("\\") || name.startsWith("/"))
    return false;
  return name.split("/").every(function (part) {
    return part && part !== "." && part !== "..";
  });
}

function validatePackage(staging, extracted) {
  var hashes = (extracted && extracted.manifest) || {};
  if (Object.prototype.hasOwnProperty.call(hashes, "web/preview.js"))
    throw new Error("preview build cannot be installed");
  var manifestPath = path.join(staging, "vidaa.json");
  var manifestBytes;
  try {
    manifestBytes = fs.readFileSync(manifestPath);
  } catch (e) {
    throw new Error("missing vidaa.json");
  }
  var manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch (e) {
    throw new Error("invalid vidaa.json");
  }
  if (
    !manifest ||
    manifest.platform !== "vidaa" ||
    manifest.application !== "com.nuvio.tv" ||
    manifest.format !== 1 ||
    manifest.entry !== "service.cjs" ||
    !/^\d+\.\d+\.\d+$/.test(String(manifest.version || "")) ||
    !manifest.files ||
    typeof manifest.files !== "object"
  ) {
    throw new Error("invalid VIDAA package manifest");
  }
  for (var i = 0; i < REQUIRED.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(manifest.files, REQUIRED[i])) {
      throw new Error("missing VIDAA runtime file: " + REQUIRED[i]);
    }
  }
  var names = Object.keys(manifest.files);
  for (var j = 0; j < names.length; j++) {
    var name = names[j];
    if (!validPath(name) || name === "vidaa.json") throw new Error("invalid manifest path");
    var actual = hashes[name];
    if (!actual) throw new Error("missing package file: " + name);
    if (String(actual).toLowerCase() !== String(manifest.files[name]).toLowerCase())
      throw new Error("file hash mismatch: " + name);
  }
  var extractedNames = Object.keys(hashes);
  for (var k = 0; k < extractedNames.length; k++) {
    var entry = extractedNames[k];
    if (entry !== "vidaa.json" && !Object.prototype.hasOwnProperty.call(manifest.files, entry)) {
      throw new Error("unexpected package file: " + entry);
    }
  }
  return { manifest: manifest, manifestBytes: manifestBytes };
}

function removeDir(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch (e) {}
}

function folderMatches(dir, manifest) {
  var expected = Object.keys(manifest).sort();
  var found = {};
  function visit(relative) {
    var entries;
    try {
      entries = fs.readdirSync(path.join(dir, relative), { withFileTypes: true });
    } catch (e) {
      return false;
    }
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var rel = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!visit(rel)) return false;
      } else if (entry.isFile()) {
        found[rel] = hash(fs.readFileSync(path.join(dir, rel)));
      } else return false;
    }
    return true;
  }
  if (!visit("")) return false;
  var names = Object.keys(found).sort();
  if (names.length !== expected.length) return false;
  for (var j = 0; j < expected.length; j++) {
    if (names[j] !== expected[j]) return false;
    if (String(found[names[j]]).toLowerCase() !== String(manifest[names[j]]).toLowerCase())
      return false;
  }
  return true;
}

function lockFile() {
  return path.join(os.tmpdir(), "nuvio-update.lock");
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return Boolean(e && e.code === "EPERM");
  }
}

function clearStaleLock(file) {
  try {
    var st = fs.statSync(file);
    var age = Date.now() - st.mtimeMs;
    if (age > LOCK_MAX_AGE_MS) {
      fs.unlinkSync(file);
      return true;
    }
    var raw = "";
    try {
      raw = String(fs.readFileSync(file, "utf8")).trim();
    } catch (e) {}
    var pid = Number(raw);
    if (!raw || !Number.isInteger(pid) || pid <= 0) {
      // A lock just created may not have its PID written yet.
      if (age > LOCK_EMPTY_GRACE_MS) {
        fs.unlinkSync(file);
        return true;
      }
      return false;
    }
    if (!pidAlive(pid)) {
      fs.unlinkSync(file);
      return true;
    }
  } catch (e) {}
  return false;
}

async function withLock(fn) {
  var file = lockFile();
  var fd = null;
  try {
    fd = fs.openSync(file, "wx");
  } catch (e) {
    if (e.code === "EEXIST" && clearStaleLock(file)) {
      try {
        fd = fs.openSync(file, "wx");
      } catch (e2) {
        if (e2.code === "EEXIST") throw new Error("update already in progress");
        throw e2;
      }
    } else if (e.code === "EEXIST") throw new Error("update already in progress");
    else throw e;
  }
  try {
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
    fd = null;
    return await fn();
  } finally {
    try {
      if (fd !== null) fs.closeSync(fd);
    } catch (e) {}
    try {
      fs.unlinkSync(file);
    } catch (e) {}
  }
}

async function installArchive(source, root = appRoot()) {
  var tag = source.tag;
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(tag)) throw new Error("invalid release tag");
  var local = localState(root);
  var previous = local.active;
  if (previous && compareVersions(tag, previous.version) <= 0)
    throw new Error("version " + tag + " is not newer than the installed " + previous.version);
  var bytes = fs.readFileSync(source.archivePath);
  if (bytes.length > MAX_ARCHIVE) throw new Error("invalid archive size");
  if (source.sha256 && hash(bytes) !== source.sha256)
    throw new Error("SHA-256 does not match the release");
  var versionsRoot = path.join(root, "versions");
  var staging = path.join(versionsRoot, ".tmp-" + process.pid + "-" + Date.now());
  var target = "";
  var targetCreated = false;
  var replacedDir = null;
  var activeWritten = false;
  var previousRaw = null;
  var tmpActive = path.join(root, "active.json.tmp-" + process.pid);
  var tmpLink = path.join(root, "current.tmp-" + process.pid);
  try {
    previousRaw = fs.readFileSync(path.join(root, "active.json"), "utf8");
  } catch (e) {}
  try {
    fs.mkdirSync(versionsRoot, { recursive: true });
    fs.mkdirSync(staging, { recursive: true });
    var extracted = extractZip(bytes, staging);
    var checked = validatePackage(staging, extracted);
    var manifest = checked.manifest;
    if (manifest.version !== tag)
      throw new Error("manifest version " + manifest.version + " does not match release " + tag);
    var id = manifest.version + "-" + hash(checked.manifestBytes).slice(0, 12);
    target = path.join(versionsRoot, id);
    if (fs.existsSync(target)) {
      if (folderMatches(target, extracted.manifest)) {
        removeDir(staging);
      } else {
        replacedDir = path.join(root, ".replaced-" + process.pid + "-" + Date.now());
        fs.renameSync(target, replacedDir);
        fs.renameSync(staging, target);
        targetCreated = true;
      }
    } else {
      fs.renameSync(staging, target);
      targetCreated = true;
    }
    var backupsDir = path.join(root, "backups");
    fs.mkdirSync(backupsDir, { recursive: true });
    var backupPrefix = "update-" + timestamp();
    if (previousRaw !== null)
      fs.writeFileSync(path.join(backupsDir, backupPrefix + "-active.json"), previousRaw);
    fs.writeFileSync(
      path.join(backupsDir, backupPrefix + "-state.txt"),
      "previous=" + ((previous && previous.id) || "") + "\ncurrent=" + local.current + "\n"
    );
    var newActive = {
      version: tag,
      id: id,
      installedAt: new Date().toISOString(),
      previous:
        previous && previous.id && previous.id !== id
          ? previous.id
          : previous
            ? previous.previous || null
            : null,
      files: manifest.files
    };
    fs.writeFileSync(tmpActive, JSON.stringify(newActive, null, 2));
    fs.renameSync(tmpActive, path.join(root, "active.json"));
    activeWritten = true;
    try {
      fs.unlinkSync(tmpLink);
    } catch (e) {}
    fs.symlinkSync(path.join("versions", id), tmpLink);
    fs.renameSync(tmpLink, path.join(root, "current"));
    removeDir(staging);
    if (replacedDir) {
      removeDir(replacedDir);
      replacedDir = null;
    }
    var cleanup = await clean([], root);
    return {
      ok: true,
      switched: true,
      previous: previous ? previous.id : null,
      installed: {
        id: id,
        version: tag,
        files: extracted.files,
        bytes: extracted.bytes
      },
      archive: { bytes: bytes.length, sha256: source.sha256 || hash(bytes) },
      backup: backupPrefix,
      freeSpace: cleanup.freeSpace,
      cleaned: cleanup.removed
    };
  } catch (e) {
    if (activeWritten) {
      try {
        if (previousRaw !== null) {
          fs.writeFileSync(tmpActive, previousRaw);
          fs.renameSync(tmpActive, path.join(root, "active.json"));
        } else {
          try {
            fs.unlinkSync(path.join(root, "active.json"));
          } catch (x) {}
        }
      } catch (x) {}
      try {
        if (local.current) {
          try {
            fs.unlinkSync(tmpLink);
          } catch (x) {}
          fs.symlinkSync(local.current, tmpLink);
          fs.renameSync(tmpLink, path.join(root, "current"));
        }
      } catch (x) {}
    }
    try {
      fs.unlinkSync(tmpActive);
    } catch (x) {}
    if (targetCreated && target) {
      removeDir(target);
      if (replacedDir) {
        try {
          fs.renameSync(replacedDir, target);
        } catch (x) {}
        replacedDir = null;
      }
    }
    removeDir(staging);
    throw e;
  }
}

async function install(tag, root = appRoot()) {
  var r = await fetchRelease(tag);
  if (!r.sha256) throw new Error("SHA-256 digest missing from release");
  if (r.prerelease && !tag) throw new Error("prerelease refused");
  if (!r.asset.size || r.asset.size > MAX_ARCHIVE) throw new Error("invalid archive size");
  return withLock(async function () {
    var dir = path.join(root, ".update-tmp-" + process.pid + "-" + Date.now());
    try {
      fs.mkdirSync(dir, { recursive: true });
      var archive = path.join(dir, "archive.zip");
      var t0 = Date.now();
      var dl = await download(r.asset.url, archive, r.asset.size, 0);
      if (dl.bytes !== r.asset.size)
        throw new Error("downloaded size " + dl.bytes + " instead of " + r.asset.size);
      if (dl.sha256 !== r.sha256) throw new Error("SHA-256 does not match the release");
      var result = await installArchive(
        {
          tag: r.tag,
          archivePath: archive,
          sha256: r.sha256
        },
        root
      );
      result.archive.downloadMs = Date.now() - t0;
      return result;
    } finally {
      removeDir(dir);
    }
  });
}

async function main() {
  var mode = process.argv[2] || "probe";
  var first = process.argv[3] || "";
  try {
    if (mode === "status") writeOut(await status());
    else if (mode === "probe") writeOut(await probe());
    else if (mode === "clean") writeOut(await clean(process.argv.slice(3).filter(Boolean)));
    else if (mode === "check") writeOut(await check(first));
    else if (mode === "install") writeOut(await install(first));
    else writeOut({ ok: false, error: "unknown mode: " + mode });
  } catch (e) {
    writeOut({ ok: false, error: String((e && e.message) || e) });
  }
}

if (require.main === module) main();

module.exports = {
  status,
  localState,
  clean,
  check,
  install,
  installArchive,
  extractZip,
  validatePackage,
  folderMatches,
  withLock,
  lockFile,
  compareVersions,
  fetchRelease
};
