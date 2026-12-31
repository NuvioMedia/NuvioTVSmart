"use strict";
// Nuvio TV update tool for VIDAA, started as a child process by the
// local service (vidaa/tv-service.cjs) or directly from the command line.
//   node maj-outil.cjs etat
//   node maj-outil.cjs verifier [tag]
//   node maj-outil.cjs installer [tag]
//   node maj-outil.cjs installer-zip <url> <sha256> <tag>
//   node maj-outil.cjs sonde
// Prints one JSON object on stdout. Root: NUVIO_APP_ROOT,
// otherwise the script directory. No credentials are used.
const fs = require("fs");
const path = require("path");
const https = require("https");
const zlib = require("zlib");
const crypto = require("crypto");
const os = require("os");

const RACINE = process.env.NUVIO_APP_ROOT || path.resolve(__dirname, "..");
const API = "https://api.github.com/repos/NuvioMedia/NuvioTVSmart/releases";
const UA = "nuvio-vidaa-maj/2";
const MAX_FICHIERS = 4000;
const MAX_DECOMPRIME = 400 * 1024 * 1024;

function ecrit(o) {
  process.stdout.write(JSON.stringify(o) + "\n");
}
function hache(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}
function litJson(p, defaut) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) {
    return defaut;
  }
}
function horodatage() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
}

function ouvrir(url, headers, timeout, n) {
  n = n || 0;
  return new Promise(function (ok, ko) {
    if (n > 5) {
      ko(new Error("too many redirects"));
      return;
    }
    var u;
    try {
      u = new URL(url);
    } catch (e) {
      ko(new Error("invalid url"));
      return;
    }
    if (u.protocol !== "https:") {
      ko(new Error("https required"));
      return;
    }
    var rq = https.request(
      u,
      { method: "GET", headers: headers || { "User-Agent": UA } },
      function (rp) {
        var code = rp.statusCode || 0;
        if (code >= 300 && code < 400 && rp.headers && rp.headers.location) {
          rp.resume();
          var suite;
          try {
            suite = new URL(rp.headers.location, u).href;
          } catch (e) {
            ko(new Error("invalid redirect"));
            return;
          }
          ouvrir(suite, headers, timeout, n + 1).then(ok, ko);
          return;
        }
        ok({ rp: rp, code: code });
      }
    );
    rq.setTimeout(timeout || 15000, function () {
      rq.destroy(new Error("network timeout"));
    });
    rq.on("error", ko);
    rq.end();
  });
}

async function jsonGithub(url) {
  var r = await ouvrir(url, { "User-Agent": UA, Accept: "application/vnd.github+json" }, 15000);
  if (r.code !== 200) {
    r.rp.resume();
    throw new Error("GitHub HTTP " + r.code);
  }
  var morceaux = [],
    total = 0;
  for await (var c of r.rp) {
    total += c.length;
    if (total > 1048576) {
      r.rp.destroy();
      throw new Error("GitHub response too large");
    }
    morceaux.push(c);
  }
  return JSON.parse(Buffer.concat(morceaux).toString("utf8"));
}

async function release(tag) {
  if (tag && !/^[0-9A-Za-z._-]{1,40}$/.test(tag)) throw new Error("invalid tag");
  var j = await jsonGithub(tag ? API + "/tags/" + encodeURIComponent(tag) : API + "/latest");
  var a = (j.assets || []).filter(function (x) {
    return /^NuvioTV-VIDAA-.*\.zip$/.test(x.name || "");
  })[0];
  if (!a) throw new Error("VIDAA archive missing from release");
  var m = /^sha256:([0-9a-f]{64})$/i.exec(String(a.digest || ""));
  return {
    tag: String(j.tag_name || ""),
    prerelease: !!j.prerelease,
    publie: j.published_at || "",
    asset: {
      name: a.name,
      size: Number(a.size || 0),
      digest: String(a.digest || ""),
      url: a.browser_download_url || ""
    },
    shaAttendu: m ? m[1].toLowerCase() : ""
  };
}

