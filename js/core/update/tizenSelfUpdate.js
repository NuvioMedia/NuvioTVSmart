import pako from "pako";
import { Platform } from "../../platform/index.js";
import { normalizeAppVersion } from "./appUpdateService.js";

// Tizen self-update. The release WGT on GitHub is read in pieces (HTTP Range):
// its update.json lists every replaceable file with a SHA-256, and only files
// that differ from what the TV already holds are downloaded. The new copy is
// written to wgt-private/nuvio-update/<version>/ and picked up at the next
// start by update-loader.js, which falls back to the package if it fails.
// Everything here runs in small steps, waits while a video plays and never
// throws into the caller: a failed attempt is simply tried at a later start.

const ROOT = "wgt-private";
const UPDATES_DIR = "nuvio-update";
const MANIFEST = "update.json";
const TAIL_BYTES = 65536;
const RANGE_SLACK = 1024;
const IDLE_TIMEOUT_MS = 30000;
const ATTEMPTS = 3;
const INFLATE_SLICE = 65536;
// Tizen's file writes run on the page thread: ~0.8 ms per KB for bytes
// (writeData, even "NonBlocking"), ~0.2 ms per KB as base64 (measured on a
// UE50RU7400). Slices this size stay under a frame and yield in between.
const BASE64_SLICE = 3 * 16384;
const BYTES_SLICE = 16384;
const STORAGE_MARGIN = 20 * 1024 * 1024;
const NOTES_LIMIT = 8000;
const BUSY_POLL_MS = 5000;
const AUTO_START_DELAY_MS = 30000;
const LEGACY_FILES = ["app.bundle.legacy.js", "core-js.legacy.bundle.js"];
const MODERN_FILES = ["app.bundle.js", "core-js.bundle.js"];
const MODERN_CHUNK_PREFIX = "chunks/";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function failure(message, permanent = false) {
  const error = new Error(message);
  error.permanent = permanent;
  return error;
}

function loader() {
  return globalThis.NuvioUpdateLoader || null;
}

export function isSelfUpdateSupported() {
  const fs = globalThis.tizen?.filesystem;
  return Boolean(
    Platform.isTizen() &&
    Number(loader()?.shell) >= 2 &&
    loader().persisted !== false &&
    fs &&
    (typeof fs.openFile === "function" || typeof fs.resolve === "function") &&
    globalThis.crypto?.subtle?.digest
  );
}

// ---------- network ----------

// XHR rather than fetch: it reads file:// too, and it can be aborted on every
// Tizen engine (Chromium 63 has no AbortController).
function requestBytes(url, { start, end, idleTimeoutMs = IDLE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer = 0;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        xhr.abort();
        reject(failure("Update download stalled"));
      }, idleTimeoutMs);
    };
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    if (start !== undefined) {
      xhr.setRequestHeader("Range", `bytes=${start}-${end}`);
    }
    xhr.onprogress = arm;
    xhr.onload = () => {
      clearTimeout(timer);
      const local = /^file:/i.test(url);
      if ((local && xhr.response) || xhr.status === 200 || xhr.status === 206) {
        resolve({ status: local ? 200 : xhr.status, bytes: new Uint8Array(xhr.response) });
      } else {
        const error = failure(`Update download failed: HTTP ${xhr.status}`);
        error.status = xhr.status;
        reject(error);
      }
    };
    xhr.onerror = () => {
      clearTimeout(timer);
      reject(failure("Update download failed"));
    };
    arm();
    xhr.send();
  });
}

async function withRetry(task) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      const status = Number(error?.status || 0);
      const retryable = !error?.permanent && (status === 0 || status === 429 || status >= 500);
      if (attempt >= ATTEMPTS || !retryable) {
        throw error;
      }
      await sleep(2000 * attempt * attempt);
    }
  }
}

// Bytes start..end (inclusive) of the asset. A server that ignores Range
// answers 200 with the whole file: keep it and slice locally from then on.
async function readRange(zip, start, end) {
  if (zip.whole) {
    return zip.whole.subarray(start, end + 1);
  }
  const { status, bytes } = await withRetry(() => requestBytes(zip.url, { start, end }));
  if (status === 200 && bytes.length === zip.size) {
    if ((await sha256Hex(bytes)) !== zip.sha256) throw failure("Invalid complete WGT digest");
    zip.whole = bytes;
    return bytes.subarray(start, end + 1);
  }
  if (bytes.length !== end - start + 1) {
    throw failure("Update download returned the wrong range");
  }
  return bytes;
}

