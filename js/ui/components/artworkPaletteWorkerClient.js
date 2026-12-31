// Computes the artwork colours in a Web Worker, like Android's Dispatchers.Default, and on the
// page where a worker cannot start.
import { renderPalette } from "./artworkPalette.js";

const WORKER_ASSET_PATH = "assets/runtime/artwork-palette-worker.js";
const IDLE_TERMINATE_MS = 30_000;
const RESULT_TIMEOUT_MS = 5_000;

const jobs = new Map();
let worker = null;
let broken = typeof Worker !== "function";
let nextId = 1;
let timer = 0;

function stopWorker() {
  clearTimeout(timer);
  worker?.terminate();
  worker = null;
}

// A worker that failed once is not tried again: every title would wait for the same failure.
function giveUp() {
  broken = true;
  stopWorker();
  const waiting = [...jobs.values()];
  jobs.clear();
  waiting.forEach(({ picture, spec, resolve, reject }) => {
    try {
      resolve(renderPalette(picture, spec));
    } catch (error) {
      reject(error);
    }
  });
}

// One timer: with work left it guards the next answer, otherwise it frees the idle worker.
function restartTimer() {
  clearTimeout(timer);
  timer = jobs.size
    ? setTimeout(giveUp, RESULT_TIMEOUT_MS)
    : setTimeout(stopWorker, IDLE_TERMINATE_MS);
}

function startWorker() {
  // Vega starts it from a Blob URL (scripts/stage-vega.mjs).
  worker = new Worker(
    globalThis.__NUVIO_ARTWORK_PALETTE_WORKER_URL__ ||
      new URL(WORKER_ASSET_PATH, document.baseURI).toString()
  );
  worker.onmessage = ({ data }) => {
    const job = jobs.get(data.id);
    jobs.delete(data.id);
    restartTimer();
    job?.resolve(data.palette);
  };
  worker.onerror = giveUp;
}

/** `renderPalette` off the main thread. */
export function renderPaletteAsync(picture, spec) {
  return new Promise((resolve, reject) => {
    if (broken) {
      resolve(renderPalette(picture, spec));
      return;
    }
    const id = nextId;
    nextId += 1;
    jobs.set(id, { picture, spec, resolve, reject });
    try {
      if (!worker) startWorker();
      worker.postMessage({ id, picture, spec });
      if (jobs.size === 1) restartTimer();
    } catch (_) {
      giveUp();
    }
  });
}