function etatLocal() {
  var actif = litJson(path.join(RACINE, "active.json"), null);
  var courant = "";
  try {
    courant = fs.readlinkSync(path.join(RACINE, "current"));
  } catch (e) {}
  var versions = [];
  try {
    versions = fs
      .readdirSync(path.join(RACINE, "versions"))
      .filter(function (n) {
        return n.charAt(0) !== ".";
      })
      .sort();
  } catch (e) {}
  return {
    actif: actif
      ? {
          version: actif.version || "",
          id: actif.id || "",
          installedAt: actif.installedAt || "",
          previous: actif.previous || null,
          fichiers: actif.files ? Object.keys(actif.files).length : 0
        }
      : null,
    courant: courant,
    versions: versions
  };
}

async function sonde() {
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
    var r = await release("");
    out.github = {
      ok: true,
      status: 200,
      ms: Date.now() - t0,
      tag: r.tag,
      prerelease: r.prerelease,
      publie: r.publie,
      asset: { name: r.asset.name, size: r.asset.size, digest: r.asset.digest, url: r.asset.url }
    };
    var t1 = Date.now();
    var h = await ouvrir(r.asset.url, { "User-Agent": UA }, 15000);
    h.rp.resume();
    out.assetHead = { ok: h.code === 200, status: h.code, ms: Date.now() - t1 };
  } catch (e) {
    out.github = { ok: false, erreur: String((e && e.message) || e) };
  }
  out.fini = true;
  return out;
}

function espaceLibre() {
  try {
    var st = fs.statfsSync(RACINE);
    return Number(st.bavail) * Number(st.bsize);
  } catch (e) {
    return null;
  }
}

// Keep the active version and the previous one; remove the rest of versions/.
async function nettoyer(ids) {
  var local = etatLocal();
  var actif = local.actif || {};
  var garder = {};
  if (actif.id) garder[actif.id] = true;
  if (actif.previous) garder[actif.previous] = true;
  var demandes = Array.isArray(ids) ? ids : [];
  var racineVersions = path.join(RACINE, "versions");
  var supprimees = [];
  var erreurs = [];
  var noms = [];
  try {
    noms = fs.readdirSync(racineVersions);
  } catch (e) {}
  for (var i = 0; i < noms.length; i++) {
    var nom = noms[i];
    if (!nom || nom.charAt(0) === "." || !/^[0-9A-Za-z._-]+$/.test(nom)) continue;
    if (garder[nom]) continue;
    if (demandes.length && demandes.indexOf(nom) < 0) continue;
    try {
      fs.rmSync(path.join(racineVersions, nom), { recursive: true, force: true });
      supprimees.push(nom);
    } catch (e) {
      erreurs.push(nom + ": " + String((e && e.message) || e));
    }
  }
  return {
    ok: true,
    active: actif.id || null,
    previous: actif.previous || null,
    supprimees: supprimees,
    erreurs: erreurs,
    espace_libre: espaceLibre()
  };
}

async function etat() {
  return { ok: true, local: etatLocal(), node: process.version };
}

async function verifier(tag) {
  var local = etatLocal();
  var r = await release(tag);
  var deja = (local.versions || []).filter(function (v) {
    return v.indexOf(r.tag + "-") === 0;
  });
  var disposition = "installation available";
  if (!r.shaAttendu) disposition = "digest missing";
  else if (local.actif && local.actif.version === r.tag) disposition = "up to date";
  else if (r.prerelease) disposition = "prerelease refused";
  return {
    ok: true,
    local: local,
    derniere: {
      tag: r.tag,
      publie: r.publie,
      prerelease: r.prerelease,
      asset: { nom: r.asset.name, taille: r.asset.size, sha256: r.shaAttendu, url: r.asset.url }
    },
    dejaPresentes: deja,
    disposition: disposition
  };
}

