import { findAutoSyncTimeline, normalizeAutoSyncCues } from "./subtitleAutoSyncEngine.js";
import { validateAutoSyncLocalAlignment } from "./subtitleAutoSyncProgressive.js";

const DEFAULT_MIN_SPEECH_MS = 180;
const DEFAULT_MERGE_GAP_MS = 500;
const DEFAULT_FRAME_INTERVAL_MS = 120;

export function speechActivityThreshold(frames = []) {
  const rmsValues = frames
    .map((frame) => Number(typeof frame === "number" ? frame : frame?.rms))
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (!rmsValues.length) return 0.02;
  const sorted = rmsValues.slice().sort((left, right) => left - right);
  const quiet = sorted[Math.floor(sorted.length * 0.2)] || 0;
  const loud = sorted[Math.floor(sorted.length * 0.95)] || quiet;
  const floor = Math.max(quiet * 2.2, 0.012);
  if (loud <= floor * 1.15) return floor * 1.15;
  return Math.min(loud * 0.35, Math.max(floor, loud * 0.18));
}

/**
 * Builds a speech activity timeline from audio RMS frames
 * ({ timeMs, rms }) sampled from the playing stream. Intervals merge close
 * activity and drop very short impulses, like Android's speech timeline.
 */
export function buildSpeechActivityTimeline(
  frames = [],
  { threshold = null, minSpeechMs = DEFAULT_MIN_SPEECH_MS, mergeGapMs = DEFAULT_MERGE_GAP_MS } = {}
) {
  const points = (Array.isArray(frames) ? frames : [])
    .map((frame) => ({
      timeMs: Math.max(0, Number(typeof frame === "number" ? 0 : frame?.timeMs)),
      rms: Math.max(0, Number(typeof frame === "number" ? frame : frame?.rms))
    }))
    .filter((frame) => Number.isFinite(frame.timeMs) && Number.isFinite(frame.rms))
    .sort((left, right) => left.timeMs - right.timeMs);
  if (points.length < 4) return { intervals: [], threshold: 0, durationMs: 0 };
  const effectiveThreshold =
    threshold != null ? Number(threshold) : speechActivityThreshold(points);
  const intervals = [];
  let activeStart = null;
  let activeLast = null;
  let quietStart = null;
  points.forEach((point, index) => {
    const active = point.rms >= effectiveThreshold;
    const nextTime = points[index + 1]?.timeMs ?? point.timeMs + DEFAULT_FRAME_INTERVAL_MS;
    if (active) {
      if (activeStart == null) activeStart = point.timeMs;
      activeLast = nextTime;
      quietStart = null;
    } else if (activeStart != null) {
      if (quietStart == null) quietStart = point.timeMs;
      if (point.timeMs - quietStart >= mergeGapMs) {
        if (activeLast - activeStart >= minSpeechMs) {
          intervals.push({
            startTimeMs: Math.round(activeStart),
            endTimeMs: Math.max(Math.round(activeStart) + 1, Math.round(activeLast))
          });
        }
        activeStart = null;
        activeLast = null;
        quietStart = null;
      }
    }
  });
  if (activeStart != null && activeLast - activeStart >= minSpeechMs) {
    intervals.push({ startTimeMs: Math.round(activeStart), endTimeMs: Math.round(activeLast) });
  }
  const merged = [];
  intervals.forEach((interval) => {
    const previous = merged[merged.length - 1];
    if (previous && interval.startTimeMs - previous.endTimeMs <= mergeGapMs) {
      previous.endTimeMs = Math.max(previous.endTimeMs, interval.endTimeMs);
    } else {
      merged.push({ ...interval });
    }
  });
  const durationMs = points[points.length - 1].timeMs;
  return {
    intervals: merged,
    threshold: effectiveThreshold,
    durationMs,
    frameCount: points.length
  };
}

export function speechTimelineToReferenceCues(speechTimeline = {}) {
  return (Array.isArray(speechTimeline.intervals) ? speechTimeline.intervals : [])
    .map((interval) => ({
      startTimeMs: Math.max(0, Math.round(Number(interval.startTimeMs))),
      endTimeMs: Math.max(
        Math.max(0, Math.round(Number(interval.startTimeMs))) + 1,
        Math.round(Number(interval.endTimeMs))
      ),
      text: ""
    }))
    .filter((cue) => Number.isFinite(cue.startTimeMs) && Number.isFinite(cue.endTimeMs))
    .sort((left, right) => left.startTimeMs - right.startTimeMs);
}

export function isUsableSpeechTimeline(speechTimeline = {}) {
  const intervals = Array.isArray(speechTimeline.intervals) ? speechTimeline.intervals : [];
  if (intervals.length < 4) return false;
  const span = intervals[intervals.length - 1].endTimeMs - intervals[0].startTimeMs;
  return span >= 45000;
}

export function alignSubtitleToAudioSpeech(targetCues = [], speechTimeline = {}, options = {}) {
  if (!isUsableSpeechTimeline(speechTimeline)) return null;
  const referenceCues = speechTimelineToReferenceCues(speechTimeline);
  const target = normalizeAutoSyncCues(targetCues);
  if (target.length < 4) return null;
  const result = findAutoSyncTimeline(referenceCues, target);
  if (!result) return null;
  const aligned =
    validateAutoSyncLocalAlignment(
      referenceCues,
      target,
      {
        ...result,
        cues: result.cues.map((cue, index) => ({
          ...cue,
          originalStartTimeMs: cue.originalStartTimeMs ?? target[index]?.startTimeMs,
          originalEndTimeMs: cue.originalEndTimeMs ?? target[index]?.endTimeMs
        }))
      },
      options
    ) || result;
  const confidence = Number(aligned.confidence ?? aligned.activityScore ?? 0);
  const coverage = Number(aligned.targetCoverage ?? 0);
  return {
    ...aligned,
    source: "audio",
    alignmentSource: aligned.alignmentSource || "audio-speech",
    via: "audio",
    confident: Boolean(aligned.confident),
    confidence,
    coverage,
    maxShiftMs: Number(aligned.maxShiftMs || 0)
  };
}

