"use strict";
// TV service entry registered in /APPS/pkgs/serviceinfo.json.
const { EventEmitter } = require("node:events");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const Module = require("node:module");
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

function readActiveId(appRoot) {
  try {
    const active = JSON.parse(fs.readFileSync(path.join(appRoot, "active.json"), "utf8"));
    const id = String((active && active.id) || "");
    return /^[0-9A-Za-z._-]+$/.test(id) ? id : "";
  } catch (_) {
    return "";
  }
}

function sameDirectory(a, b) {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch (_) {
    return false;
  }
}

function probeService(port, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let settled = false;
    const retry = (error) => {
      if (settled) return;
      if (Date.now() - started >= timeoutMs) {
        settled = true;
        reject(error);
      } else {
        setTimeout(attempt, 100);
      }
    };
    const attempt = () => {
      if (settled) return;
      const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 1000 }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          if (body.length < 4096) body += chunk;
        });
        res.on("end", () => {
          if (settled) return;
          if (res.statusCode === 200 && /__NUVIO_VIDAA_SESSION__/.test(body)) {
            settled = true;
            resolve(true);
          } else {
            retry(new Error("unexpected answer HTTP " + res.statusCode));
          }
        });
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", (error) => retry(error));
    };
    attempt();
  });
}

function restoreState(appRoot, snapshot, result) {
  let activeRaw = snapshot && typeof snapshot.activeRaw === "string" ? snapshot.activeRaw : null;
  let current = snapshot && typeof snapshot.current === "string" ? snapshot.current : null;
  if (activeRaw === null && result && result.backup) {
    try {
      activeRaw = fs.readFileSync(
        path.join(appRoot, "backups", result.backup + "-active.json"),
        "utf8"
      );
    } catch (_) {}
  }
  if (current === null && result && result.backup) {
    try {
      const state = fs.readFileSync(
        path.join(appRoot, "backups", result.backup + "-state.txt"),
        "utf8"
      );
      const match = /^current=(.*)$/m.exec(state);
      if (match && match[1].trim()) current = match[1].trim();
    } catch (_) {}
  }
  if (activeRaw !== null) {
    const tmpActive = path.join(appRoot, "active.json.reload-" + process.pid);
    fs.writeFileSync(tmpActive, activeRaw);
    fs.renameSync(tmpActive, path.join(appRoot, "active.json"));
  }
  if (current) {
    const tmpLink = path.join(appRoot, "current.reload-" + process.pid);
    try {
      fs.unlinkSync(tmpLink);
    } catch (_) {}
    fs.symlinkSync(current, tmpLink);
    fs.renameSync(tmpLink, path.join(appRoot, "current"));
  }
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
    this.updater = null;
    this.delegate = null;
    this.reloading = false;
  }

  isWorking() {
    if (this.delegate) return this.delegate.isWorking();
    return Boolean(this.server?.listening);
  }

  async start() {
    if (this.server || this.delegate) return;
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
      token,
      reload: (result, snapshot) => this.reloadActive(result, snapshot)
    });
    const server = createService(this.root, { companion, audit, updater });
    server.maxConnections = 64;
    this.companion = companion;
    this.updater = updater;
    this.server = server;
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(this.port, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
    } catch (error) {
      this.server = null;
      this.companion = null;
      this.updater = null;
      try {
        updater.close();
      } catch (_) {}
      try {
        companion.close();
      } catch (_) {}
      try {
        server.close();
        server.closeAllConnections?.();
      } catch (_) {}
      throw error;
    }
    this.port = server.address().port;
    server.on("error", (error) => console.error("nuvio-tv service error", error.message));
    this.emit("started", this.sid);
  }

  async stopOwn() {
    const server = this.server;
    this.server = null;
    const updater = this.updater;
    this.updater = null;
    const companion = this.companion;
    this.companion = null;
    let closed = null;
    if (server && server.listening) {
      closed = new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 2000);
        timer.unref?.();
        server.once("close", finish);
        try {
          server.close();
        } catch (_) {
          finish();
        }
        try {
          server.closeAllConnections?.();
        } catch (_) {}
      });
    }
    try {
      updater?.close?.();
    } catch (_) {}
    try {
      companion?.close?.();
    } catch (_) {}
    if (closed) await closed;
  }

  async stop() {
    if (this.delegate) {
      const delegate = this.delegate;
      this.delegate = null;
      await delegate.stop();
      this.emit("stopped", this.sid);
      return;
    }
    await this.stopOwn();
    this.emit("stopped", this.sid);
  }

  optionsForReload() {
    const base = this.options && typeof this.options === "object" ? { ...this.options } : {};
    delete base.root;
    delete base.directory;
    return { ...base, appRoot: this.appRoot, dataRoot: this.dataRoot, port: this.port };
  }

  async reloadActive(result = {}, snapshot = null) {
    if (this.reloading || this.delegate) {
      return { ok: false, error: "reload already in progress" };
    }
    this.reloading = true;
    try {
      return await this.performReload(result, snapshot);
    } finally {
      this.reloading = false;
    }
  }

  async performReload(result, snapshot) {
    const appRoot = this.appRoot;
    const activeId = readActiveId(appRoot);
    const newDirectory = activeId ? path.join(appRoot, "versions", activeId) : "";
    const newServiceFile = newDirectory ? path.join(newDirectory, "service.cjs") : "";
    let ready = false;
    try {
      ready =
        Boolean(newServiceFile) &&
        fs.existsSync(newServiceFile) &&
        sameDirectory(path.join(appRoot, "current"), newDirectory);
    } catch (_) {}

    await this.stopOwn();

    let nextService = null;
    let failure = null;
    try {
      if (!ready) throw new Error("active package is not ready");
      const load = Module.createRequire(newServiceFile);
      const NextService = load(newServiceFile);
      if (typeof NextService !== "function") throw new Error("invalid service entry");
      nextService = new NextService(this.entry || {}, this.optionsForReload());
      nextService.on?.("started", (sid) => this.emit("started", sid));
      nextService.on?.("stopped", (sid) => this.emit("stopped", sid));
      await nextService.start();
      if (!nextService.isWorking()) throw new Error("new service is not listening");
      if (nextService.directory && !sameDirectory(nextService.directory, newDirectory)) {
        throw new Error("new service loaded another package");
      }
      await probeService(this.port);
    } catch (error) {
      failure = error;
    }

    if (!failure && nextService) {
      this.delegate = nextService;
      return { ok: true, reloaded: true, id: activeId };
    }

    const message = String((failure && failure.message) || failure || "reload failed");
    console.error("nuvio-tv reload failed: " + message);
    if (nextService) {
      try {
        await nextService.stop();
      } catch (_) {}
    }
    try {
      restoreState(appRoot, snapshot, result);
    } catch (error) {
      console.error("nuvio-tv reload restore failed: " + String((error && error.message) || error));
    }
    try {
      await this.start();
      await probeService(this.port);
      return { ok: false, rolledBack: true, error: message };
    } catch (rollbackError) {
      const rollbackMessage = String(
        (rollbackError && rollbackError.message) || rollbackError || "rollback failed"
      );
      console.error("nuvio-tv reload rollback failed: " + rollbackMessage);
      try {
        await this.stopOwn();
      } catch (_) {}
      return {
        ok: false,
        rolledBack: false,
        error: message + "; rollback failed: " + rollbackMessage
      };
    }
  }

  async callAPI(outer, params = {}) {
    if (this.delegate) return this.delegate.callAPI(outer, params);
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
