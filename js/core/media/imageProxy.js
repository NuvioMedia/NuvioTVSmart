import { Environment } from "../../platform/environment.js";
import {
  isWebOsCompanionServiceAvailable,
  requestWebOsCompanionService
} from "../../platform/webos/webosCompanionService.js";

const WEBOS_IMAGE_PROXY_PORT = 2710;
const WEBOS_IMAGE_PROXY_PATH = "/image-proxy";
const WEBOS_IMAGE_PROXY_STATUS_TIMEOUT_MS = 5000;

let webOsImageProxyBaseUrl = "";
let webOsImageProxyReady = false;
let webOsImageProxyReadyPromise = null;
const webOsImageProxyReadyListeners = new Set();

function isImgurHost(hostname = "") {
  const host = String(hostname || "")
    .trim()
    .toLowerCase();
  return host === "i.imgur.com" || host.endsWith(".imgur.com");
}

// Every poster, logo and stream card image is checked here. On webOS 3.x
// (Chromium 38) `new URL` is core-js's JavaScript parser (about 10 ms a call),
// so skip parsing when the URL cannot match.
function isProxyableImgurImageUrl(value = "") {
  const raw = String(value || "").trim();
  if (raw.toLowerCase().indexOf("imgur.com") < 0) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") && isImgurHost(parsed.hostname)
    );
  } catch (_) {
    return false;
  }
}

export function isWebOsImageProxyUrl(value = "") {
  const raw = String(value || "").trim();
  if (raw.indexOf(WEBOS_IMAGE_PROXY_PATH) < 0) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.pathname === WEBOS_IMAGE_PROXY_PATH
    );
  } catch (_) {
    return false;
  }
}

function normalizeLocalBaseUrl(value = "") {
  try {
    const parsed = new URL(String(value || "").trim());
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")
    ) {
      return "";
    }
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch (_) {
    return "";
  }
}

function getDefaultWebOsImageProxyBaseUrl() {
  return `http://127.0.0.1:${WEBOS_IMAGE_PROXY_PORT}`;
}

function notifyWebOsImageProxyReady() {
  webOsImageProxyReadyListeners.forEach((listener) => {
    try {
      listener(webOsImageProxyBaseUrl || getDefaultWebOsImageProxyBaseUrl());
    } catch (_) {
      // Listener failures must not break image rendering.
    }
  });
}

function withTimeout(promise, timeoutMs) {
  let timeoutId = 0;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error("webOS image proxy status timed out")),
      timeoutMs
    );
  });
  return Promise.race([promise, timeoutPromise]).then(
    (value) => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      return value;
    },
    (error) => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      throw error;
    }
  );
}

export function isWebOsImageProxyReady() {
  return !Environment.isWebOS() || webOsImageProxyReady;
}

export function onWebOsImageProxyReady(listener) {
  if (typeof listener !== "function") {
    return () => {};
  }
  webOsImageProxyReadyListeners.add(listener);
  return () => {
    webOsImageProxyReadyListeners.delete(listener);
  };
}

export function ensureWebOsImageProxyReady({ force = false } = {}) {
  if (!Environment.isWebOS() || !isWebOsCompanionServiceAvailable()) {
    return Promise.resolve(false);
  }
  if (webOsImageProxyReady && !force) {
    return Promise.resolve(true);
  }
  if (webOsImageProxyReadyPromise && !force) {
    return webOsImageProxyReadyPromise;
  }

  webOsImageProxyReadyPromise = withTimeout(
    requestWebOsCompanionService({ method: "status", parameters: {} }),
    WEBOS_IMAGE_PROXY_STATUS_TIMEOUT_MS
  )
    .then((result) => {
      const baseUrl = normalizeLocalBaseUrl(result?.payload?.url);
      if (!baseUrl) {
        return false;
      }
      webOsImageProxyBaseUrl = baseUrl;
      webOsImageProxyReady = true;
      notifyWebOsImageProxyReady();
      return true;
    })
    .catch(() => false)
    .then((ready) => {
      webOsImageProxyReadyPromise = null;
      return ready;
    });

  return webOsImageProxyReadyPromise;
}

export function proxifyImageUrl(value = "", options = {}) {
  const normalized = String(value || "").trim();
  if (!normalized || !Environment.isWebOS() || !isProxyableImgurImageUrl(normalized)) {
    return normalized;
  }
  if (!webOsImageProxyReady) {
    void ensureWebOsImageProxyReady();
    if (options.requireReady !== false) {
      return "";
    }
  }
  const encoded = encodeURIComponent(normalized);
  const baseUrl = webOsImageProxyBaseUrl || getDefaultWebOsImageProxyBaseUrl();
  return `${baseUrl}${WEBOS_IMAGE_PROXY_PATH}?url=${encoded}`;
}

export function normalizeImageUrl(value = "", options = {}) {
  return proxifyImageUrl(value, options);
}

let imgurImageFallbackInstalled = false;

// Imgur rejects image requests sent by the webOS browser (HTTP 429), so any
// direct Imgur <img> that fails is retried once through the local proxy.
export function installWebOsImgurImageFallback() {
  if (imgurImageFallbackInstalled || !Environment.isWebOS()) {
    return;
  }
  imgurImageFallbackInstalled = true;
  document.addEventListener(
    "error",
    (event) => {
      const image = event.target;
      if (!image || image.tagName !== "IMG") {
        return;
      }
      const source = String(image.getAttribute("src") || "").trim();
      if (!isProxyableImgurImageUrl(source) || image.dataset.imgurProxyRetried === source) {
        return;
      }
      image.dataset.imgurProxyRetried = source;
      event.stopImmediatePropagation();
      ensureWebOsImageProxyReady().then((ready) => {
        if (image.getAttribute("src") !== source) {
          return;
        }
        // Without the proxy, reload the original so the next failure reaches the element's own handlers.
        image.src = (ready && proxifyImageUrl(source)) || source;
      });
    },
    true
  );
}
