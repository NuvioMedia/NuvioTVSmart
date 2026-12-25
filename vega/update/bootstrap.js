import { hasVegaPackage, isRemoteAppVersionNewer } from "../../js/core/update/appUpdateService.js";
import { packageFor, slot, verifiedArchive } from "./store.js";

const { shell, version } = window.__NUVIO_VEGA_BUILD__;
const key = "nuvio.vega.update.v1";
const guard = window.NuvioBootGuard;
const bundled = () => guard.writeAppBundleScript(false);
let state = {};
let installed = null;
let job = null;
let progress;
let available = false;
function save(delta) {
  const next = { ...state, ...delta };
  localStorage.setItem(key, JSON.stringify(next));
  state = next;
}
try {
  const previous = JSON.parse(localStorage.getItem(key) || "{}");
  if (previous.shell === shell && previous.version === version) state = previous;
  else {
    const downgrade =
      isRemoteAppVersionNewer(previous.version, version) ||
      isRemoteAppVersionNewer(previous.active?.tag, version);
    save({ shell, version, auto: previous.auto === true && !downgrade });
  }
  available = Boolean(window.indexedDB && window.crypto?.subtle);
} catch {
  /* Start from the VPKG when persistent storage is disabled. */
}

function rollback(entry) {
  const delta = { trial: null, pending: null, rejected: entry.asset.digest };
  if (state.active?.asset.digest === entry.asset.digest) delta.active = null;
  save(delta);
}

async function start() {
  if (!available) return bundled();
  if (state.trial) rollback(state.trial);
  const pending = state.pending;
  const trial = pending && (pending.manual || (pending.auto && state.auto));
  const entry = trial ? pending : state.active;
  if (!entry) return bundled();
  const watchdog = setTimeout(() => {
    try {
      rollback(entry);
    } finally {
      location.reload();
    }
  }, 45000);
  try {
    if (trial) save({ trial: entry });
    const zip = await verifiedArchive(await slot(entry.slot), entry.asset, shell);
    const script = async (name) =>
      URL.createObjectURL(
        new Blob([await zip.file(name).async("uint8array")], { type: "text/javascript" })
      );
    const chunkNames = Object.keys(zip.files).filter(
      (name) => name.startsWith("chunks/") && name.endsWith(".js") && !zip.files[name].dir
    );
    const [main, css, ...chunks] = await Promise.all([
      script("app.bundle.js"),
      zip.file("css/bundle.css").async("string"),
      ...chunkNames.map((name) => script(name))
    ]);
    const style = document.createElement("style");
    style.textContent = css.replaceAll("../assets/", "assets/");
    document.head.appendChild(style);
    document.querySelector('link[href="css/bundle.css"]').disabled = true;
    const chunkUrls = {};
    chunkNames.forEach((name, index) => {
      chunkUrls[name] = chunks[index];
    });
    window.__NUVIO_ROUTE_CHUNK_URLS__ = chunkUrls;
    window.__NUVIO_VEGA_PLAYER_URL__ = chunkUrls["chunks/player.js"];
    window.__NUVIO_RTL_CSS__ = {
      base: style,
      load: async () => {
        const mirrored = await zip.file("css/bundle-rtl.css").async("string");
        return mirrored.replaceAll("../assets/", "assets/");
      }
    };
    window.__NUVIO_VEGA_LOCALE__ = async (locale) => {
      const file = zip.file("res/i18n/" + locale + ".js");
      if (!file) throw Error("Vega locale unavailable");
      return script(file.name);
    };
    const ready = guard.ready;
    guard.ready = function (...args) {
      const result = ready.apply(this, args);
      clearTimeout(watchdog);
      guard.ready = ready;
      if (trial) {
        save({ active: entry, trial: null, pending: null, rejected: null });
        installed = entry;
      }
      return result;
    };
    guard.loadScript(main);
  } catch (error) {
    clearTimeout(watchdog);
    try {
      rollback(entry);
    } catch {
      return bundled();
    }
    location.reload();
  }
}

async function download(update, { automatic, isBusy }) {
  if (isBusy?.() || !available) return;
  // Resolve the asset from the public stable channel, never a caller-provided URL.
  const metadata = await fetch(
    "https://api.github.com/repos/NuvioMedia/NuvioTVSmart/releases/latest",
    { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(20000) }
  );
  if (!metadata.ok) throw Error("GitHub HTTP " + metadata.status);
  const release = await metadata.json();
  const asset = hasVegaPackage(release) ? packageFor(release, shell) : null;
  if (
    !asset ||
    asset.digest !== update.vegaPackage?.digest ||
    !isRemoteAppVersionNewer(asset.tag, state.active?.tag || version)
  )
    throw Error("Use Nuvio TV Installer");
  if (asset.tag !== update.tag || asset.digest === state.rejected)
    throw Error("Use Nuvio TV Installer");
  if (state.pending?.asset.digest === asset.digest) {
    if (automatic && state.auto) save({ pending: { ...state.pending, auto: true } });
    return;
  }
  if (isBusy?.()) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch(asset.url, {
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit"
    });
    if (!response.ok) throw Error("GitHub HTTP " + response.status);
    progress?.(15);
    if (Number(response.headers.get("content-length")) > asset.size)
      throw Error("Unexpected update size");
    const bytes = await response.arrayBuffer();
    progress?.(65);
    await verifiedArchive(bytes, asset, shell);
    if (isBusy?.() || (automatic && !state.auto)) return;
    const target = state.active?.slot === 0 ? 1 : 0;
    progress?.(85);
    // Never leave metadata pointing at a slot that is about to be reused.
    if (state.pending) save({ pending: null });
    await slot(target, bytes);
    save({
      pending: {
        slot: target,
        asset,
        tag: update.tag,
        title: update.title,
        notes: update.notes?.slice(0, 16000),
        auto: automatic && state.auto
      }
    });
    progress?.(100);
  } finally {
    clearTimeout(timer);
  }
}

window.__NUVIO_VEGA_UPDATE__ = {
  available,
  packageFor(release) {
    const asset = packageFor(release, shell);
    return asset && asset.digest !== state.rejected ? asset : null;
  },
  enabled: () => state.auto === true,
  enable(value) {
    save({ auto: Boolean(value) });
    window.dispatchEvent(new Event("nuvio-update-preference"));
  },
  notice() {
    const entry = installed;
    installed = null;
    return entry;
  },
  ready: (tag) => state.pending?.tag === tag,
  stage(update, options = {}) {
    if (options.onProgress) progress = options.onProgress;
    if (!job)
      job = download(update, options).finally(() => {
        job = null;
        progress = null;
      });
    return job;
  },
  activate(tag) {
    if (state.pending?.tag !== tag) return;
    save({ pending: { ...state.pending, manual: true, auto: false } });
    location.reload();
  }
};
start().catch(() => bundled());
