// Test build only: keeps memory samples of a P2P session across an app restart.
const KEY = "nuvioP2pMemoryTrace";
const MAX_LINES = 500;
const FAST_SAMPLE_MS = 2000;
const SLOW_SAMPLE_MS = 8000;
const FAST_WINDOW_MS = 90000;
let lastSampleAt = 0;
let active = false;
let route = "";
let routeSince = 0;

const mb = (bytes) => (Number(bytes) > 0 ? Math.round(Number(bytes) / 1048576) : "?");
const clock = () => new Date().toTimeString().slice(0, 8);

function read() {
  try {
    const lines = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(lines) ? lines : [];
  } catch (_) {
    return [];
  }
}

function add(text) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...read(), `${clock()} ${text}`].slice(-MAX_LINES)));
  } catch (_) {
    // A full store only loses the trace.
  }
}

export function startP2pTrace() {
  active = true;
  routeSince = Date.now();
  add("P2P AVVIATO");
}

export function stopP2pTrace() {
  if (!active) return;
  active = false;
  add("P2P CHIUSO");
}

// One short line per step, so the last line names what ran just before a restart.
export function noteP2pTrace(text) {
  if (route) add(text);
}

function sample(service = {}, plugins = {}) {
  const video = document.querySelector("video");
  const page = globalThis.performance?.memory || {};
  add(
    `tv ${mb(service.available)} swap ${mb(service.swapFree)} serv ${mb(service.rss)} buf ${mb(service.external)} ` +
      `app ${mb(page.usedJSHeapSize)} plugin ${plugins.running ?? "?"} ` +
      `video ${Math.round(Number(video?.currentTime || 0))}s r${video?.readyState ?? "-"} ${video?.videoWidth || 0}x${video?.videoHeight || 0} ` +
      `top ${(service.top || []).map((item) => `${item.name} ${mb(item.rss)}`).join(", ") || "?"}`
  );
}

// Every tenth old sample and the last 32 lines fit in one or two photos.
export function condenseP2pTrace(lines) {
  const recent = lines.length - 32;
  return lines
    .filter((line, index) => index >= recent || index % 10 === 0 || !line.includes(" tv "))
    .reverse();
}

export function installP2pTrace(version, { getRoute, requestMemory, getPlugins }) {
  const lines = read();
  const last = lines[lines.length - 1] || "";
  const interrupted = Boolean(last) && !/CHIUS[OE]$/.test(last) && !last.includes("APP AVVIATA");
  let pluginsWereRunning = false;
  try {
    pluginsWereRunning = Boolean(
      JSON.parse(localStorage.getItem("nuvio.pluginRuntime.resources") || "{}")?.running
    );
  } catch (_) {
    // Only a diagnostic hint.
  }
  add(
    `${interrupted ? "RIAVVIO INATTESO, " : ""}APP AVVIATA${pluginsWereRunning ? " (plugin attivi)" : ""}`
  );
  console.warn(
    `[TEST P2P 5 - ${version}] MB, dal piu recente\n${condenseP2pTrace(read()).slice(0, 45).join("\n")}`
  );
  globalThis.addEventListener?.("pagehide", () => route && add("PAGINA CHIUSA"));
  document.addEventListener(
    "visibilitychange",
    () => route && add(document.hidden ? "IN SECONDO PIANO" : "IN PRIMO PIANO")
  );
  globalThis.addEventListener?.(
    "error",
    (event) => route && add(`ERRORE ${String(event?.message || "").slice(0, 120)}`)
  );
  ["loadedmetadata", "playing", "waiting", "seeking", "seeked", "error"].forEach((type) =>
    document.addEventListener(
      type,
      (event) => event.target?.tagName === "VIDEO" && noteP2pTrace(`VIDEO ${type}`),
      true
    )
  );
  setInterval(() => {
    const current = getRoute();
    const next = current === "stream" || current === "player" ? current : "";
    if (next !== route) {
      add(next === "player" ? "PLAYER APERTO" : next ? "FONTI APERTE" : "FONTI E PLAYER CHIUSE");
      route = next;
      routeSince = Date.now();
      lastSampleAt = 0;
    }
    const every = Date.now() - routeSince < FAST_WINDOW_MS ? FAST_SAMPLE_MS : SLOW_SAMPLE_MS;
    if (!route || Date.now() - lastSampleAt < every) return;
    lastSampleAt = Date.now();
    requestMemory().then(
      (service) => sample(service, getPlugins()),
      () => sample({}, getPlugins())
    );
  }, 500);
}