// ---------- zip ----------

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function utf8(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 16384));
  return decodeURIComponent(escape(text));
}

export function findEndOfCentralDirectory(tail) {
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (u32(tail, offset) === 0x06054b50) {
      return {
        entries: u16(tail, offset + 10),
        size: u32(tail, offset + 12),
        offset: u32(tail, offset + 16)
      };
    }
  }
  throw failure("Update package is not a zip file", true);
}

export function parseCentralDirectory(bytes, count) {
  const entries = new Map();
  let offset = 0;
  for (let index = 0; index < count; index += 1) {
    if (u32(bytes, offset) !== 0x02014b50) {
      throw failure("Update package directory is damaged", true);
    }
    const nameLength = u16(bytes, offset + 28);
    const extraLength = u16(bytes, offset + 30);
    const commentLength = u16(bytes, offset + 32);
    const name = utf8(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, {
      method: u16(bytes, offset + 10),
      compressedSize: u32(bytes, offset + 20),
      size: u32(bytes, offset + 24),
      extraLength,
      localOffset: u32(bytes, offset + 42)
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function openRemoteZip({ url, size, sha256 }, whole = null) {
  const zip = { url, size, sha256, whole, entries: null };
  const tailStart = Math.max(0, size - TAIL_BYTES);
  const tail = await readRange(zip, tailStart, size - 1);
  const end = findEndOfCentralDirectory(tail);
  const directory =
    end.offset >= tailStart
      ? tail.subarray(end.offset - tailStart, end.offset - tailStart + end.size)
      : await readRange(zip, end.offset, end.offset + end.size - 1);
  zip.entries = parseCentralDirectory(directory, end.entries);
  return zip;
}

async function inflateInSlices(compressed, pause) {
  const inflater = new pako.Inflate({ raw: true });
  for (let offset = 0; offset < compressed.length; offset += INFLATE_SLICE) {
    await pause();
    const last = offset + INFLATE_SLICE >= compressed.length;
    inflater.push(compressed.subarray(offset, offset + INFLATE_SLICE), last);
    if (inflater.err) {
      throw failure(`Update file could not be unpacked: ${inflater.msg}`);
    }
    if (!last) {
      await sleep(0);
    }
  }
  return inflater.result;
}

async function readZipEntry(zip, name, size, pause = async () => {}) {
  const entry = zip.entries.get(name);
  if (
    !entry ||
    entry.size > 32 * 1024 * 1024 ||
    (size !== undefined && size !== entry.size) ||
    (entry.method !== 0 && entry.method !== 8)
  ) {
    throw failure(`Update package has no usable ${name}`, true);
  }
  const span = 30 + name.length * 4 + entry.extraLength + RANGE_SLACK;
  let chunk = await readRange(
    zip,
    entry.localOffset,
    Math.min(zip.size - 1, entry.localOffset + span + entry.compressedSize)
  );
  const dataStart = 30 + u16(chunk, 26) + u16(chunk, 28);
  if (u32(chunk, 0) !== 0x04034b50) {
    throw failure("Update package entry is damaged", true);
  }
  if (dataStart + entry.compressedSize > chunk.length) {
    chunk = await readRange(
      zip,
      entry.localOffset,
      entry.localOffset + dataStart + entry.compressedSize - 1
    );
  }
  const compressed = chunk.subarray(dataStart, dataStart + entry.compressedSize);
  return entry.method === 0 ? compressed : inflateInSlices(compressed, pause);
}

// ---------- files ----------

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  let hex = "";
  for (let index = 0; index < digest.length; index += 1) {
    hex += (digest[index] < 16 ? "0" : "") + digest[index].toString(16);
  }
  return hex;
}

function tizenCall(run) {
  return new Promise((resolve, reject) => {
    try {
      run(resolve, (error) => reject(failure(String(error?.message || error), true)));
    } catch (error) {
      reject(failure(String(error?.message || error), true));
    }
  });
}

// Tizen 5.0+ has the path-based API; Tizen 3/4 only the File/FileStream one.
function createFileSystem(fs = globalThis.tizen.filesystem) {
  const modern = typeof fs.openFile === "function";
  const resolve = (path) => tizenCall((ok, fail) => fs.resolve(path, ok, fail, "rw"));

  async function ensureDirectory(path) {
    if (modern) {
      if (!fs.pathExists(path)) {
        await tizenCall((ok, fail) => fs.createDirectory(path, true, ok, fail));
      }
      return;
    }
    const parts = path.split("/");
    let current = await resolve(parts[0]);
    for (const part of parts.slice(1)) {
      try {
        current = current.resolve(part);
      } catch (_) {
        current = current.createDirectory(part);
      }
    }
  }

  async function writeFile(path, bytes, pause = async () => {}) {
    // The base64 stream is the fast path; the byte API only where it is gone.
    if (typeof fs.resolve !== "function") {
      const handle = fs.openFile(path, "w");
      try {
        for (let offset = 0; offset < bytes.length; offset += BYTES_SLICE) {
          await pause();
          handle.writeData(bytes.subarray(offset, offset + BYTES_SLICE));
          await sleep(0);
        }
      } finally {
        handle.close();
      }
      return;
    }
    const slash = path.lastIndexOf("/");
    const directory = await resolve(path.slice(0, slash));
    const name = path.slice(slash + 1);
    let file;
    try {
      file = directory.resolve(name);
    } catch (_) {
      file = directory.createFile(name);
    }
    const stream = await tizenCall((ok, fail) => file.openStream("w", ok, fail, "UTF-8"));
    try {
      for (let offset = 0; offset < bytes.length; offset += BASE64_SLICE) {
        await pause();
        const slice = bytes.subarray(offset, offset + BASE64_SLICE);
        stream.writeBase64(btoa(String.fromCharCode.apply(null, slice)));
        await sleep(0);
      }
    } finally {
      stream.close();
    }
  }

  async function removeDirectory(path) {
    if (modern) {
      if (fs.pathExists(path)) {
        await tizenCall((ok, fail) => fs.deleteDirectory(path, true, ok, fail));
      }
      return;
    }
    const slash = path.lastIndexOf("/");
    let parent;
    let child;
    try {
      parent = await resolve(path.slice(0, slash));
      child = parent.resolve(path.slice(slash + 1));
    } catch (_) {
      return;
    }
    await tizenCall((ok, fail) => parent.deleteDirectory(child.fullPath, true, ok, fail));
  }

  async function listDirectories(path) {
    try {
      if (!fs.resolve && fs.listDirectory) {
        const paths = await tizenCall((ok, fail) => fs.listDirectory(path, ok, fail));
        return paths.map((value) => String(value).replace(/\/$/, "").split("/").pop());
      }
      const directory = await resolve(path);
      const files = await tizenCall((ok, fail) => directory.listFiles(ok, fail));
      return files.filter((file) => file.isDirectory).map((file) => file.name);
    } catch (_) {
      return [];
    }
  }

  async function toUri(path) {
    if (typeof fs.toURI === "function") {
      return fs.toURI(path);
    }
    return (await resolve(path)).toURI();
  }

  function copyFile(source, target) {
    return tizenCall((ok, fail) => fs.copyFile(source, target, true, ok, fail));
  }
  return {
    ensureDirectory,
    writeFile,
    removeDirectory,
    listDirectories,
    toUri,
    copyFile: typeof fs.copyFile === "function" ? copyFile : null
  };
}

function freeStorageBytes() {
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), 3000);
    function resolve(value) {
      clearTimeout(timer);
      done(value);
    }
    try {
      globalThis.tizen.systeminfo.getPropertyValue(
        "STORAGE",
        (storage) => {
          const internal = (storage?.units || []).find((unit) => unit.type === "INTERNAL");
          resolve(internal ? Number(internal.availableCapacity) : null);
        },
        () => resolve(null)
      );
    } catch (_) {
      resolve(null);
    }
  });
}

