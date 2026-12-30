// Adapted from https://github.com/sharktie/nuvio-uwp-vlc (web/js/core/bridge.js, GPL-3.0)
// for NuvioTVSmart Xbox Series X|S port.

let nextRequestId = 1;
const pendingRequests = new Map();
const listeners = new Map();
let attachedWebView = null;
let helloInfo = null;

function getWebView(scope = globalThis) {
  return scope?.chrome?.webview || null;
}

function handleMessageEvent(event) {
  const data = typeof event?.data === "string" ? safeParseJson(event.data) : event?.data;
  if (!data || typeof data !== "object") {
    return;
  }

  const type = String(data.type || "");
  if (type === "response" && data.requestId) {
    const entry = pendingRequests.get(data.requestId);
    if (!entry) {
      return;
    }
    pendingRequests.delete(data.requestId);
    clearTimeout(entry.timer);
    if (data.error) {
      entry.reject(new Error(String(data.error)));
    } else {
      entry.resolve(data.result);
    }
    return;
  }

  if (type === "app.hello") {
    helloInfo = data;
  }

  const typeListeners = listeners.get(type);
  if (typeListeners) {
    typeListeners.forEach((handler) => {
      try {
        handler(data);
      } catch (error) {
        console.warn("[xboxBridge] listener error", type, error);
      }
    });
  }
}

function safeParseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

export const XboxBridge = {
  isAvailable(scope = globalThis) {
    const webview = getWebView(scope);
    return Boolean(webview && typeof webview.postMessage === "function");
  },

  attach(scope = globalThis) {
    const webview = getWebView(scope);
    if (!webview || attachedWebView === webview) {
      return Boolean(webview);
    }
    if (attachedWebView && typeof attachedWebView.removeEventListener === "function") {
      attachedWebView.removeEventListener("message", handleMessageEvent);
    }
    attachedWebView = webview;
    if (typeof webview.addEventListener === "function") {
      webview.addEventListener("message", handleMessageEvent);
    }
    return true;
  },

  resetForTests() {
    if (attachedWebView && typeof attachedWebView.removeEventListener === "function") {
      attachedWebView.removeEventListener("message", handleMessageEvent);
    }
    attachedWebView = null;
    helloInfo = null;
    pendingRequests.forEach((entry) => clearTimeout(entry.timer));
    pendingRequests.clear();
    listeners.clear();
  },

  getHelloInfo() {
    return helloInfo;
  },

  on(type, handler) {
    if (!type || typeof handler !== "function") {
      return () => {};
    }
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  },

  send(type, payload = {}, scope = globalThis) {
    const webview = getWebView(scope);
    if (!webview || typeof webview.postMessage !== "function") {
      return false;
    }
    this.attach(scope);
    webview.postMessage({ ...payload, type });
    return true;
  },

  request(type, payload = {}, { timeoutMs = 60000, signal = null, scope = globalThis } = {}) {
    const webview = getWebView(scope);
    if (!webview || typeof webview.postMessage !== "function") {
      return Promise.reject(new Error("Xbox native bridge unavailable"));
    }
    this.attach(scope);
    const requestId = `xbox-${(nextRequestId += 1)}`;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        pendingRequests.delete(requestId);
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException("Request aborted", "AbortError"));
      };
      if (signal?.aborted) {
        reject(new DOMException("Request aborted", "AbortError"));
        return;
      }
      if (signal && typeof signal.addEventListener === "function") {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Xbox bridge request timed out (${type})`));
      }, timeoutMs);
      pendingRequests.set(requestId, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
        timer
      });
      webview.postMessage({ ...payload, type, requestId });
    });
  },

  log(message) {
    this.send("app.log", { message: String(message || "") });
  }
};
