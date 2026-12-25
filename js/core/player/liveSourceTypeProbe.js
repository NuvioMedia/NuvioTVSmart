import { traceLive } from "../diagnostics/livePlaybackTrace.js";

export const HLS_MIME_TYPE = "application/vnd.apple.mpegurl";
const PROBE_TIMEOUT_MS = 6000;

// Test build for issue #2340: a live address without any format hint is opened
// as a plain stream. Read its first bytes to learn whether it is a playlist.
export async function probeLiveSourceType(url, headers = {}, fetchImpl = globalThis.fetch) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const startedAt = Date.now();
  let timer = 0;
  try {
    const read = async () => {
      const response = await fetchImpl(url, {
        headers,
        cache: "no-store",
        credentials: "omit",
        signal: controller?.signal
      });
      const contentType = String(response.headers?.get?.("content-type") || "").toLowerCase();
      let bytes = new Uint8Array(0);
      const reader = response.body?.getReader?.();
      while (reader && bytes.length < 16) {
        const { done, value } = await reader.read();
        if (done) break;
        const joined = new Uint8Array(bytes.length + value.length);
        joined.set(bytes);
        joined.set(value, bytes.length);
        bytes = joined;
      }
      const text = String.fromCharCode(...bytes.slice(0, 16))
        .replace(/^\u00ef\u00bb\u00bf/, "")
        .trimStart();
      const isHls = response.ok && (/mpegurl|\/m3u8/.test(contentType) || /^#EXTM3U/i.test(text));
      const kind = isHls ? "HLS" : bytes[0] === 0x47 ? "MPEG-TS" : "other";
      traceLive(
        `source check: ${kind} http=${response.status} type=${contentType || "-"} first=${Array.from(bytes.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("")} redirected=${response.redirected === true} ms=${Date.now() - startedAt}`
      );
      return isHls ? HLS_MIME_TYPE : null;
    };
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), PROBE_TIMEOUT_MS);
    });
    return await Promise.race([read(), timeout]);
  } catch (error) {
    traceLive(`source check: failed ${error?.message || error} ms=${Date.now() - startedAt}`);
    return null;
  } finally {
    clearTimeout(timer);
    controller?.abort();
  }
}