async function readLocalManifest(baseUrl) {
  try {
    const { bytes } = await requestBytes(baseUrl + MANIFEST, { idleTimeoutMs: 10000 });
    return JSON.parse(utf8(bytes));
  } catch (_) {
    return null;
  }
}

// ---------- plan ----------

// Which files to take from where: the package or the running update when the
// hash matches, the release otherwise. The bundles this engine never loads are
// left out (boot-guard.js picks one pair per Chromium version).
export function planUpdate(remote, { installed, current, legacyRuntime }) {
  const skipped = new Set(legacyRuntime ? MODERN_FILES : LEGACY_FILES);
  const files = [];
  let downloadBytes = 0;
  let writeBytes = 0;
  Object.keys(remote.files || {}).forEach((path) => {
    if (
      skipped.has(path) ||
      (legacyRuntime && path.indexOf(MODERN_CHUNK_PREFIX) === 0) ||
      path.indexOf("..") !== -1 ||
      path.charAt(0) === "/"
    ) {
      return;
    }
    const [sha256, size] = remote.files[path];
    let source = "remote";
    if (installed?.manifest?.files?.[path]?.[0] === sha256) {
      source = installed.base;
    } else if (current?.manifest?.files?.[path]?.[0] === sha256) {
      source = current.base;
    } else {
      downloadBytes += size;
    }
    writeBytes += size;
    files.push({ path, sha256, size, source });
  });
  return { files, downloadBytes, writeBytes };
}

