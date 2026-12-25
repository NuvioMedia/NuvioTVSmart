// Test build only: keeps memory samples of a P2P session across an app restart.
const KEY = "nuvioP2pMemoryTrace";
const MAX_LINES = 500;
const SAMPLE_MS = 7000;
let lastSampleAt = 0;
let active = false;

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
  lastSampleAt = 0;
  add("P2P AVVIATO");
}

export function stopP2pTrace() {
  if (!active) return;
  active = false;
  add("P2P CHIUSO");
}

export function sampleP2pTrace(payload = {}) {
  if (!active || Date.now() - lastSampleAt < SAMPLE_MS) return;
  lastSampleAt = Date.now();
  const service = payload?.memoryTrace || {};
  const page = globalThis.performance?.memory || {};
  const video = document.querySelector("video");
  add(
    `film ${Math.round(Number(video?.currentTime || 0) / 60)}min tv ${mb(service.available)}/${mb(service.total)} swap ${mb(service.swapFree)} ` +
      `serv ${mb(service.rss)} (js ${mb(service.heap)} buf ${mb(service.external)}) pid ${service.pid || "?"} su ${service.uptime ?? "?"}s ` +
      `app ${mb(page.usedJSHeapSize)}/${mb(page.jsHeapSizeLimit)} dom ${document.getElementsByTagName("*").length} ` +
      `top ${(service.top || []).map((item) => `${item.name} ${mb(item.rss)}`).join(", ") || "?"}`
  );
}

// Every tenth old sample and the last twelve lines fit in one or two photos.
export function condenseP2pTrace(lines) {
  const recent = lines.length - 12;
  return lines
    .filter((line, index) => index >= recent || index % 10 === 0 || !line.includes(" film "))
    .reverse();
}

export function installP2pTrace(version) {
  const lines = read();
  const last = lines[lines.length - 1] || "";
  const interrupted =
    Boolean(last) && !last.endsWith("P2P CHIUSO") && !last.includes("APP AVVIATA");
  add(`${interrupted ? "RIAVVIO INATTESO, " : ""}APP AVVIATA`);
  console.warn(
    `[TEST P2P 3 - ${version}] MB, dal piu recente\n${condenseP2pTrace(read()).slice(0, 45).join("\n")}`
  );
  globalThis.addEventListener?.("pagehide", () => active && add("PAGINA CHIUSA"));
  document.addEventListener(
    "visibilitychange",
    () => active && add(document.hidden ? "IN SECONDO PIANO" : "IN PRIMO PIANO")
  );
  globalThis.addEventListener?.(
    "error",
    (event) => active && add(`ERRORE ${String(event?.message || "").slice(0, 120)}`)
  );
}
