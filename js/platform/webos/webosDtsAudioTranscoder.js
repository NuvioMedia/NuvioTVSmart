import { Platform } from "../index.js";
import {
  getAudioCodecFamily,
  getAudioTrackCodecCompatibilityText
} from "../../core/player/audioTrackCodecMetadata.js";
import { requestWebOsCompanionService } from "./webosCompanionService.js";
import { MAX_KEYFRAME_GAP_SECONDS } from "./webosExactSeek.js";

async function companion(method, parameters) {
  const result = await requestWebOsCompanionService({ method, parameters });
  const payload = result?.payload || {};
  if (payload.returnValue === false)
    throw new Error(String(payload.errorText || "Audio conversion unavailable"));
  return payload;
}
// Reads the file, and the part it opens at, while the player opens and finds out which
// track to convert. An older service does not know the method: the conversion then
// reads the file by itself.
export function openWebOsAudioConversionSource(url, startSeconds = 0) {
  if (!/^https?:/i.test(String(url || ""))) return;
  void companion("audioTranscodeOpen", { url, startSeconds }).catch(() => {});
}
export function discardWebOsAudioConversionSource() {
  void companion("audioTranscodeOpen", {}).catch(() => {});
}
async function localServiceBase() {
  const health = await companion("ping", {});
  const base = String(health.url || "").replace(/\/$/, "");
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))
    throw new Error("Local audio service unavailable");
  return base;
}
// The service holds one session: a DTS conversion replaces this one, so a
// return to the unconverted file opens it again.
async function openCompatibleSource(controller, originalUrl) {
  const base = await localServiceBase();
  const created = await companion("audioTranscodeCreate", { url: originalUrl, compatible: true });
  // Every audio track is FLAC or Opus: the service names a FLAC one to convert.
  if (created.unsupportedAudio) {
    controller.webOsUnsupportedAudioUrl = originalUrl;
    throw new Error("Unsupported audio");
  }
  if (!created.id && created.trackNumber)
    return { trackNumber: created.trackNumber, trackIndex: created.trackIndex };
  if (!created.id || !created.path) throw new Error("Audio conversion unavailable");
  controller.webOsCompatibleAudio = {
    originalUrl,
    id: created.id,
    url: `${base}${created.path}/media.mkv`
  };
  return controller.webOsCompatibleAudio.url;
}
function playableOriginalUrl(controller, originalUrl) {
  if (controller.webOsCompatibleAudio?.originalUrl !== originalUrl)
    return Promise.resolve(originalUrl);
  return openCompatibleSource(controller, originalUrl).then((result) => {
    // No playable track remains; never hand the server's convert descriptor to the video.
    if (typeof result === "string") return result;
    throw new Error("Unsupported audio");
  });
}
// webOS MKV playback needs the app's staged order (src -> mediaId -> load);
// reloading the local service stream directly skips it and is refused on webOS 6.
async function loadWebOsMkvSource(controller, url, startSeconds = 0) {
  controller.resetNativeMediaState();
  if (
    typeof controller.applyWebOsStagedNativeSource === "function" &&
    typeof controller.prepareWebOsStagedNativePlayback === "function"
  ) {
    controller.applyWebOsStagedNativeSource(url, "native-file", startSeconds);
    if (startSeconds > 0) return;
    await controller.prepareWebOsStagedNativePlayback(null, null);
    return;
  }
  controller.applyNativeSource(url, "video/x-matroska", "native-file");
}
function active(controller, state) {
  return controller.webOsDtsAudioState === state && !state.cancelled;
}
function setBuffering(controller, state, buffering) {
  if (!active(controller, state) || state.buffering === buffering) return;
  state.buffering = buffering;
  controller.emitVideoEvent("webosaudioconversionchanged", {});
}
function observePresentation(controller, state) {
  const video = controller.video;
  const waiting = () => {
    if (!active(controller, state) || state.fallingBack) return;
    state.presentationBaseline = video.currentTime;
    setBuffering(controller, state, true);
  };
  const seeking = () => {
    state.awaitSeeked = true;
    waiting();
  };
  const seeked = () => {
    state.awaitSeeked = false;
    state.presentationBaseline = video.currentTime;
    if (video.paused && video.readyState >= 3) setBuffering(controller, state, false);
  };
  const timeupdate = () => {
    // webOS native playback exposes requestVideoFrameCallback without firing it.
    // A ready decoder plus a post-seek clock advance is the existing TV contract.
    if (!state.buffering || state.awaitSeeked || video.seeking || video.readyState < 3) return;
    const advance = Math.abs(video.currentTime - state.presentationBaseline);
    if (advance > 0.01 && advance < 1) setBuffering(controller, state, false);
    state.presentationBaseline = video.currentTime;
  };
  const bindings = [
    ["seeking", seeking],
    ["seeked", seeked],
    ["waiting", waiting],
    ["timeupdate", timeupdate]
  ];
  bindings.forEach(([name, handler]) => video.addEventListener(name, handler));
  state.stopPresentationObserver = () => {
    bindings.forEach(([name, handler]) => video.removeEventListener(name, handler));
  };
}
function close(controller, state) {
  if (!state) return;
  state.cancelled = true;
  clearInterval(state.poll);
  state.worker?.terminate();
  state.abort?.abort();
  state.stopPresentationObserver?.();
  state.cancelReload?.();
  controller.video?.removeEventListener("error", state.onVideoError, true);
  if (state.id) void companion("audioTranscodeStop", { id: state.id }).catch(() => {});
}
// While a source loads or an exact seek decodes towards its target, currentTime
// is a passing value, often the start of the file: use the position being restored.
function playbackPosition(controller, state) {
  const target = controller.getWebOsExactSeekTargetSeconds?.();
  if (target != null) return target;
  const video = controller.video;
  if (state?.restoring || !(video.readyState > 0)) return state?.lastPosition || 0;
  return Math.max(0, Number(video.currentTime) || 0);
}
// The encoder only sees an HTTP status and the last poll can be older than the
// failure, so ask the service what stopped the conversion.
async function readServiceState(state) {
  if (!state.id) return null;
  let timer;
  const result = await Promise.race([
    fetch(`${state.base}${state.path}/control`)
      .then((response) => response.json())
      .catch(() => null),
    new Promise((resolve) => {
      timer = setTimeout(resolve, 1000, null);
    })
  ]);
  clearTimeout(timer);
  return result;
}
async function reload(controller, state, url) {
  if (!active(controller, state)) return;
  const video = controller.video;
  // A fallback stored its position before the converted stream was closed.
  const position = state.fallingBack
    ? state.lastPosition || 0
    : (state.startPosition ?? playbackPosition(controller, state));
  state.startPosition = null;
  state.lastPosition = position;
  state.restoring = true;
  state.reloadPresentation = {
    position,
    duration: Number(controller.getDurationSeconds?.() || video.duration || 0)
  };
  state.presentationBaseline = position;
  setBuffering(controller, state, true);
  // Only a converted file opens at the position.
  const startSeconds = state.id && !state.fallingBack ? startSecondsFor(position) : 0;
  try {
    await openSource(controller, state, url, position, startSeconds);
  } catch (error) {
    if (!startSeconds || state.fallingBack || !active(controller, state)) throw error;
    // The TV refused a source with a start position: open it the usual way, and seek.
    await openSource(controller, state, url, position, 0);
  }
}
// Near the start of the file the usual way, from 0, is as fast.
function startSecondsFor(position) {
  return position > MAX_KEYFRAME_GAP_SECONDS ? position : 0;
}
function openSource(controller, state, url, position, startSeconds) {
  const video = controller.video;
  video.muted = true;
  state.openingAtPosition = startSeconds > 0;
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", loaded);
      video.removeEventListener("error", failed, true);
      state.cancelReload = null;
      state.openingAtPosition = false;
    };
    const failed = () => {
      cleanup();
      if (active(controller, state)) video.muted = state.originalMuted;
      reject(new Error("Audio conversion playback failed"));
    };
    const loaded = () => {
      if (!active(controller, state)) return failed();
      cleanup();
      // The converted file only has Cues every ~10 s and LG's native player settles
      // a plain currentTime on the preceding one (often the start). Use the exact
      // seek, which decodes silently to the position before playback is shown.
      let exact = false;
      let target = position;
      if (state.startsAtPosition && video.duration > 0) {
        // The saved position can be past the end of a shorter version.
        target = Math.min(position, Math.max(0, video.duration - 3));
      }
      try {
        if (target > 0) {
          video.muted = state.originalMuted;
          exact =
            typeof controller.seekWebOsExactly === "function" &&
            Boolean(
              controller.seekWebOsExactly(target, {
                paused: !state.resumePlayback,
                inPlace: startSeconds > 0 && target === position
              })
            );
          if (!exact) {
            video.muted = true;
            video.currentTime = target;
          }
        }
      } catch (_) {}
      state.restoring = false;
      state.needsRestore = false;
      state.preparing = false;
      if (!exact) {
        if (state.resumePlayback) {
          if (controller.startupAudioGateActive) video.play()?.catch(() => {});
          else controller.resume();
        } else video.pause();
        video.muted = state.originalMuted;
      }
      controller.emitVideoEvent("webosaudioconversionchanged", {});
      resolve();
    };
    state.cancelReload = failed;
    video.addEventListener("loadedmetadata", loaded);
    // A refused <source> reports the error on itself, and it does not bubble.
    video.addEventListener("error", failed, true);
    timer = setTimeout(failed, 30000);
    void loadWebOsMkvSource(controller, url, startSeconds)
      .then(() => {
        if (active(controller, state)) video.play()?.catch(() => {});
      })
      .catch(failed);
  });
}
// Native ids count only the tracks the TV lists, so they do not say where the
// converted one is when several tracks before it are left out, or none (#2673).
function convertedPosition(controller, state) {
  const tracks = controller.nativeAudioTrackListToArray();
  return tracks.length === state.listedCount
    ? state.listedIndex
    : tracks.findIndex((track) => String(track.id) === String(state.targetIndex));
}
function select(controller, state) {
  const converted = Boolean(state.id && !state.fallingBack);
  const convertedIndex = converted ? convertedPosition(controller, state) : -1;
  // Persist the same native position used by HTML so Luna reapply cannot undo it.
  const targetIndex = convertedIndex >= 0 ? convertedIndex : state.targetIndex;
  return controller.requestConfirmedWebOsAudioTrackSelection({
    targetTrackIndex: targetIndex,
    selectedTrackIndex: state.selectedIndex,
    selectionKind: state.kind,
    applySelection: () => {
      const tracks = controller.nativeAudioTrackListToArray();
      // Source indices and native IDs are distinct; retain the existing HTML resolution.
      const identifiedIndex = tracks.findIndex(
        (track) => String(track.id) === String(state.targetIndex)
      );
      // A native choice already is a position in this list, whatever the track ids are.
      const selectedIndex =
        converted || state.kind === "native"
          ? targetIndex
          : identifiedIndex >= 0
            ? identifiedIndex
            : state.targetIndex;
      tracks.forEach((track, index) => {
        try {
          if ("enabled" in track) track.enabled = index === selectedIndex;
        } catch (_) {}
        try {
          if ("selected" in track) track.selected = index === selectedIndex;
        } catch (_) {}
      });
      state.preparing = false;
      if (state.resumePlayback && !controller.startupAudioGateActive && controller.video.paused)
        controller.resume();
      controller.emitVideoEvent("webosaudioconversionchanged", {});
    }
  });
}
async function fallback(controller, state, error) {
  if (!active(controller, state) || state.fallingBack) return;
  state.lastPosition = playbackPosition(controller, state);
  state.fallingBack = true;
  state.restoring = true;
  state.needsRestore = true;
  const service = (await readServiceState(state)) || state.lastControl || null;
  if (!active(controller, state)) return;
  const reason = String(error?.errorText || error?.message || error || "unknown");
  const cause = service?.error || service?.mediaError;
  // Reason and counters only: the stream URL can carry credentials.
  console.warn("webOS audio track conversion failed", {
    reason: cause && cause !== reason ? `${reason}: ${cause}` : reason,
    format: state.format || "",
    positionSeconds: Math.round(state.lastPosition || 0),
    elapsedMs: Math.round(performance.now() - state.startedAt),
    service
  });
  state.preparing = false;
  state.stopPresentationObserver?.();
  setBuffering(controller, state, false);
  state.cancelReload?.();
  controller.webOsDtsAudioFailures.add(state.key);
  controller.emitVideoEvent("webosaudioconversionchanged", {});
  clearInterval(state.poll);
  state.worker?.terminate();
  state.worker = null;
  if (state.id) await companion("audioTranscodeStop", { id: state.id }).catch(() => {});
  state.id = "";
  try {
    await reload(controller, state, await playableOriginalUrl(controller, state.originalUrl));
    if (active(controller, state)) select(controller, state);
  } catch (_) {
    if (active(controller, state))
      controller.emitVideoEvent("webosaudiotrackselectionchanged", {
        status: "failed",
        selectionKind: state.kind,
        targetTrackIndex: state.targetIndex,
        selectedTrackIndex: state.selectedIndex
      });
  }
}
// One worker follows every generation. Starting another one for each seek waited
// for the next poll, for its start and for the engine to optimize the decoder again.
function startWorker(controller, state) {
  const url = URL.createObjectURL(
    new Blob(
      [`importScripts(${JSON.stringify(`${state.base}/audio-transcode/assets/worker.js`)});`],
      { type: "application/javascript" }
    )
  );
  try {
    state.worker = new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const worker = state.worker;
  worker.onerror = (event) => {
    if (active(controller, state) && state.worker === worker)
      void fallback(controller, state, event?.message || "worker");
  };
  worker.onmessage = ({ data }) => {
    if (!active(controller, state) || state.worker !== worker) return;
    if (data.type === "generation") state.workerGeneration = data.g;
    if (data.type === "ready" || data.type === "progress") state.heap = data.heap;
    if (data.type) return;
    if (data.error || data.ret !== 0) {
      void fallback(controller, state, data.error || `encoder ${data.ret}`);
      return;
    }
    // End of the file: a later seek starts a new generation and another worker.
    state.finishedGeneration = state.workerGeneration;
    worker.terminate();
    state.worker = null;
  };
  worker.postMessage({
    base: state.base,
    path: state.path,
    g: 0,
    downmix: state.downmix,
    format: state.format,
    bitrate: state.bitrate,
    follow: true
  });
}
function poll(controller, state) {
  startWorker(controller, state);
  let busy = false,
    generation = 0,
    lastProgress = performance.now(),
    lastTime = controller.video.currentTime;
  state.poll = setInterval(async () => {
    if (busy || !active(controller, state) || state.fallingBack) return;
    busy = true;
    try {
      const video = controller.video;
      // The exact seek mutes while it decodes to the target; that is not the
      // mute state a later conversion reload must restore.
      if (!state.cancelReload && !controller.isWebOsExactSeekInFlight?.())
        state.originalMuted = video.muted;
      state.lastPosition = playbackPosition(controller, state);
      const response = await fetch(
        `${state.base}${state.path}/control?time=${Math.max(0, Number(video.currentTime) || 0)}`,
        { signal: state.abort.signal }
      );
      if (!response.ok) throw new Error("Audio conversion service unavailable");
      const result = await response.json();
      if (!active(controller, state)) return;
      state.lastControl = result;
      if (result.error) throw new Error(result.error);
      if (video.paused || video.currentTime !== lastTime) lastProgress = performance.now();
      lastTime = video.currentTime;
      if (result.g && result.g !== generation) {
        generation = result.g;
        lastProgress = performance.now();
      }
      if (generation && !state.worker && generation !== state.finishedGeneration)
        startWorker(controller, state);
      if (!video.paused && performance.now() - lastProgress > 30000)
        throw new Error("Audio conversion stalled");
    } catch (error) {
      if (active(controller, state)) void fallback(controller, state, error);
    } finally {
      busy = false;
    }
  }, 500);
}
export function createWebOsDtsAudioMethods() {
  return {
    // Nothing is loaded yet: the conversion only needs to know who will play it.
    // False when the original file has to be loaded as usual.
    async startReplacementSource(prepare) {
      if (!Platform.isWebOS()) return false;
      const token = this.playRequestToken;
      this.playbackEngine = "native-file";
      let start = null;
      try {
        start = await prepare();
      } catch (_) {}
      if (!start || this.playRequestToken !== token || !start() || !this.webOsDtsAudioState)
        return false;
      const state = this.webOsDtsAudioState;
      state.startsAtPosition = true;
      // There is no original to go back to: another choice has to load its source.
      state.needsRestore = true;
      // The element is paused because it is empty, not because the viewer paused it.
      state.controlPaused = false;
      return true;
    },
    // Whether a release name mentions audio this TV cannot play and the service can
    // convert. A file without it starts as usual, without waiting for its track list.
    mayNeedWebOsAudioConversion(filename) {
      const name = String(filename || "").replace(/(dts|true-?hd)(?=[a-z0-9])/gi, "$1 ");
      return (
        Platform.isWebOS() &&
        /dts|true-?hd/i.test(name) &&
        this.isLikelyUnsupportedWebOsAudioTrackDescription(name.replace(/flac|opus/gi, ""))
      );
    },
    isWebOsDtsAudioBuffering() {
      const state = this.webOsDtsAudioState;
      return (
        Platform.isWebOS() &&
        Boolean(state && !state.fallingBack && (state.preparing || (state.id && state.buffering)))
      );
    },
    hasWebOsDtsAudioConversionFailed(track, targetIndex) {
      if (!Platform.isWebOS()) return false;
      if (typeof WebAssembly !== "object" || typeof Worker !== "function") return true;
      const url = this.webOsDtsAudioState?.originalUrl || this.currentPlaybackUrl;
      return Boolean(
        this.webOsDtsAudioFailures?.has(`${url}|${track?.sourceTrackId || targetIndex}`)
      );
    },
    stopWebOsDtsAudioTranscode({ resetFailures = false } = {}) {
      const state = this.webOsDtsAudioState;
      this.webOsDtsAudioState = null;
      close(this, state);
      if (resetFailures || !this.webOsDtsAudioFailures) this.webOsDtsAudioFailures = new Set();
      if (resetFailures) {
        // A new source: release the compatible copy of the previous one.
        const compatible = this.webOsCompatibleAudio;
        this.webOsCompatibleAudio = null;
        this.webOsCompatibleAudioAttempted = "";
        this.webOsRejectedAudioCodecs = null;
        this.webOsUnsupportedAudioUrl = "";
        if (compatible) void companion("audioTranscodeStop", { id: compatible.id }).catch(() => {});
      }
    },
    // webOS 6 refuses a whole MKV that declares FLAC or Opus audio, which its
    // own media player decodes (#2085). Replay it once through the local
    // service with those tracks hidden, when another audio track remains.
    async startWebOsCompatibleAudioPlayback() {
      const url = this.currentPlaybackUrl;
      if (
        !Platform.isWebOS() ||
        !this.video ||
        this.playbackEngine !== "native-file" ||
        !/^https?:\/\//i.test(String(url || "")) ||
        this.webOsCompatibleAudioAttempted === url
      )
        return false;
      this.webOsCompatibleAudioAttempted = url;
      try {
        const compatible = await openCompatibleSource(this, url);
        if (this.currentPlaybackUrl !== url) return false;
        if (typeof compatible === "object") {
          this.webOsRejectedAudioCodecs = new Set(["dts", "truehd", "flac", "opus"]);
          const index = Number(compatible.trackIndex) || 0;
          return this.setWebOsAudioTrackWithDtsConversion(
            { sourceTrackId: compatible.trackNumber },
            index,
            index,
            "embedded",
            true,
            true
          );
        }
        if (this.webOsCompatibleAudio?.originalUrl !== url) return false;
        const compatibleUrl = compatible;
        this.webOsRejectedAudioCodecs = new Set(["dts", "truehd", "flac", "opus"]);
        await loadWebOsMkvSource(this, compatibleUrl);
        if (this.currentPlaybackUrl !== url) return false;
        this.video.play()?.catch(() => {});
        return true;
      } catch (error) {
        this.webOsCompatibleAudio = null;
        console.warn("webOS compatible audio replay failed", {
          reason: String(error?.errorText || error?.message || error)
        });
        return false;
      }
    },
    setWebOsAudioTrackWithDtsConversion(
      track,
      targetIndex,
      selectedIndex,
      kind = "embedded",
      attempt = false,
      resumeAfterSwitch = false,
      startPosition = null
    ) {
      if (!Platform.isWebOS() || !this.video || !this.isUsingNativePlayback()) return false;
      const previous = this.webOsDtsAudioState;
      const originalUrl = previous?.originalUrl || this.currentPlaybackUrl;
      // A choice made while the previous one is still reloading its source aborts
      // that load: this one has to finish it, at the same position (#2562).
      const needsRestore = Boolean(previous?.id || previous?.needsRestore);
      const originalMuted =
        previous && (previous.cancelReload || this.isWebOsExactSeekInFlight?.())
          ? previous.originalMuted
          : this.video.muted;
      const lastPosition = startPosition ?? playbackPosition(this, previous);
      this.stopWebOsDtsAudioTranscode();
      const key = `${originalUrl}|${track.sourceTrackId || targetIndex}`;
      // Some TVs deny both capability probes but can play TrueHD natively.
      // On an explicit retry of that failed track, try the original once.
      if (resumeAfterSwitch && this.webOsDtsAudioFailures.delete(key)) {
        if (
          kind === "native" &&
          this.webosAudioCapabilities?.probesUnavailable &&
          !this.webOsRejectedAudioCodecs?.has("truehd") &&
          getAudioCodecFamily(getAudioTrackCodecCompatibilityText(track)) === "truehd"
        ) {
          attempt = false;
        }
      }
      const state = {
        originalUrl,
        targetIndex,
        selectedIndex,
        kind,
        originalMuted,
        lastPosition,
        startedAt: performance.now(),
        startPosition,
        atStartup: Boolean(this.startupAudioGateActive),
        needsRestore,
        restoring: Boolean(previous?.restoring),
        cancelled: false,
        fallingBack: false,
        startsAtPosition: Boolean(previous?.startsAtPosition && previous.needsRestore),
        controlPaused: previous?.needsRestore
          ? Boolean(previous.controlPaused)
          : Boolean(this.video.paused),
        resumePlayback: resumeAfterSwitch || this.isPlaying || this.startupAudioGateActive,
        preparing: Boolean(needsRestore || (attempt && !this.webOsDtsAudioFailures.has(key))),
        abort: new AbortController(),
        key
      };
      this.webOsDtsAudioState = state;
      // At startup the original stream is silent (DTS) and the conversion takes a few
      // seconds to start; hold the first frame instead of playing it and then
      // reloading the converted file from a few seconds in.
      if ((resumeAfterSwitch || this.startupAudioGateActive) && state.preparing) this.video.pause();
      this.emitVideoEvent("webosaudioconversionchanged", {});
      this.emitVideoEvent("webosaudiotrackselectionchanged", {
        status: "pending",
        selectionKind: kind,
        targetTrackIndex: targetIndex,
        selectedTrackIndex: selectedIndex
      });
      void (async () => {
        if (!attempt || this.webOsDtsAudioFailures.has(state.key)) {
          try {
            if (needsRestore)
              await reload(this, state, await playableOriginalUrl(this, originalUrl));
            if (active(this, state)) select(this, state);
          } catch (error) {
            void fallback(this, state, error);
          }
          return;
        }
        try {
          if (typeof WebAssembly !== "object" || typeof Worker !== "function")
            throw new Error("Audio conversion unavailable");
          state.base = await localServiceBase();
          if (!active(this, state)) return;
          const created = await companion("audioTranscodeCreate", {
            url: originalUrl,
            trackNumber: Number(track.sourceTrackId) || 0,
            trackIndex: targetIndex,
            // Set once this TV refused the FLAC/Opus tracks of the current source.
            hideIncompatible: Boolean(this.webOsRejectedAudioCodecs?.size),
            startSeconds: startSecondsFor(lastPosition)
          });
          if (!active(this, state)) {
            if (created.id)
              void companion("audioTranscodeStop", { id: created.id }).catch(() => {});
            return;
          }
          state.id = created.id;
          state.path = created.path;
          state.downmix = created.downmix === true;
          state.format = ["truehd", "flac"].includes(created.format) ? created.format : "dts";
          state.bitrate = Number(created.bitrate) || 640;
          state.sourceTrackIndex = created.trackIndex;
          state.listedIndex = created.listedIndex;
          state.listedCount = created.listedCount;
          if (!state.id || !state.path) throw new Error("Audio conversion unavailable");
          state.onVideoError = (event) => {
            if (active(this, state) && this.video.currentSrc.includes(state.path)) {
              event.stopImmediatePropagation();
              if (state.openingAtPosition) return state.cancelReload();
              if (!state.cancelReload) state.originalMuted = this.video.muted;
              void fallback(this, state, `video error ${this.video.error?.code || ""}`);
            }
          };
          this.video.addEventListener("error", state.onVideoError, true);
          observePresentation(this, state);
          poll(this, state);
          if (state.atStartup || state.startsAtPosition) {
            await this.waitForWebOsConversionBuffer?.(state, Number(created.bytesPerSecond));
            if (!active(this, state)) return;
          }
          await reload(this, state, `${state.base}${state.path}/media.mkv`);
          if (active(this, state)) select(this, state);
        } catch (error) {
          if (active(this, state)) void fallback(this, state, error);
        }
      })();
      return true;
    }
  };
}