// ---------- state ----------

function readState() {
  return loader()?.read?.() || {};
}

function writeState(state) {
  if (loader()?.write?.(state) !== true) throw failure("Cannot persist update state", true);
}

export function isUpdateStaged(tag) {
  const state = readState();
  const version = normalizeAppVersion(tag);
  return Boolean(
    (state.next && state.next.version === version) ||
    (state.ready && state.ready.version === version)
  );
}

export function getReadyUpdate(tag) {
  const ready = readState().ready;
  if (!ready || !ready.version || !ready.dir) return null;
  if (tag !== undefined && ready.version !== normalizeAppVersion(tag)) return null;
  return ready;
}

// Promotes a completed manual download to the update the next start applies.
// `auto` records that the automatic-install preference started it, so the
// "updated automatically" banner is shown only in that case.
export function activateReadyUpdate({ auto = false } = {}) {
  const state = readState();
  const ready = state.ready;
  if (!ready || !ready.version || !ready.dir) {
    throw failure("No update is ready to install", true);
  }
  writeState({ ...state, ready: null, trials: 0, next: { ...ready, auto: Boolean(auto) } });
  return ready;
}

// ---------- staging ----------

export function automaticUpdatesEnabled() {
  return loader()?.persisted !== false && readState().autoInstall === true;
}

let epoch = 0;
export function setAutomaticUpdates(enabled) {
  const state = readState();
  writeState({ ...state, autoInstall: Boolean(enabled) });
  epoch++;
  globalThis.dispatchEvent?.(new Event("nuvio-update-preference"));
}

let inflight = null;
let inflightVersion = null;
let progressListener = null;

async function waitWhileBusy(isBusy) {
  while (isBusy?.()) {
    await sleep(BUSY_POLL_MS);
  }
}

async function verifiedAsset(asset) {
  const { bytes } = await withRetry(() => requestBytes(asset.url));
  if (bytes.length !== asset.size || (await sha256Hex(bytes)) !== asset.sha256) {
    throw failure("GitHub release checksum mismatch");
  }
  return bytes;
}

// GitHub hashes the sidecar separately, so a range download never has to
// trust checksums from an unverified ZIP. Older releases require the full WGT.
async function releasePlan(update) {
  const asset = update.tizenPackage;
  const version = normalizeAppVersion(update.tag);
  if (!/^\d+\.\d+\.\d+$/.test(version) || !asset?.sha256) throw failure("Invalid release", true);
  let zip;
  let bytes;
  if (asset.manifest) {
    bytes = await verifiedAsset(asset.manifest);
  } else {
    zip = await openRemoteZip(asset, await verifiedAsset(asset));
    bytes = await readZipEntry(zip, MANIFEST);
  }
  const remote = JSON.parse(utf8(bytes));
  if (
    remote.version !== version ||
    !Number.isInteger(remote.minShell) ||
    remote.minShell < 2 ||
    remote.minShell > loader().shell
  ) {
    throw failure("This release needs Nuvio TV Installer", true);
  }
  let total = 0;
  for (const [path, meta] of Object.entries(remote.files || {})) {
    if (
      !/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) ||
      path.includes("..") ||
      !Array.isArray(meta) ||
      !/^[a-f0-9]{64}$/.test(meta[0]) ||
      !Number.isSafeInteger(meta[1]) ||
      meta[1] < 0 ||
      (total += meta[1]) > 128 * 1024 * 1024
    ) {
      throw failure("Invalid update manifest", true);
    }
  }
  const guard = globalThis.NuvioBootGuard;
  const decideLegacyRuntime = guard?.isLegacyBundleRuntimeForEngine || guard?.isLegacyBundleRuntime;
  const legacyRuntime = Boolean(decideLegacyRuntime?.call(guard));
  for (const path of [
    "main.js",
    "boot-guard.js",
    legacyRuntime ? LEGACY_FILES[0] : MODERN_FILES[0]
  ]) {
    if (!remote.files?.[path]) throw failure("Incomplete update manifest", true);
  }
  return { version, remote, bytes, zip, legacyRuntime, digest: await sha256Hex(bytes) };
}