function telecharge(url, dest, attendu, n) {
  n = n || 0;
  return new Promise(function (ok, ko) {
    if (n > 5) {
      ko(new Error("too many redirects"));
      return;
    }
    var u;
    try {
      u = new URL(url);
    } catch (e) {
      ko(new Error("invalid url"));
      return;
    }
    if (u.protocol !== "https:") {
      ko(new Error("https required"));
      return;
    }
    var fin = fs.createWriteStream(dest);
    var h = crypto.createHash("sha256"),
      octets = 0,
      fini = false,
      erreur = null;
    function echec(e) {
      if (fini) return;
      fini = true;
      erreur = e;
      try {
        fin.destroy();
      } catch (x) {}
      ko(e);
    }
    var rq = https.request(u, { method: "GET", headers: { "User-Agent": UA } }, function (rp) {
      var code = rp.statusCode || 0;
      if (code >= 300 && code < 400 && rp.headers && rp.headers.location) {
        rp.resume();
        var suite;
        try {
          suite = new URL(rp.headers.location, u).href;
        } catch (e) {
          echec(new Error("invalid redirect"));
          return;
        }
        fin.destroy();
        telecharge(suite, dest, attendu, n + 1).then(ok, ko);
        return;
      }
      if (code !== 200) {
        rp.resume();
        echec(new Error("download HTTP " + code));
        return;
      }
      rp.on("data", function (c) {
        if (fini) return;
        if (attendu && octets + c.length > attendu) {
          rp.destroy();
          echec(new Error("archive larger than expected"));
          return;
        }
        h.update(c);
        octets += c.length;
        if (!fin.write(c)) {
          rp.pause();
          fin.once("drain", function () {
            if (!fini) rp.resume();
          });
        }
      });
      rp.on("end", function () {
        if (!fini) fin.end();
      });
      rp.on("error", function (e) {
        echec(e);
      });
    });
    rq.setTimeout(45000, function () {
      rq.destroy(new Error("network timeout"));
    });
    rq.on("error", function (e) {
      echec(e);
    });
    fin.on("error", function (e) {
      echec(e);
    });
    fin.on("finish", function () {
      if (fini) return;
      fini = true;
      ok({ octets: octets, sha256: h.digest("hex") });
    });
    rq.end();
  });
}

function extraitZip(buf, dest) {
  var eocd = -1;
  for (var i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: end of directory not found");
  var nb = buf.readUInt16LE(eocd + 10),
    tailleCD = buf.readUInt32LE(eocd + 12),
    offCD = buf.readUInt32LE(eocd + 16);
  if (nb === 0xffff || tailleCD === 0xffffffff || offCD === 0xffffffff)
    throw new Error("zip64 not supported");
  if (offCD + tailleCD > buf.length) throw new Error("zip: directory out of bounds");
  var p = offCD,
    fichiers = 0,
    octets = 0,
    totalDecomp = 0,
    manifest = {};
  for (var j = 0; j < nb; j++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50)
      throw new Error("zip: invalid central entry");
    var drapeaux = buf.readUInt16LE(p + 8),
      methode = buf.readUInt16LE(p + 10);
    var comp = buf.readUInt32LE(p + 20),
      decomp = buf.readUInt32LE(p + 24);
    var lNom = buf.readUInt16LE(p + 28),
      lExtra = buf.readUInt16LE(p + 30),
      lComm = buf.readUInt16LE(p + 32);
    var offLocal = buf.readUInt32LE(p + 42);
    if (comp === 0xffffffff || decomp === 0xffffffff || offLocal === 0xffffffff)
      throw new Error("zip64 not supported");
    var nom = buf
      .slice(p + 46, p + 46 + lNom)
      .toString("utf8")
      .replace(/\\/g, "/");
    p += 46 + lNom + lExtra + lComm;
    if (drapeaux & 1) throw new Error("encrypted zip refused");
    if (!nom || nom.charAt(nom.length - 1) === "/") continue;
    if (nom.charAt(0) === "/" || nom.indexOf("\0") >= 0 || nom.length > 300)
      throw new Error("zip: path refused " + nom);
    var segs = nom.split("/");
    for (var k = 0; k < segs.length; k++) {
      if (segs[k] === "" || segs[k] === "." || segs[k] === "..")
        throw new Error("zip: path refused " + nom);
    }
    if (offLocal + 30 > buf.length || buf.readUInt32LE(offLocal) !== 0x04034b50)
      throw new Error("zip: invalid local entry " + nom);
    var debut = offLocal + 30 + buf.readUInt16LE(offLocal + 26) + buf.readUInt16LE(offLocal + 28);
    if (debut + comp > buf.length) throw new Error("zip: data out of bounds " + nom);
    var brut = buf.slice(debut, debut + comp),
      contenu;
    if (methode === 0) contenu = Buffer.from(brut);
    else if (methode === 8) {
      try {
        contenu = zlib.inflateRawSync(brut);
      } catch (e) {
        throw new Error("zip: inflate " + nom + " " + String((e && e.message) || e));
      }
    } else throw new Error("zip: method " + methode + " not supported");
    if (contenu.length !== decomp) throw new Error("zip: size " + nom);
    fichiers++;
    totalDecomp += contenu.length;
    if (fichiers > MAX_FICHIERS || totalDecomp > MAX_DECOMPRIME) throw new Error("zip: too large");
    var sortie = path.join(dest, nom);
    fs.mkdirSync(path.dirname(sortie), { recursive: true });
    fs.writeFileSync(sortie, contenu);
    manifest[nom] = hache(contenu);
    octets += contenu.length;
  }
  return { fichiers: fichiers, octets: octets, manifest: manifest };
}

