// Classic-script route chunking kept compatible with packaged file:// TVs.
// Modern bundles expose their overlapping modules on globalThis.__NUVIO_SHARED_MODULES__
// so a route chunk can reference the already-evaluated eager instances instead of
// bundling a second copy of stateful stores, services or event listeners.

const ROUTE_CHUNK_GLOBAL_NAME = "NuvioRouteChunks";
const ROUTE_CHUNK_LOAD_TIMEOUT_MS = 15000;

const registeredChunkExports = Object.create(null);
const pendingChunkLoads = new Map();

function getGlobalRoot() {
  return typeof globalThis !== "undefined" ? globalThis : window;
}

export function ensureRouteChunkRegistry() {
  const root = getGlobalRoot();
  const existing = root[ROUTE_CHUNK_GLOBAL_NAME];
  if (existing && typeof existing.register === "function") {
    return existing;
  }
  const registry = {
    register(routeName, moduleExports) {
      const route = String(routeName || "").trim();
      if (!route || !moduleExports || typeof moduleExports !== "object") {
        throw new Error(`Invalid route chunk registration for "${route}"`);
      }
      registeredChunkExports[route] = moduleExports;
    },
    getRegistered(routeName) {
      return registeredChunkExports[String(routeName || "").trim()] || null;
    }
  };
  root[ROUTE_CHUNK_GLOBAL_NAME] = registry;
  return registry;
}

function getRegisteredScreen(routeName, exportName) {
  const moduleExports = ensureRouteChunkRegistry().getRegistered(routeName);
  if (!moduleExports) {
    return null;
  }
  const screen = moduleExports[exportName] || moduleExports.default || null;
  return screen && typeof screen.mount === "function" ? screen : null;
}

function loadChunkScript(route, source) {
  if (pendingChunkLoads.has(source)) {
    return pendingChunkLoads.get(source);
  }

  const loadPromise = new Promise((resolve, reject) => {
    const doc = typeof document !== "undefined" ? document : null;
    const parent = doc && (doc.head || doc.body || doc.documentElement);
    if (!doc || !parent || typeof doc.createElement !== "function") {
      reject(new Error(`Cannot load route chunk "${route}" without a document`));
      return;
    }

    let settled = false;
    let timer = null;
    const script = doc.createElement("script");
    script.async = true;
    script.defer = false;
    const routeChunkUrls = globalThis.__NUVIO_ROUTE_CHUNK_URLS__;
    script.src =
      (routeChunkUrls &&
        Object.prototype.hasOwnProperty.call(routeChunkUrls, source) &&
        routeChunkUrls[source]) ||
      (source === "chunks/player.js" && globalThis.__NUVIO_VEGA_PLAYER_URL__) ||
      source;
    if (typeof script.setAttribute === "function") {
      script.setAttribute("data-nuvio-route-chunk", route);
    }

    const cleanup = () => {
      script.onload = null;
      script.onerror = null;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const fail = (message, cause) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      try {
        script.parentNode?.removeChild?.(script);
      } catch (_) {}
      const error = new Error(message);
      if (cause) {
        error.cause = cause;
      }
      reject(error);
    };
    const succeed = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(script);
    };

    script.onload = succeed;
    script.onerror = () => fail(`Failed to load route chunk "${route}" from ${source}`);
    if (ROUTE_CHUNK_LOAD_TIMEOUT_MS > 0) {
      timer = setTimeout(
        () => fail(`Route chunk "${route}" timed out loading from ${source}`),
        ROUTE_CHUNK_LOAD_TIMEOUT_MS
      );
    }
    try {
      parent.appendChild(script);
    } catch (error) {
      fail(`Failed to start route chunk "${route}" from ${source}`, error);
    }
  });

  pendingChunkLoads.set(source, loadPromise);
  // A synchronous failure can reject before the entry is stored above; clear
  // it on rejection so the next load retries instead of reusing the rejection.
  loadPromise.catch(() => {
    if (pendingChunkLoads.get(source) === loadPromise) {
      pendingChunkLoads.delete(source);
    }
  });
  return loadPromise;
}

async function loadRouteChunk(routeName, chunkSrc, exportName) {
  const route = String(routeName || "").trim();
  const source = String(chunkSrc || "").trim();
  if (!route || !source) {
    throw new Error(`Invalid route chunk request for "${route}"`);
  }
  const scriptPromise = loadChunkScript(route, source);
  const script = await scriptPromise;
  const screen = getRegisteredScreen(route, exportName);
  if (!screen) {
    // A classic script may serve more than one route (for example a route and
    // its subclass). If this route is still missing, drop the cached load and
    // script so a later navigation can retry instead of reusing a bad load.
    if (pendingChunkLoads.get(source) === scriptPromise) {
      pendingChunkLoads.delete(source);
    }
    try {
      script.parentNode?.removeChild?.(script);
    } catch (_) {}
    throw new Error(`Route chunk "${route}" loaded without registering "${exportName}"`);
  }
  return screen;
}

export function createChunkedRoute(routeName, chunkSrc, exportName = "default") {
  return {
    __nuvioChunkedRoute: true,
    routeName,
    chunkSrc,
    exportName,
    load() {
      return loadRouteChunk(routeName, chunkSrc, exportName);
    }
  };
}

export function resetRouteChunkLoaderForTests() {
  for (const key of Object.keys(registeredChunkExports)) {
    delete registeredChunkExports[key];
  }
  pendingChunkLoads.clear();
}

ensureRouteChunkRegistry();
