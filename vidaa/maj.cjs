"use strict";
// VIDAA service update routes (maj-outil.cjs runs as a child process).
// Every action is local (127.0.0.1). POST actions require c=nuvio and the
// same origin; the server already checked Host and Origin before delegating.
const { spawn } = require("node:child_process");

const ROUTES = new Set([
  "/maj/etat",
  "/maj/verifier",
  "/maj/installer",
  "/maj/installer-zip",
  "/maj/redemarrer",
  "/maj/nettoyer"
]);
const TAG = /^[0-9A-Za-z._-]{1,40}$/;
const SHA = /^[0-9a-f]{64}$/i;
const URL_HTTPS = /^https:\/\/[^\s"']{1,400}$/;

function sendJson(res, status, body) {
  if (res.headersSent) {
    res.end();
    return;
  }
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store"
  });
  res.end(text);
}

function createUpdater({
  outil,
  appRoot = "/APPS/nuvio-app",
  spawnImpl = spawn,
  exit = () => process.exit(0),
  restartDelayMs = 600,
  stateTimeoutMs = 15000,
  verifyTimeoutMs = 30000,
  installTimeoutMs = 300000
} = {}) {
  if (!outil) throw new Error("maj: tool path required");

  function executer(res, mode, args, timeoutMs) {
    let enfant;
    try {
      enfant = spawnImpl(process.execPath, [outil, mode, ...args.filter(Boolean)], {
        env: { ...process.env, NUVIO_APP_ROOT: appRoot },
        stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (error) {
      sendJson(res, 500, { ok: false, erreur: "child: " + error.message });
      return;
    }
    let sortie = "";
    let erreur = "";
    let fini = false;
    let minuteur = null;
    const terminer = (status, body) => {
      if (fini) return;
      fini = true;
      if (minuteur) clearTimeout(minuteur);
      try {
        enfant.kill("SIGKILL");
      } catch (_) {}
      sendJson(res, status, body);
    };
    minuteur = setTimeout(() => terminer(504, { ok: false, erreur: "timed out" }), timeoutMs);
    enfant.stdout?.on("data", (bloc) => {
      if (sortie.length < 131072) sortie += String(bloc);
    });
    enfant.stderr?.on("data", (bloc) => {
      if (erreur.length < 4096) erreur += String(bloc);
    });
    enfant.on("error", (error) => terminer(500, { ok: false, erreur: "child: " + error.message }));
    enfant.on("close", (code) => {
      if (fini) return;
      let resultat = null;
      try {
        resultat = JSON.parse(sortie.trim().split("\n").pop());
      } catch (_) {}
      if (!resultat) {
        resultat = {
          ok: false,
          erreur: "unreadable output",
          code,
          sortie: sortie.slice(0, 300),
          stderr: erreur.slice(0, 300)
        };
      }
      terminer(200, resultat);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://127.0.0.1");
    const chemin = url.pathname;
    const method = req.method || "GET";
    const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
    const memeOrigine = !site || site === "same-origin";
    if (!ROUTES.has(chemin)) {
      sendJson(res, 404, { ok: false, erreur: "unknown route" });
      return;
    }
    if (chemin === "/maj/etat") {
      if (method !== "GET") return sendJson(res, 405, { ok: false, erreur: "method not allowed" });
      return executer(res, "etat", [], stateTimeoutMs);
    }
    if (chemin === "/maj/verifier") {
      if (method !== "GET") return sendJson(res, 405, { ok: false, erreur: "method not allowed" });
      const tag = String(url.searchParams.get("tag") || "");
      if (tag && !TAG.test(tag)) return sendJson(res, 400, { ok: false, erreur: "invalid tag" });
      return executer(res, "verifier", [tag], verifyTimeoutMs);
    }
    if (method !== "POST") return sendJson(res, 405, { ok: false, erreur: "method not allowed" });
    if (!memeOrigine) return sendJson(res, 403, { ok: false, erreur: "origin refused" });
    if (String(url.searchParams.get("c") || "") !== "nuvio") {
      return sendJson(res, 400, { ok: false, erreur: "confirmation required: c=nuvio" });
    }
    if (chemin === "/maj/redemarrer") {
      sendJson(res, 200, { ok: true, action: "restart", delai: restartDelayMs });
      setTimeout(() => {
        try {
          exit();
        } catch (_) {}
      }, restartDelayMs).unref?.();
      return;
    }
    if (chemin === "/maj/nettoyer") {
      const ids = url.searchParams.getAll("id").filter((id) => TAG.test(id));
      return executer(res, "nettoyer", ids, 60000);
    }
    if (chemin === "/maj/installer") {
      const tag = String(url.searchParams.get("tag") || "");
      if (tag && !TAG.test(tag)) return sendJson(res, 400, { ok: false, erreur: "invalid tag" });
      return executer(res, "installer", [tag], installTimeoutMs);
    }
    const tag = String(url.searchParams.get("tag") || "");
    const sha = String(url.searchParams.get("sha256") || "");
    const source = String(url.searchParams.get("url") || "");
    if (!TAG.test(tag)) return sendJson(res, 400, { ok: false, erreur: "invalid tag" });
    if (!SHA.test(sha)) return sendJson(res, 400, { ok: false, erreur: "invalid sha256" });
    if (!URL_HTTPS.test(source)) return sendJson(res, 400, { ok: false, erreur: "invalid url" });
    return executer(res, "installer-zip", [source, sha.toLowerCase(), tag], installTimeoutMs);
  }

  return { routes: ROUTES, handle };
}

module.exports = { createUpdater, ROUTES };