function retireDir(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch (e) {}
}

var TAILLE_MAX = 200 * 1024 * 1024;

async function avecVerrou(fn) {
  var verrou = path.join(os.tmpdir(), "nuvio-maj.lock");
  var fd = null;
  try {
    fd = fs.openSync(verrou, "wx");
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
    fd = null;
  } catch (e) {
    if (e.code === "EEXIST") throw new Error("installation already in progress");
    throw e;
  }
  try {
    return await fn();
  } finally {
    try {
      if (fd !== null) fs.closeSync(fd);
    } catch (e) {}
    try {
      fs.unlinkSync(verrou);
    } catch (e) {}
  }
}

async function installer(tag) {
  var r = await release(tag);
  if (!r.shaAttendu) throw new Error("SHA-256 digest missing from release");
  if (r.prerelease && !tag) throw new Error("prerelease refused");
  if (!r.asset.size || r.asset.size > TAILLE_MAX) throw new Error("invalid archive size");
  return avecVerrou(function () {
    return installerVerrouille({
      tag: r.tag,
      url: r.asset.url,
      shaAttendu: r.shaAttendu,
      tailleAttendue: r.asset.size
    });
  });
}

async function installerZip(url, sha, tag) {
  if (!/^https:\/\/[^\s]{1,400}$/.test(String(url || ""))) throw new Error("invalid archive url");
  if (!/^[0-9a-f]{64}$/i.test(String(sha || ""))) throw new Error("invalid expected SHA-256");
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(String(tag || ""))) throw new Error("invalid tag");
  return avecVerrou(function () {
    return installerVerrouille({
      tag: tag,
      url: url,
      shaAttendu: String(sha).toLowerCase(),
      tailleAttendue: 0
    });
  });
}

