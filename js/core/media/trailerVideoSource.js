import { Platform } from "../../platform/index.js";
import { loadStreamingLibs } from "../../runtime/loadStreamingLibs.js";
import { dashJsEngine } from "../player/engines/dashJsEngine.js";
import { hlsJsEngine } from "../player/engines/hlsJsEngine.js";

// Android's ExoPlayer detects HLS/DASH from the resolved trailer URL itself.
// Chromium on Tizen/webOS can only play progressive files from a bare <video>,
// so manifest URLs get the same MSE pipelines the player already uses.
const attachedEngines = new WeakMap();

export function resolveTrailerManifestKind(url = "") {
  const raw = String(url || "").trim();
  if (!raw) {
    return "";
  }
  let path = raw.split(/[?#]/)[0].toLowerCase();
  try {
    path = new URL(raw).pathname.toLowerCase();
  } catch (_) {}
  if (path.endsWith(".m3u8")) {
    return "hls";
  }
  if (path.endsWith(".mpd")) {
    return "dash";
  }
  return "";
}

function playQuietly(video) {
  try {
    const attempt = video?.play?.();
    attempt?.catch?.(() => {});
  } catch (_) {}
}

function applyNativeSource(video, source) {
  video.setAttribute("src", source);
  try {
    video.load?.();
  } catch (_) {}
}

export function detachTrailerVideoSource(video) {
  const state = video ? attachedEngines.get(video) : null;
  if (!state) {
    return;
  }
  attachedEngines.delete(video);
  state.destroy();
}

export function attachTrailerVideoSource(video, url = "") {
  const source = String(url || "").trim();
  if (!video || !source) {
    return;
  }
  detachTrailerVideoSource(video);
  const kind = resolveTrailerManifestKind(source);
  if (!kind) {
    applyNativeSource(video, source);
    return;
  }
  let instance = null;
  let destroyed = false;
  const destroy = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    try {
      instance?.destroy?.();
    } catch (_) {}
    instance = null;
  };
  attachedEngines.set(video, { destroy });
  void loadStreamingLibs({ hls: kind === "hls", dash: kind === "dash" }).then(() => {
    if (destroyed || video.isConnected === false) {
      destroy();
      return;
    }
    if (kind === "hls" && hlsJsEngine.isSupported()) {
      const Hls = hlsJsEngine.getConstructor();
      const hls = hlsJsEngine.create({
        enableWorker: !Platform.isWebOS(),
        lowLatencyMode: false
      });
      if (!hls) {
        applyNativeSource(video, source);
        playQuietly(video);
        return;
      }
      instance = hls;
      hls.on(Hls.Events.ERROR, (_event, data = {}) => {
        if (data?.fatal) {
          destroy();
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!destroyed) {
          playQuietly(video);
        }
      });
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (destroyed) {
          return;
        }
        try {
          hls.loadSource(source);
        } catch (_) {
          destroy();
        }
      });
      hls.attachMedia(video);
      return;
    }
    if (kind === "dash" && dashJsEngine.isSupported()) {
      const player = dashJsEngine.createPlayer();
      if (!player) {
        applyNativeSource(video, source);
        playQuietly(video);
        return;
      }
      instance = player;
      player.initialize(video, source, true);
      return;
    }
    // No MSE pipeline available: keep the previous native element behavior.
    applyNativeSource(video, source);
    playQuietly(video);
  });
}