/**
 * Optional live audio RMS sampler for runtimes that expose Web Audio on the
 * playing video element. It is only created when the user enables the audio
 * fallback setting; on native TV planes (AVPlay) it reports unavailable and the
 * audio action stays hidden, like Android does when its fallback cannot run.
 */
function getAudioContextConstructor() {
  if (typeof AudioContext !== "undefined") return AudioContext;
  return globalThis?.webkitAudioContext || null;
}

// A media element accepts a single source node for its whole life and then plays only through it,
// so the graph stays connected and is reused by every playback on that element.
const videoAudioGraphs = new WeakMap();

function getVideoAudioGraph(video, AudioContextCtor) {
  let graph = videoAudioGraphs.get(video);
  if (!graph) {
    const context = new AudioContextCtor();
    const analyser = context.createAnalyser();
    const source = context.createMediaElementSource(video);
    source.connect(analyser);
    analyser.connect(context.destination);
    graph = { context, source, analyser };
    videoAudioGraphs.set(video, graph);
  }
  return graph;
}

export function createVideoAudioSpeechSampler(
  getVideo,
  { fftSize = 1024, sampleIntervalMs = DEFAULT_FRAME_INTERVAL_MS } = {}
) {
  if (globalThis.__NUVIO_PLATFORM__ === "vega") {
    let source = null;
    let levels = [];
    return {
      isAvailable: () => Boolean(getVideo?.()?.canMeasureAudio?.()),
      start() {
        const video = getVideo?.();
        if (!video?.canMeasureAudio?.()) return false;
        source = video;
        video.setAudioLevelListener((batch) => {
          for (const frame of batch) {
            const last = levels[levels.length - 1];
            if (last && (frame.timeMs < last.timeMs || frame.timeMs - last.timeMs > 2000))
              levels = [];
            const previous = levels[levels.length - 1];
            if (previous && frame.timeMs - previous.timeMs < sampleIntervalMs)
              previous.rms = Math.max(previous.rms, frame.rms);
            else levels.push({ ...frame });
          }
          if (levels.length > 36000) levels = levels.slice(-30000);
        });
        return true;
      },
      stop() {
        source?.setAudioLevelListener(null);
        source = null;
      },
      reset() {
        levels = [];
      },
      frames() {
        return levels.slice();
      },
      timeline() {
        return buildSpeechActivityTimeline(levels);
      },
      hasUsableTimeline() {
        return isUsableSpeechTimeline(this.timeline());
      }
    };
  }
  let analyser = null;
  let timer = null;
  let frames = [];
  let boundVideo = null;
  let unavailable = false;
  let byteBuffer = null;
  let floatBuffer = null;

  const cleanup = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    analyser = null;
  };

  const sample = () => {
    const video = boundVideo || getVideo?.();
    if (!video || !analyser) return;
    if (video.paused || video.ended || !Number.isFinite(Number(video.currentTime))) return;
    let rms = 0;
    try {
      if (typeof analyser.getFloatTimeDomainData === "function" && floatBuffer) {
        analyser.getFloatTimeDomainData(floatBuffer);
        let sum = 0;
        for (let index = 0; index < floatBuffer.length; index += 1) {
          sum += floatBuffer[index] * floatBuffer[index];
        }
        rms = Math.sqrt(sum / floatBuffer.length);
      } else if (byteBuffer) {
        analyser.getByteTimeDomainData(byteBuffer);
        let sum = 0;
        for (let index = 0; index < byteBuffer.length; index += 1) {
          const value = (byteBuffer[index] - 128) / 128;
          sum += value * value;
        }
        rms = Math.sqrt(sum / byteBuffer.length);
      }
    } catch (_) {
      return;
    }
    const timeMs = Math.max(0, Math.round(Number(video.currentTime) * 1000));
    const last = frames[frames.length - 1];
    if (last && Math.abs(timeMs - last.timeMs) < Math.max(20, sampleIntervalMs / 2)) {
      last.rms = Math.max(last.rms, rms);
    } else {
      frames.push({ timeMs, rms });
      if (frames.length > 36000) frames = frames.slice(-30000);
    }
  };

  return {
    isAvailable() {
      return !unavailable && Boolean(getAudioContextConstructor());
    },
    start() {
      if (timer || unavailable) return false;
      const video = getVideo?.();
      const AudioContextCtor = getAudioContextConstructor();
      if (!video || !AudioContextCtor) {
        unavailable = true;
        return false;
      }
      try {
        const graph = getVideoAudioGraph(video, AudioContextCtor);
        analyser = graph.analyser;
        analyser.fftSize = fftSize;
        byteBuffer = new Uint8Array(analyser.fftSize);
        floatBuffer =
          typeof analyser.getFloatTimeDomainData === "function"
            ? new Float32Array(analyser.fftSize)
            : null;
        boundVideo = video;
        if (graph.context.state === "suspended") void graph.context.resume?.().catch?.(() => {});
        timer = setInterval(sample, sampleIntervalMs);
        return true;
      } catch (_) {
        unavailable = true;
        cleanup();
        return false;
      }
    },
    stop() {
      cleanup();
    },
    reset() {
      frames = [];
    },
    frames() {
      return frames.slice();
    },
    timeline() {
      return buildSpeechActivityTimeline(frames);
    },
    hasUsableTimeline() {
      return isUsableSpeechTimeline(this.timeline());
    }
  };
}
