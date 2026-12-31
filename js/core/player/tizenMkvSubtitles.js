import { localMediaTracksRepository } from "../../data/repository/localMediaTracksRepository.js";
import { TizenCapabilities } from "../../platform/tizen/tizenCapabilities.js";
import { TizenEngineFsService } from "../../platform/tizen/tizenEngineFsService.js";
import { withRequestTimeout } from "../network/requestTimeout.js";

// Only route the class of files affected in #2722. This is a conservative
// eligibility check, not an AVPlay track limit.
function subtitleNumbers(tracks) {
  // EngineFS strips the Matroska prefix and calls subtitles "text".
  const subtitles = tracks.filter((track) => track.type === "subtitle" || track.type === "text");
  if (
    subtitles.length < 32 ||
    subtitles.length > 128 ||
    !subtitles.every(
      (track) => /^(?:S_)?TEXT\/UTF8$/.test(track.codec) && Number.isSafeInteger(track.id)
    ) ||
    tracks.some((track) => /DTS|TRUEHD/i.test(track.codec))
  )
    return null;
  return subtitles.map((track) => track.id);
}

// Tizen 4 has XMLHttpRequest timeouts, but may have no AbortController.
// Closing the request also cancels a pending open on the local service.
function request(endpoint, body, xhr = new XMLHttpRequest()) {
  return new Promise((resolve, reject) => {
    xhr.open(body ? "POST" : "GET", endpoint);
    // The service gives up on an open after 10 seconds: let it answer first (#2878).
    xhr.timeout = body ? 11500 : 2000;
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => resolve(null);
    xhr.onload = () => {
      try {
        resolve(xhr.status === 200 ? JSON.parse(xhr.responseText) : null);
      } catch (error) {
        reject(error);
      }
    };
    if (body) xhr.setRequestHeader("Content-Type", "application/json");
    xhr.send(body ? JSON.stringify(body) : null);
  });
}

export async function openTizenMkvSession(controller, requestedUrl, url, playToken) {
  const isCurrent = () => controller.isPlaybackRequestActive(playToken, url);
  try {
    const caps = TizenCapabilities.get();
    if (caps.tizenMajorVersion !== 4 || !caps.engineFsServicePackaged || !/^https:\/\//i.test(url))
      return null;

    // Join the screen's existing MKV probe. Do not start a new one or wait
    // for the local audio metadata service on ordinary files.
    const probe = localMediaTracksRepository.prefetchedTizenTracks(requestedUrl);
    if (!probe) return null;
    const tracks = await withRequestTimeout(() => probe, 500);
    const trackNumbers = subtitleNumbers(tracks);
    if (!trackNumbers || !isCurrent()) return null;

    const base = new URL(TizenEngineFsService.getLocalBaseUrls()[0]);
    if (base.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(base.hostname))
      return null;
    base.port = "2715";
    const [service, menu] = await withRequestTimeout(
      () =>
        Promise.all([
          TizenEngineFsService.ensureStarted({ purpose: "subtitle" }),
          localMediaTracksRepository.getTracks(requestedUrl)
        ]),
      // A cold service launch took about four seconds on a 2018 Samsung.
      6500
    );
    if (
      service?.status !== "success" ||
      !isCurrent() ||
      subtitleNumbers(menu)?.join() !== trackNumbers.join()
    )
      return null;

    const xhr = new XMLHttpRequest();
    controller.tizenMkvOpenRequest = xhr;
    let opened;
    try {
      opened = await request(`${base.origin}/mkv/open`, { url, trackNumbers }, xhr);
    } finally {
      if (controller.tizenMkvOpenRequest === xhr) controller.tizenMkvOpenRequest = null;
    }
    if (!/^\/mkv\/[a-f0-9]{36}$/.test(opened?.path || "")) return null;
    const endpoint = base.origin + opened.path;
    // Keep a paused session alive. The service reclaims it if the app exits.
    const timer = setInterval(() => void request(`${endpoint}/alive`).catch(() => {}), 60000);
    let stopped = false;
    return {
      url: `${endpoint}/stream.mkv`,
      close() {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        void request(`${endpoint}/stop`, {}).catch(() => {});
      }
    };
  } catch (_) {
    // Includes older packaged services without the MKV route.
    return null;
  }
}