async function installerVerrouille(source) {
  var local = etatLocal();
  var ancien = local.actif;
  var r = {
    tag: source.tag,
    shaAttendu: source.shaAttendu,
    asset: { url: source.url, size: source.tailleAttendue || 0 }
  };
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(r.tag)) throw new Error("invalid release tag");
  if (!/^[0-9a-f]{64}$/.test(r.shaAttendu)) throw new Error("invalid expected SHA-256");
  var id = r.tag + "-" + r.shaAttendu.slice(0, 12);
  if (ancien && ancien.version === r.tag && ancien.id === id)
    throw new Error("already up to date (" + r.tag + ")");
  var racineVersions = path.join(RACINE, "versions");
  var cible = path.join(racineVersions, id);
  if (fs.existsSync(cible)) throw new Error("version already present: " + id);
  var hor = horodatage();
  var tmp = path.join(RACINE, ".maj-tmp-" + process.pid + "-" + Date.now());
  var staging = path.join(racineVersions, ".tmp-" + id + "-" + process.pid);
  var cibleCreee = false,
    activeEcrit = false;
  var ancienBrut = null;
  try {
    ancienBrut = fs.readFileSync(path.join(RACINE, "active.json"), "utf8");
  } catch (e) {}
  try {
    fs.mkdirSync(tmp, { recursive: true });
    fs.mkdirSync(racineVersions, { recursive: true });
    retireDir(staging);
    fs.mkdirSync(staging, { recursive: true });

    var archive = path.join(tmp, "archive.zip");
    var t0 = Date.now();
    var dl = await telecharge(r.asset.url, archive, r.asset.size || TAILLE_MAX, 0);
    if (r.asset.size && dl.octets !== r.asset.size)
      throw new Error("downloaded size " + dl.octets + " instead of " + r.asset.size);
    if (dl.sha256 !== r.shaAttendu) throw new Error("SHA-256 does not match the release");
    var msDl = Date.now() - t0;
    var buf = fs.readFileSync(archive);
    var ex = extraitZip(buf, staging);
    if (!ex.manifest["service.cjs"] || !ex.manifest["web/index.html"] || ex.fichiers < 20)
      throw new Error("incomplete archive");
    try {
      fs.unlinkSync(archive);
    } catch (e) {}

    // back up before switching
    var dossierBackups = path.join(RACINE, "backups");
    fs.mkdirSync(dossierBackups, { recursive: true });
    var prefixe = "maj-" + hor;
    if (ancienBrut !== null)
      fs.writeFileSync(path.join(dossierBackups, prefixe + "-active.json"), ancienBrut);
    fs.writeFileSync(
      path.join(dossierBackups, prefixe + "-etat.txt"),
      "ancien=" + ((ancien && ancien.id) || "") + "\ncourant=" + local.courant + "\n"
    );

    fs.renameSync(staging, cible);
    cibleCreee = true;
    var clefs = Object.keys(ex.manifest).sort();
    var files = {};
    for (var c = 0; c < clefs.length; c++) files[clefs[c]] = ex.manifest[clefs[c]];
    var nouvelActif = {
      version: r.tag,
      id: id,
      installedAt: new Date().toISOString(),
      previous:
        ancien && ancien.id && ancien.id !== id
          ? ancien.id
          : ancien
            ? ancien.previous || null
            : null,
      files: files
    };
    var tmpActif = path.join(RACINE, "active.json.tmp-" + process.pid);
    fs.writeFileSync(tmpActif, JSON.stringify(nouvelActif, null, 2));
    fs.renameSync(tmpActif, path.join(RACINE, "active.json"));
    activeEcrit = true;
    var lienTmp = path.join(RACINE, "current.tmp-" + process.pid);
    try {
      fs.unlinkSync(lienTmp);
    } catch (e) {}
    fs.symlinkSync(path.join("versions", id), lienTmp);
    fs.renameSync(lienTmp, path.join(RACINE, "current"));
    retireDir(tmp);
    var nettoyage = await nettoyer([]);
    return {
      ok: true,
      bascule: true,
      ancien: ancien ? ancien.id : null,
      nouveau: { id: id, version: r.tag, fichiers: ex.fichiers, octets: ex.octets },
      archive: { octets: dl.octets, sha256: dl.sha256, telechargement_ms: msDl },
      sauvegarde: prefixe,
      espace_libre: nettoyage.espace_libre,
      nettoyage: nettoyage.supprimees
    };
  } catch (e) {
    // roll back if the switch already started
    if (activeEcrit) {
      try {
        if (ancienBrut !== null) {
          var tmpR = path.join(RACINE, "active.json.tmp-" + process.pid);
          fs.writeFileSync(tmpR, ancienBrut);
          fs.renameSync(tmpR, path.join(RACINE, "active.json"));
        } else {
          try {
            fs.unlinkSync(path.join(RACINE, "active.json"));
          } catch (x) {}
        }
      } catch (x) {}
      try {
        if (local.courant) {
          var lr = path.join(RACINE, "current.tmp-" + process.pid);
          try {
            fs.unlinkSync(lr);
          } catch (x) {}
          fs.symlinkSync(local.courant, lr);
          fs.renameSync(lr, path.join(RACINE, "current"));
        }
      } catch (x) {}
    }
    if (cibleCreee) retireDir(cible);
    retireDir(staging);
    retireDir(tmp);
    throw e;
  }
}

async function principal() {
  var mode = process.argv[2] || "sonde";
  var premier = process.argv[3] || "";
  try {
    if (mode === "etat") ecrit(await etat());
    else if (mode === "sonde") ecrit(await sonde());
    else if (mode === "nettoyer") ecrit(await nettoyer(process.argv.slice(3).filter(Boolean)));
    else if (mode === "verifier") ecrit(await verifier(premier));
    else if (mode === "installer") ecrit(await installer(premier));
    else if (mode === "installer-zip")
      ecrit(await installerZip(premier, process.argv[4] || "", process.argv[5] || ""));
    else ecrit({ ok: false, erreur: "unknown mode: " + mode });
  } catch (e) {
    ecrit({ ok: false, erreur: String((e && e.message) || e) });
  }
}

if (require.main === module) principal();

module.exports = {
  etat,
  etatLocal,
  nettoyer,
  verifier,
  installer,
  installerZip,
  extraitZip,
  release
};
