"use strict";
// TV service entry registered in /APPS/pkgs/serviceinfo.json.
const { EventEmitter } = require("node:events");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createService } = require("./service.cjs");
const { createCompanion } = require("./companion.cjs");
const { createUpdater } = require("./update.cjs");

const DEFAULT_PORT = 8810;

function resolveAppDirectory(appRoot) {
  const candidates = [];
  try {
    const active = JSON.parse(fs.readFileSync(path.join(appRoot, "active.json"), "utf8"));
    const id = String((active && active.id) || "");
    if (/^[0-9A-Za-z._-]+$/.test(id)) candidates.push(path.join(appRoot, "versions", id));
  } catch (_) {}
  candidates.push(path.join(appRoot, "current"), __dirname);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "web", "index.html"))) return dir;
  }
  return __dirname;
}

class NuvioVidaaService extends EventEmitter {
  constructor(entry = {}, options = {}) {
    super();
    this.entry = entry;
    this.sid = this.id = "nuvio-tv";
    this.background = true;
    this.permission = null;
    this.listeningMap = new Map();
    this.options = options;
    const appRoot = options.appRoot || "/APPS/nuvio-app";
    this.appRoot = appRoot;
    this.directory = options.directory || resolveAppDirectory(appRoot);
    this.dataRoot =
      options.dataRoot === undefined ? (fs.existsSync(appRoot) ? appRoot : "") : options.dataRoot;
    this.root = options.root || path.join(this.directory, "web");
    this.port = options.port ?? DEFAULT_PORT;
    this.server = null;
    this.companion = null;
  }

  isWorking() {
    return Boolean(this.server?.listening);
  }

  async start() {
    if (this.server) return;
    const token = randomBytes(32).toString("hex");
    const companion = createCompanion({
      directory: this.directory,
      dataRoot: this.dataRoot,
      token
    });
    const audit =
      process.env.NUVIO_VIDAA_LOG === "1"
        ? (event) => console.log(JSON.stringify(event))
        : undefined;
    const updater = createUpdater({
      tool: path.join(__dirname, "update-tool.cjs"),
      appRoot: this.appRoot,
      token
    });
    const server = createService(this.root, { companion, audit, updater });
    server.maxConnections = 64;
    this.companion = companion;
    this.server = server;
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    this.port = server.address().port;
    server.on("error", (error) => console.error("nuvio-tv service error", error.message));
    this.emit("started", this.sid);
  }

  async stop() {
    const server = this.server;
    this.server = null;
    if (server) {
      server.close();
      server.closeAllConnections?.();
    }
    const companion = this.companion;
    this.companion = null;
    companion?.close?.();
    this.emit("stopped", this.sid);
  }

  async callAPI(outer, params = {}) {
    this.emit(
      "APIFinished",
      outer,
      this.sid,
      params.api === "status"
        ? { ret: true, msg: { ok: this.isWorking(), port: this.port } }
        : { ret: false, msg: "Unsupported API" }
    );
  }
}

if (require.main === module) {
  if (typeof process.send === "function") process.send("ready");
  const service = new NuvioVidaaService(
    {},
    { port: Number(process.env.NUVIO_VIDAA_PORT) || DEFAULT_PORT }
  );
  service
    .start()
    .then(() => console.log("http://127.0.0.1:" + service.port + "/"))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  const stop = () => service.stop().finally(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

module.exports = NuvioVidaaService;
module.exports.createService = createService;
module.exports.createCompanion = createCompanion;