async function matchesFile(url, file) {
  try {
    const { bytes } = await requestBytes(url, { idleTimeoutMs: 10000 });
    return bytes.length === file.size && (await sha256Hex(bytes)) === file.sha256;
  } catch (_) {
    return false;
  }
}

async function stage(update, { isBusy, fs = createFileSystem(), automatic, prepared }) {
  const generation = epoch;
  async function pause() {
    await waitWhileBusy(isBusy);
    if (automatic && (generation !== epoch || !automaticUpdatesEnabled()))
      throw failure("Automatic updates paused");
  }
  await pause();
  const shell = loader();
  const release = prepared || (await releasePlan(update));
  const { version, remote, bytes: manifestBytes, digest, legacyRuntime } = release;
  if (shell.compare(version, shell.running) <= 0)
    throw failure("Use Installer for a downgrade", true);
  const state = readState();
  const installed = {
    base: shell.packageBase,
    manifest: await readLocalManifest(shell.packageBase)
  };
  const current = shell.fromUpdate
    ? { base: shell.dir, manifest: await readLocalManifest(shell.dir) }
    : null;
  const plan = planUpdate(remote, { installed, current, legacyRuntime });
  const services = plan.files.filter((file) => file.path.startsWith("services/"));
  const changedServices = services.some((file) => file.source !== installed.base);
  // Without openFile (Tizen 3/4) only shell 3 can point the services at the copy.
  const includeServices =
    changedServices &&
    (typeof globalThis.tizen?.filesystem?.openFile === "function" || shell.shell >= 3);
  const files = plan.files.filter((file) => includeServices || !file.path.startsWith("services/"));
  const directory = ROOT + "/" + UPDATES_DIR + "/" + version;
  if (state.ready && state.ready.version !== version) {
    writeState({ ...state, ready: null });
  }
  const keep = [
    version,
    shell.running,
    state.active?.version,
    state.previous?.version,
    state.next?.version,
    state.ready?.version === version ? version : null
  ];
  await removeOtherVersions(fs, keep);
  const resume = state.staging?.digest === digest && state.staging?.version === version;
  if (!resume) await fs.removeDirectory(directory);
  await fs.ensureDirectory(directory);
  const uri = String(await fs.toUri(directory)).replace(/\/?$/, "/");
  const pending = [];
  let remaining = manifestBytes.length;
  for (const file of files) {
    await pause();
    if (resume && (await matchesFile(uri + file.path, file))) continue;
    pending.push(file);
    remaining += file.size;
  }
  let free = await freeStorageBytes();
  if (
    free !== null &&
    free < remaining + STORAGE_MARGIN &&
    state.previous &&
    state.previous.version !== shell.running &&
    state.previous.version !== state.active?.version &&
    /^\d+\.\d+\.\d+$/.test(state.previous.version)
  ) {
    writeState({ ...readState(), previous: null });
    await fs.removeDirectory(ROOT + "/" + UPDATES_DIR + "/" + state.previous.version);
    free = await freeStorageBytes();
  }
  if (free !== null && free < remaining + STORAGE_MARGIN)
    throw failure("Not enough free space on the TV for the update", true);
  writeState({ ...readState(), staging: { version, digest } });
  const directories = new Set();
  let zip = release.zip;
  const total = remaining;
  for (const file of pending) {
    await pause();
    const target = directory + "/" + file.path;
    const parent = target.slice(0, target.lastIndexOf("/"));
    if (!directories.has(parent)) {
      await fs.ensureDirectory(parent);
      directories.add(parent);
    }
    let copied = false;
    if (file.source !== "remote") {
      const base =
        file.source === installed.base
          ? "wgt-package"
          : ROOT + "/" + UPDATES_DIR + "/" + shell.running;
      if (fs.copyFile) {
        try {
          await fs.copyFile(base + "/" + file.path, target);
          copied = await matchesFile(uri + file.path, file);
        } catch (_) {
          /* Some firmware cannot copy from the read-only package. */
        }
      }
      if (!copied) {
        const local = await requestBytes(file.source + file.path).catch(() => null);
        if (local && (await sha256Hex(local.bytes)) === file.sha256) {
          await fs.writeFile(target, local.bytes, pause);
          copied = await matchesFile(uri + file.path, file);
        }
      }
    }
    if (!copied) {
      await pause();
      if (!zip) zip = await openRemoteZip(update.tizenPackage);
      const bytes = await readZipEntry(zip, file.path, file.size, pause);
      if (bytes.length !== file.size || (await sha256Hex(bytes)) !== file.sha256)
        throw failure("Update file failed verification: " + file.path);
      await fs.writeFile(target, bytes, pause);
      if (!(await matchesFile(uri + file.path, file)))
        throw failure("Could not verify saved file: " + file.path);
    }
    remaining -= file.size;
    progressListener?.(Math.floor((100 * (total - remaining)) / total));
    await sleep(0);
  }
  await fs.writeFile(directory + "/" + MANIFEST, manifestBytes, pause);
  if (!(await matchesFile(uri + MANIFEST, { size: manifestBytes.length, sha256: digest })))
    throw failure("Cannot verify saved manifest");
  await pause();
  const existing = readState();
  writeState({
    ...existing,
    staging: null,
    trials: 0,
    ready:
      existing.next && existing.next.version === version
        ? existing.next
        : {
            version,
            dir: uri,
            digest,
            services: includeServices,
            minShell: remote.minShell,
            bundleRuntime: legacyRuntime ? "legacy" : "modern",
            title: String(update.title || version).slice(0, 200),
            notes: String(update.notes || "").slice(0, NOTES_LIMIT),
            shellChanged:
              !installed.manifest ||
              installed.manifest.shellHash !== remote.shellHash ||
              (changedServices && !includeServices)
          }
  });
}

