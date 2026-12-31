import { getTvRuntimePerformanceProfile } from "../platform/tvRuntimePerformance.js";

const STREAMING_LIBS = [
  {
    id: "hls",
    sources: [
      "assets/libs/hls.min.js",
      "https://cdn.jsdelivr.net/npm/hls.js@1.7.4/dist/hls.min.js"
    ],
    isLoaded: () => Boolean(globalThis.Hls)
  },
  {
    id: "dash",
    sources: [
      "assets/libs/dash.all.min.js",
      "https://cdn.jsdelivr.net/npm/dashjs@5.3.0/dist/legacy/umd/dash.all.min.js"
    ],
    isLoaded: () => Boolean(globalThis.dashjs)
  }
];

let streamingLibsWarmupScheduled = false;

function supportsDashRuntime() {
  const match = String(globalThis.navigator?.userAgent || "").match(
    /(?:Chrome|Chromium)\/(\d{2,3})/i
  );
  if (!match) {
    return true;
  }
  // dash.js's legacy build still needs syntax and APIs that Chromium 38/47
  // do not provide. Loading it there only produces a parse error.
  return Number(match[1]) >= 56;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = resolve;
    script.onerror = (error) => {
      script.remove();
      reject(error);
    };
    document.head.appendChild(script);
  });
}

async function loadStreamingLibrary(entry) {
  let lastError = null;
  for (const src of entry.sources) {
    try {
      await loadScript(src);
      if (entry.isLoaded()) {
        return;
      }
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Streaming library failed to initialize");
}

function ensureStreamingLibrary(entry) {
  if (entry.isLoaded()) {
    return Promise.resolve();
  }
  if (entry.loadingPromise) {
    return entry.loadingPromise;
  }
  const loadingPromise = loadStreamingLibrary(entry).finally(() => {
    if (entry.loadingPromise === loadingPromise) {
      entry.loadingPromise = null;
    }
  });
  entry.loadingPromise = loadingPromise;
  return loadingPromise;
}

export async function loadStreamingLibs({ hls = true, dash = true } = {}) {
  const requiredLibraryIds = new Set([
    ...(hls ? ["hls"] : []),
    ...(dash && supportsDashRuntime() ? ["dash"] : [])
  ]);
  for (const entry of STREAMING_LIBS) {
    if (!requiredLibraryIds.has(entry.id) || entry.isLoaded()) {
      continue;
    }
    try {
      await ensureStreamingLibrary(entry);
    } catch (error) {
      console.warn("Streaming library failed to load", entry.sources, error);
    }
  }
}

// The sources screen is the first sign that something will be played, and it
// waits for the add-ons anyway. Warming the libraries at startup parsed ~1-2 MB
// of script while Home was still filling its rows and taking key presses.
// Constrained TVs keep loading each library when playback asks for it. So does
// Tizen for dash.js: AVPlay opens DASH there, and the parse froze the sources
// screen for about half a second.
export function warmStreamingLibsForPlayback(profile = getTvRuntimePerformanceProfile()) {
  if (!profile.isPerformanceConstrained) {
    warmStreamingLibs({ delayMs: 600, dash: profile.platform !== "tizen" });
  }
}

export function warmStreamingLibs(options = {}) {
  if (streamingLibsWarmupScheduled || STREAMING_LIBS.every((entry) => entry.isLoaded())) {
    return;
  }
  streamingLibsWarmupScheduled = true;
  const requestedDelay = options?.delayMs ?? 1200;
  const parsedDelay = Number(requestedDelay);
  const delayMs = Number.isFinite(parsedDelay) ? Math.max(0, parsedDelay) : 1200;
  const startWarmup = () => {
    streamingLibsWarmupScheduled = false;
    void loadStreamingLibs({ dash: options?.dash !== false });
  };
  setTimeout(() => {
    if (STREAMING_LIBS.every((entry) => entry.isLoaded())) {
      streamingLibsWarmupScheduled = false;
      return;
    }
    if (typeof globalThis.requestIdleCallback === "function") {
      globalThis.requestIdleCallback(startWarmup, { timeout: 2000 });
      return;
    }
    startWarmup();
  }, delayMs);
}
