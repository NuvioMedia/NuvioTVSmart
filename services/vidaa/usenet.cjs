"use strict";
const path = require("node:path");
const { startEngineProcess } = require("./engine-process.cjs");

// The Usenet engine starts with the first NZB and serves the page on its own loopback port.
function createUsenet({ directory = __dirname } = {}) {
  let current;
  function stop(s = current, message = "Usenet engine stopped") {
    if (!s || s !== current) return;
    current = null;
    s.reject(Error(message));
    s.child.kill();
  }
  function start(origin) {
    if (current) return current.ready;
    const { child, detail } = startEngineProcess(path.join(directory, "usenet-worker.cjs"), {
      heapMb: 128,
      init: { origin }
    });
    const s = (current = { child });
    s.ready = new Promise((resolve, reject) => {
      s.reject = reject;
      child.once("message", (url) => {
        s.url = url;
        resolve(url);
      });
    });
    child.on("error", (error) => {
      if (s !== current) return;
      const message =
        "Usenet engine stopped (" + (error?.code || error?.message || "child process error") + ")";
      console.error("[vidaa] " + message);
      stop(s, message);
    });
    child.on("exit", (code, signal) => {
      if (s !== current) return;
      const message =
        "Usenet engine stopped (" +
        (code === null ? "signal " + signal : "exit " + code) +
        ")" +
        detail();
      console.error("[vidaa] " + message);
      stop(s, message);
    });
    return s.ready;
  }
  return {
    start,
    stop: () => stop(),
    owns: (url) => Boolean(current?.url) && url.href.startsWith(current.url + "/")
  };
}
module.exports = { createUsenet };
