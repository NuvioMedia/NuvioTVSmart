"use strict";
// TV service entry registered in /APPS/pkgs/serviceinfo.json.
const { EventEmitter } = require("node:events");
const path = require("node:path");
const { createService } = require("./service.cjs");
const { createCompanion } = require("./companion.cjs");

const DEFAULT_PORT = 8810;

class NuvioVidaaService extends EventEmitter {
  constructor(entry = {}, options = {}) {
    super();
    this.entry = entry;
    this.sid = this.id = "nuvio-tv";
    this.background = true;
    this.permission = null;
    this.listeningMap = new Map();
    this.options = options;
    this.root = options.root || path.join(__dirname, "web");
    this.port = options.port ?? DEFAULT_PORT;
    this.server = null;
    this.companion = null;
  }

  isWorking() {
    return Boolean(this.server?.listening);
  }

  async start() {
    if (this.server) return;
    const companion = createCompanion();
    const audit =
      process.env.NUVIO_VIDAA_LOG === "1"
        ? (event) => console.log(JSON.stringify(event))
        : undefined;
    const server = createService(this.root, { companion, audit });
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
  const service = new NuvioVidaaService({}, { port: Number(process.env.NUVIO_VIDAA_PORT) || DEFAULT_PORT });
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
