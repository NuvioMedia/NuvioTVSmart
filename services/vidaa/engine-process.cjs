"use strict";
const { spawn } = require("node:child_process");

// VIDAA's phoenix service runs with a 9 MB V8 heap limit that every worker
// thread shares, so the engines run in a child Node process with their own heap.
function startEngineProcess(scriptPath, { heapMb = 96, init } = {}) {
  // Load the worker source in a plain child process instead of requiring a
  // file under /APPS from the service module resolver.
  const script =
    "const fs=require('fs'),path=require('path'),{createRequire}=require('module');" +
    "const p=" +
    JSON.stringify(scriptPath) +
    ";" +
    "const m={exports:{}};" +
    "new Function('require','module','exports','__filename','__dirname',fs.readFileSync(p,'utf8'))" +
    "(createRequire(p),m,m.exports,p,path.dirname(p));";
  const child = spawn(process.execPath, ["--max-old-space-size=" + heapMb, "-e", script], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    serialization: "advanced"
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + String(chunk)).slice(-2000);
  });
  child.stderr.on("error", () => {});
  function detail() {
    const tail = stderr
      .replace(/https?:\/\/[^\s"'<>]+/gi, "<url>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
    return tail ? ": " + tail : "";
  }
  if (init !== undefined) child.send(init);
  return { child, detail };
}
module.exports = { startEngineProcess };
