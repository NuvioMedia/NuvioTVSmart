"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REQUEST_TIMEOUT_MS = 55000;
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_STDERR = 1500;

function createSubtitleWorker(options = {}) {
  const directory = options.directory || __dirname;
  const workerPath = options.workerPath || path.join(directory, "subtitle-worker.cjs");
  const execPath = options.execPath || process.execPath;
  const requestTimeoutMs = Math.max(1000, Number(options.requestTimeoutMs) || REQUEST_TIMEOUT_MS);
  const idleTimeoutMs = Math.max(1000, Number(options.idleTimeoutMs) || IDLE_TIMEOUT_MS);
  const spawnImpl = options.spawn || spawn;
  const pending = new Map();
  let child = null;
  let sequence = 0;
  let idleTimer = null;
  let stderrTail = "";
  let failures = 0;
  let lastFailure = "";

  function available() {
    try {
      return fs.statSync(workerPath).isFile();
    } catch (_) {
      return false;
    }
  }

  function clearIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function scheduleIdleStop() {
    clearIdleTimer();
    if (pending.size || !child) return;
    idleTimer = setTimeout(() => stop(), idleTimeoutMs);
    idleTimer.unref?.();
  }

  function failPending(code, message) {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      const error = Object.assign(new Error(message), { code });
      entry.reject(error);
      pending.delete(id);
    }
  }

  function handleExit(code, signal, current) {
    if (current !== child) return;
    child = null;
    clearIdleTimer();
    failures++;
    const detail = stderrTail
      .replace(/https?:\/\/[^\s"'<>]+/gi, "<url>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 500);
    lastFailure =
      "Subtitle extractor stopped (" +
      (code === null ? "signal " + signal : "exit " + code) +
      ")" +
      (detail ? ": " + detail : "");
    console.error("[vidaa] " + lastFailure);
    const stopped = new Error(lastFailure);
    stopped.code = "SUBTITLE_WORKER_EXITED";
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(stopped);
      pending.delete(id);
    }
  }

  function start() {
    if (child) return child;
    // Load the worker source in a plain child process instead of requiring a
    // file under /APPS from the service module resolver.
    const script =
      "const fs=require('fs'),path=require('path'),{createRequire}=require('module');" +
      "const p=" +
      JSON.stringify(workerPath) +
      ";" +
      "const m={exports:{}};" +
      "new Function('require','module','exports','__filename','__dirname',fs.readFileSync(p,'utf8'))" +
      "(createRequire(p),m,m.exports,p,path.dirname(p));";
    const spawned = spawnImpl(execPath, ["--max-old-space-size=64", "-e", script], {
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      env: { ...process.env }
    });
    child = spawned;
    stderrTail = "";
    spawned.stderr?.on("data", (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-MAX_STDERR);
    });
    spawned.stderr?.on("error", () => {});
    spawned.on("message", (message) => {
      if (spawned !== child) return;
      const entry = pending.get(message?.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.ok) {
        entry.resolve(message.result);
      } else {
        const failure = message.error || {};
        entry.reject(
          Object.assign(new Error(String(failure.message || "Subtitle extraction failed")), {
            code: String(failure.code || "SUBTITLE_EXTRACTION_FAILED"),
            details: failure.details == null ? null : failure.details
          })
        );
      }
      scheduleIdleStop();
    });
    spawned.on("error", (error) => {
      if (spawned !== child) return;
      child = null;
      clearIdleTimer();
      failPending("SUBTITLE_WORKER_UNAVAILABLE", String((error && error.message) || error));
      try {
        spawned.kill("SIGKILL");
      } catch (_) {}
    });
    spawned.on("exit", (code, signal) => handleExit(code, signal, spawned));
    return spawned;
  }

  // One extraction at a time: the app can ask for the timeline and a window
  // together, and two Matroska scans in the same worker exhausted the
  // service's memory on the projector.
  let serial = Promise.resolve();

  function request(method, parameters, isMp4 = false) {
    const run = () => requestOne(method, parameters, isMp4);
    const next = serial.then(run, run);
    serial = next.catch(() => {});
    return next;
  }

  function requestOne(method, parameters, isMp4 = false) {
    if (!available()) {
      return Promise.reject(
        Object.assign(new Error("Subtitle extractor is unavailable"), {
          code: "SUBTITLE_WORKER_UNAVAILABLE"
        })
      );
    }
    return new Promise((resolve, reject) => {
      clearIdleTimer();
      const id = ++sequence;
      let worker;
      try {
        worker = start();
      } catch (error) {
        reject(
          Object.assign(new Error(String((error && error.message) || error)), {
            code: "SUBTITLE_WORKER_UNAVAILABLE"
          })
        );
        return;
      }
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        const error = Object.assign(new Error("Subtitle extractor timed out"), {
          code: "SUBTITLE_WORKER_TIMEOUT"
        });
        reject(error);
        if (worker === child) stop(error);
      }, requestTimeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      try {
        worker.send({ id, method, parameters, isMp4: Boolean(isMp4) }, (error) => {
          if (!error) return;
          const entry = pending.get(id);
          if (!entry) return;
          pending.delete(id);
          clearTimeout(entry.timer);
          entry.reject(
            Object.assign(new Error(String(error.message || error)), {
              code: "SUBTITLE_WORKER_UNAVAILABLE"
            })
          );
          scheduleIdleStop();
        });
      } catch (error) {
        const entry = pending.get(id);
        if (entry) {
          pending.delete(id);
          clearTimeout(entry.timer);
          entry.reject(
            Object.assign(new Error(String((error && error.message) || error)), {
              code: "SUBTITLE_WORKER_UNAVAILABLE"
            })
          );
          scheduleIdleStop();
        }
      }
    });
  }

  function stop(reason) {
    clearIdleTimer();
    const worker = child;
    child = null;
    if (!worker) return;
    const error =
      reason instanceof Error
        ? reason
        : Object.assign(new Error("Subtitle extractor stopped"), {
            code: "SUBTITLE_WORKER_STOPPED"
          });
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
      pending.delete(id);
    }
    try {
      worker.kill("SIGKILL");
    } catch (_) {}
  }

  return {
    get available() {
      return available();
    },
    get workerPath() {
      return workerPath;
    },
    request(method, parameters, isMp4) {
      return request(method, parameters, isMp4);
    },
    clear() {
      if (!child) return Promise.resolve({ cleared: true });
      return request("clear", {}, false);
    },
    stop,
    status() {
      return {
        available: available(),
        running: Boolean(child),
        failures,
        lastFailure
      };
    }
  };
}

module.exports = { createSubtitleWorker, REQUEST_TIMEOUT_MS, IDLE_TIMEOUT_MS };
