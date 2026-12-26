/**
 * Loads JASSUB (libass) when a script first needs it.
 *
 * The packaged app runs from file://, which fetch rejects. The page therefore
 * reads the WASM and the fonts by XHR. The scripts keep their real addresses:
 * the WASM loader does not start from a Blob URL.
 */

const RUNTIME_DIR = "assets/libs/jassub/";
// libass takes the first font that fits, so these two stand before any TV font.
const FONT_FILES = ["LiberationSans-Regular.woff2", "LiberationSans-Bold.woff2"];

// Uses atomics, bulk memory, sign extension and saturating conversions.
const WASM_FEATURES = [
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1, 10, 32, 1, 30, 0,
  65, 0, 254, 16, 2, 0, 26, 65, 0, 65, 0, 65, 0, 252, 11, 0, 65, 0, 192, 26, 67, 0, 0, 0, 0, 252, 0,
  26, 11
];

let supported = null;
let runtimePromise = null;

function hasRequiredFeatures() {
  try {
    return (
      typeof Worker === "function" &&
      typeof ResizeObserver === "function" &&
      typeof OffscreenCanvas === "function" &&
      typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function" &&
      typeof BigInt64Array === "function" &&
      // Newer than module workers, which cannot be detected without starting one.
      typeof FinalizationRegistry === "function" &&
      WebAssembly.validate(new Uint8Array(WASM_FEATURES)) &&
      Boolean(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }))
    );
  } catch (_) {
    return false;
  }
}

export function isJassubSupported() {
  if (supported === null) supported = hasRequiredFeatures();
  return supported;
}

/** After a failure every script uses ass.js until the app is started again. */
export function disableJassub() {
  supported = false;
}

const runtimeUrl = (name) => new URL(RUNTIME_DIR + name, document.baseURI).href;

function readFile(name) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const fail = () => reject(new Error(`${name} failed to load (${xhr.status})`));
    xhr.open("GET", runtimeUrl(name));
    xhr.responseType = "arraybuffer";
    xhr.onload = () => {
      // status 0 is a successful file:// load
      if ((xhr.status === 0 || xhr.status === 200) && xhr.response?.byteLength) {
        resolve(xhr.response);
      } else fail();
    };
    xhr.onerror = fail;
    xhr.send();
  });
}

function loadConstructor() {
  if (typeof globalThis.JASSUB === "function") return Promise.resolve(globalThis.JASSUB);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = runtimeUrl("jassub.js");
    script.onload = () =>
      typeof globalThis.JASSUB === "function"
        ? resolve(globalThis.JASSUB)
        : reject(new Error("jassub.js loaded without its constructor"));
    script.onerror = () => {
      script.remove();
      reject(new Error("jassub.js failed to load"));
    };
    document.head.appendChild(script);
  });
}

async function loadRuntime() {
  const [JASSUB, wasm, ...fonts] = await Promise.all([
    loadConstructor(),
    readFile("jassub-worker.wasm"),
    ...FONT_FILES.map(readFile)
  ]);
  const wasmUrl = URL.createObjectURL(new Blob([wasm], { type: "application/wasm" }));
  const wasmWorkerUrl = runtimeUrl("jassub-worker.js");
  return {
    JASSUB,
    fonts: fonts.map((font) => new Uint8Array(font)),
    urls: {
      workerUrl: runtimeUrl("worker.js"),
      wasmUrl,
      wasmWorkerUrl,
      // Only the normal build is packaged. JASSUB would pick the modern one by itself.
      modernWasmUrl: wasmUrl,
      modernWasmWorkerUrl: wasmWorkerUrl
    }
  };
}

export function loadJassubRuntime() {
  runtimePromise ||= loadRuntime();
  return runtimePromise;
}