async function removeOtherVersions(fs, keep) {
  for (const name of await fs.listDirectories(`${ROOT}/${UPDATES_DIR}`)) {
    if (/^\d+\.\d+\.\d+$/.test(name) && !keep.includes(name)) {
      await fs.removeDirectory(`${ROOT}/${UPDATES_DIR}/${name}`).catch(() => {});
    }
  }
}

// Downloads and prepares the update once, however many callers ask for it.
export function stageSelfUpdate(update, options = {}) {
  if (!isSelfUpdateSupported() || !update?.tizenPackage) {
    return Promise.reject(failure("Self-update is not available on this TV", true));
  }
  if (isUpdateStaged(update.tag)) {
    return Promise.resolve();
  }
  if (readState().bad?.[normalizeAppVersion(update.tag)]) {
    // update-loader.js set this version aside: only the installer can help now.
    return Promise.reject(failure("This update could not start on this TV", true));
  }
  const tag = normalizeAppVersion(update.tag);
  if (inflight && inflightVersion !== tag)
    return Promise.reject(failure("A different release is being prepared"));
  if (options.onProgress) {
    // The update prompt follows an automatic download that already started.
    progressListener = options.onProgress;
  }
  if (!inflight) {
    inflightVersion = tag;
    inflight = stage(update, options).finally(() => {
      inflightVersion = null;
      inflight = null;
      progressListener = null;
    });
  }
  return inflight;
}

// Applies a prepared update the next time the user leaves the app, so the
// reload is never seen. The app also picks it up at its next start.
let applyOnHideRegistered = false;
export function applyWhenHidden({ isBusy } = {}) {
  if (applyOnHideRegistered || typeof document === "undefined") {
    return;
  }
  applyOnHideRegistered = true;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && readState().next && !isBusy?.()) {
      globalThis.location.reload();
    }
  });
}

