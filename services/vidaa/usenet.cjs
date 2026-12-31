"use strict";
const { Worker } = require("node:worker_threads");
const path = require("node:path");

// The Usenet engine starts with the first NZB and serves the page on its own loopback port.
function createUsenet({ directory = __dirname } = {}) {
  let current;
  function stop(s = current) {
    if (!s || s !== current) return;
    current = null;
    s.reject(Error("Usenet engine stopped"));
    s.worker.terminate().catch(() => {});
  }
  function start(origin) {
    if (current) return current.ready;
    const s = (current = {
      worker: new Worker(path.join(directory, "usenet-worker.cjs"), {
        workerData: { origin },
        resourceLimits: { maxOldGenerationSizeMb: 128 }
      })
    });
    s.ready = new Promise((resolve, reject) => {
      s.reject = reject;
      s.worker.once("message", (url) => {
        s.url = url;
        resolve(url);
      });
    });
    s.worker.on("error", () => stop(s));
    s.worker.on("exit", () => stop(s));
    return s.ready;
  }
  return {
    start,
    stop: () => stop(),
    owns: (url) => Boolean(current?.url) && url.href.startsWith(current.url + "/")
  };
}
module.exports = { createUsenet };
