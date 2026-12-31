"use strict";
// Shared lock file for VIDAA updates: the updater child (update-tool.cjs) and
// the in-process reload in the service use the same file.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const LOCK_MAX_AGE_MS = 10 * 60 * 1000;
const LOCK_EMPTY_GRACE_MS = 10 * 1000;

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
    const st = fs.statSync(file);
    const age = Date.now() - st.mtimeMs;
    if (age > LOCK_MAX_AGE_MS) {
      fs.unlinkSync(file);
      return true;
    }
    let raw = "";
    try {
      raw = String(fs.readFileSync(file, "utf8")).trim();
    } catch (_) {}
    const pid = Number(raw);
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
  } catch (_) {}
  return false;
}

async function withLock(fn) {
  const file = lockFile();
  let fd = null;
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
    } catch (_) {}
    try {
      fs.unlinkSync(file);
    } catch (_) {}
  }
}

module.exports = {
  LOCK_MAX_AGE_MS,
  LOCK_EMPTY_GRACE_MS,
  lockFile,
  pidAlive,
  clearStaleLock,
  withLock
};
