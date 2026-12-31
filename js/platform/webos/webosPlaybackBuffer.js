import { Platform } from "../index.js";
import { requestWebOsCompanionService, supportsWebOsCompanionService } from "./webosCompanionService.js";
import { normalizeHttpHeaderEntries } from "../../core/player/httpHeaderValidation.js";
import { DeviceLocalPlayerPreferences } from "../../data/local/deviceLocalPlayerPreferences.js";

function parseHttpUrl(value = "") {
  try {
    const parsed = new URL(String(value || "").trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function isLoopbackHost(hostname = "") {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    !host ||
    host === "localhost" ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function isPlaylistUrl(parsed) {
  return /\.(m3u8|mpd|m3u)$/i.test(String(parsed?.pathname || ""));
}

function headersObject(headers = {}) {
  const result = {};
  normalizeHttpHeaderEntries(headers).forEach(([name, value]) => {
    result[name] = value;
  });
  return result;
}

// A cold start of the service takes more than 5 seconds on a 2020 LG. The answer ends the wait.
const CREATE_TIMEOUT_MS = 15000;

export const WebOsPlaybackBuffer = {
  // #2291 test build: why the last video did or did not use the buffer.
  lastAttempt: "",

  isSupported() {
    return (
      Platform.isWebOS() &&
      supportsWebOsCompanionService(Platform.getWebOsMajorVersion()) &&
      Boolean(globalThis.webOS?.service?.request || globalThis.PalmServiceBridge)
    );
  },

  isAuto() {
    return !DeviceLocalPlayerPreferences.getWebOsPlaybackBufferMb();
  },

  getRequestedMb() {
    // Auto asks for the largest size, and the service lowers it to what the free RAM allows.
    return DeviceLocalPlayerPreferences.getWebOsPlaybackBufferMb() || 256;
  },

  getConnections() {
    return DeviceLocalPlayerPreferences.isWebOsParallelConnectionsEnabled()
      ? DeviceLocalPlayerPreferences.getWebOsParallelConnectionCount()
      : 1;
  },

  canBufferSource(sourceUrl = "") {
    const parsed = parseHttpUrl(sourceUrl);
    return Boolean(parsed && !isLoopbackHost(parsed.hostname) && !isPlaylistUrl(parsed));
  },

  async resolve(sourceUrl, headers = {}, options = {}) {
    const startedAt = Date.now();
    this.lastAttempt = "starting";
    this.lastTrace = { sentAt: startedAt, warm: this.warmTrace ? { ...this.warmTrace } : null, service: null };
    const result = await this.createSession(sourceUrl, headers, options);
    this.lastAttempt = [result.status, result.bufferMb ? `${result.bufferMb} MB` : "", result.detail || "", `${Date.now() - startedAt} ms`]
      .filter(Boolean)
      .join("   ");
    return result;
  },

  async createSession(sourceUrl, headers, options) {
    const requestedMb = Number(options.bufferMb ?? this.getRequestedMb());
    if (!requestedMb || !this.isSupported() || !this.canBufferSource(sourceUrl)) {
      return { status: "not-required", url: String(sourceUrl || "").trim(), sessionId: "", bufferMb: 0 };
    }
    const fallbackParsed = parseHttpUrl(options.fallbackUrl);
    // The service parses with Node's url.parse, which leaves non-ASCII text raw.
    const url = parseHttpUrl(sourceUrl).href;
    const fallbackUrl = fallbackParsed ? fallbackParsed.href : url;
    const requestId = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
    let response;
    try {
      response = await requestWebOsCompanionService({
        method: "playbackBufferCreate",
        parameters: {
          requestId,
          url,
          headers: headersObject(headers),
          bufferMb: requestedMb,
          auto: this.isAuto(),
          connections: this.getConnections(),
          fallbackUrl,
          sourceType: String(options.sourceType || ""),
          userAgent: String(globalThis.navigator?.userAgent || "")
        },
        timeoutMs: CREATE_TIMEOUT_MS,
        retryOnFailure: false
      });
    } catch (error) {
      // The service may still be creating it: nobody would read that buffer or free its RAM.
      this.sendStop({ requestId });
      return {
        status: "unavailable",
        url: String(sourceUrl || "").trim(),
        sessionId: "",
        bufferMb: 0,
        detail: String(error?.errorText || error?.message || error || "")
      };
    }
    const payload = response?.payload || {};
    if (this.lastTrace) this.lastTrace.service = payload.trace || null;
    if (payload.returnValue === false || payload.enabled !== true || !payload.url || !payload.id) {
      return {
        status: payload.enabled === false ? "disabled" : "unavailable",
        url: String(sourceUrl || "").trim(),
        sessionId: "",
        bufferMb: 0,
        requestedMb,
        detail: String(payload.errorText || payload.reason || "")
      };
    }
    return {
      status: "success",
      url: String(payload.url),
      sessionId: String(payload.id),
      bufferMb: Number(payload.bufferMb) || 0,
      requestedMb: Number(payload.requestedMb) || requestedMb
    };
  },

  // #2291 test build: works without a buffer session too.
  async diagnostics() {
    if (!this.isSupported()) return null;
    try {
      const response = await requestWebOsCompanionService({
        method: "playbackBufferStatus",
        parameters: { id: "" },
        timeoutMs: 1000,
        retryOnFailure: false
      });
      const { flow, audio } = response?.payload || {};
      return flow && audio ? { flow, audio } : null;
    } catch (_) {
      return null;
    }
  },

  async status(sessionId) {
    const id = String(sessionId || "").trim();
    if (!id || !this.isSupported()) return null;
    try {
      const response = await requestWebOsCompanionService({
        method: "playbackBufferStatus",
        parameters: { id },
        timeoutMs: 1000,
        retryOnFailure: false
      });
      const payload = response?.payload || {};
      if (payload.active !== true) return null;
      return {
        usedBytes: Number(payload.bufferedBytes),
        targetBytes: Number(payload.capacityBytes),
        aheadBytes: Number(payload.aheadBytes),
        totalBytes: Number(payload.totalBytes),
        complete: payload.complete === true
      };
    } catch (_) {
      return null;
    }
  },

  stop(sessionId) {
    const id = String(sessionId || "").trim();
    if (!id || !this.isSupported()) return;
    this.sendStop({ id });
  },

  sendStop(parameters) {
    requestWebOsCompanionService({
      method: "playbackBufferStop",
      parameters,
      timeoutMs: 3000,
      retryOnFailure: false
    }).catch(() => null);
  }
};