// The release shown once after the app started on a new update.
export function takeAppliedUpdateNotice() {
  const shell = loader();
  if (!shell?.fromUpdate) {
    return null;
  }
  const state = readState();
  const entry = state.next?.version === shell.running ? state.next : state.active;
  if (!entry || entry.version !== shell.running || state.announced === entry.version) {
    return null;
  }
  if (!shell.write({ ...state, announced: entry.version })) return null;
  return {
    tag: entry.version,
    title: entry.title,
    notes: entry.notes,
    shellChanged: Boolean(entry.shellChanged),
    auto: Boolean(entry.auto)
  };
}

// Silent path at start-up. Resolves true when the update is (or will be)
// handled here, false when only Nuvio TV Installer can install it.
export async function autoUpdate(update, { isBusy } = {}) {
  if (!isSelfUpdateSupported()) {
    return false;
  }
  if (!automaticUpdatesEnabled()) return false;
  if (!update?.tizenPackage) {
    // The release workflow uploads the WGT a few minutes after publishing; the
    // installer needs it too, so wait for a later start instead of prompting.
    throw failure("Release package is not ready");
  }
  try {
    if (!getReadyUpdate(update.tag)) {
      if (!isUpdateStaged(update.tag)) {
        // Leave the start-up (catalogs, artwork, sync) the network and the CPU.
        await sleep(AUTO_START_DELAY_MS);
      }
      if (!automaticUpdatesEnabled()) return false;
      await stageSelfUpdate(update, { isBusy, automatic: true });
    }
    if (!automaticUpdatesEnabled()) return false;
    activateReadyUpdate({ auto: true });
    applyWhenHidden({ isBusy });
    return true;
  } catch (error) {
    console.warn("Tizen self-update failed", error);
    if (!automaticUpdatesEnabled()) return false;
    if (!error?.permanent) throw error;
    update.installerRequired = true;
    return false;
  }
}

// For the update prompt: an installer that prepares the update and restarts.
export async function resolveTizenSelfUpdater(update, { isBusy } = {}) {
  if (
    !isSelfUpdateSupported() ||
    update?.installerRequired ||
    !update?.tizenPackage ||
    readState().bad?.[normalizeAppVersion(update.tag)]
  ) {
    return null;
  }
  const prepared = isUpdateStaged(update.tag) ? null : await releasePlan(update).catch(() => null);
  if (!prepared && !isUpdateStaged(update.tag)) return null;
  return {
    install: async (onProgress) => {
      await stageSelfUpdate(update, {
        isBusy,
        prepared,
        onProgress: (percent) => onProgress?.({ installing: false, percent })
      });
      activateReadyUpdate({ auto: false });
      onProgress?.({ installing: true, percent: null });
      globalThis.location.reload();
    }
  };
}

// A TV can keep its WebView alive for days. Coalesce wake-ups, and never
// start a check over video, while offline, or in a suspended page.
export function scheduleUpdateChecks(check, isBusy, host = globalThis, options = {}) {
  const isEnabled = options.isEnabled || (() => automaticUpdatesEnabled());
  const intervalMs = Number(options.intervalMs) > 0 ? Number(options.intervalMs) : 12 * 3600000;
  let timer;
  let running = false;
  let due = 0;
  let failures = 0;
  const page = host.document;
  function schedule(delay) {
    host.clearTimeout(timer);
    timer = host.setTimeout(run, delay);
  }
  async function run() {
    if (running || !isEnabled() || page.hidden || host.navigator?.onLine === false) return;
    if (isBusy()) {
      schedule(30000);
      return;
    }
    running = true;
    try {
      await check();
      failures = 0;
    } catch (error) {
      failures++;
      console.warn("Update check deferred", error);
    } finally {
      running = false;
      const delay = failures
        ? Math.min(60 * 60 * 1000, 60000 * 2 ** Math.min(6, failures - 1))
        : intervalMs;
      due = Date.now() + delay;
      schedule(delay);
    }
  }
  function wake() {
    if (!running && !page.hidden && isEnabled()) schedule(Math.max(1000, due - Date.now()));
  }
  function resume() {
    due = 0;
    wake();
  }
  host.addEventListener("online", resume);
  host.addEventListener("nuvio-update-preference", resume);
  page.addEventListener("visibilitychange", wake);
  return run();
}
