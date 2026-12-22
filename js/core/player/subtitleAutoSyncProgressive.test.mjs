import test from "node:test";
import assert from "node:assert/strict";
import { findAutoSyncTimeline, normalizeAutoSyncCues } from "./subtitleAutoSyncEngine.js";
import {
  AUTO_SYNC_WEAK_CUT_REJECTION,
  validateAutoSyncLocalAlignment
} from "./subtitleAutoSyncProgressive.js";
import {
  alignSubtitleToAudioSpeech,
  buildSpeechActivityTimeline,
  isUsableSpeechTimeline
} from "./subtitleAudioSync.js";

function makeCues(count, seed = 1) {
  let state = seed;
  const random = () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  let timeMs = 1200;
  const cues = [];
  for (let index = 0; index < count; index += 1) {
    timeMs += 800 + Math.floor(random() * 11000);
    cues.push({
      startTimeMs: timeMs,
      endTimeMs: timeMs + 2200 + Math.floor(random() * 2500),
      text: `line ${index}`
    });
  }
  return cues;
}

test("local cut alignment corrects piecewise shifts and exposes detail segments", () => {
  const reference = makeCues(500, 5);
  const target = reference.map((cue, index) => ({
    startTimeMs: cue.startTimeMs + (index < 250 ? 4000 : 10000),
    endTimeMs: cue.endTimeMs + (index < 250 ? 4000 : 10000),
    text: cue.text
  }));
  const base = findAutoSyncTimeline(reference, target);
  const aligned = validateAutoSyncLocalAlignment(reference, target, base);
  assert.equal(aligned.confident, true);
  assert.equal(aligned.alignmentSource, "local-cut");
  assert.ok(aligned.segments.length > 1);
  assert.ok(aligned.segments.every((segment) => Number.isFinite(segment.fromMediaMs)));
  assert.ok(Math.abs(aligned.cues[0].startTimeMs - reference[0].startTimeMs) <= 5);
  assert.ok(Math.abs(aligned.cues[499].startTimeMs - reference[499].startTimeMs) <= 5);
});

test("starts that only partly agree veto a fit across cuts but never move cues", () => {
  const target = makeCues(800, 31).map((cue) => ({ ...cue, endTimeMs: cue.startTimeMs + 1400 }));
  // Differently segmented dialogue shares only two in five exact starts.
  const diffuseReference = (offset) => {
    let state = 87;
    const jitter = () => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return 600 + Math.floor((state / 0x7fffffff) * 1300);
    };
    return target
      .map((cue, index) => {
        const shift = index % 5 < 2 ? 0 : jitter() * (index % 2 === 0 ? 1 : -1);
        const startTimeMs = cue.startTimeMs + offset(index) + shift;
        return { startTimeMs, endTimeMs: startTimeMs + 1400 };
      })
      .sort((left, right) => left.startTimeMs - right.startTimeMs);
  };
  const fit = {
    confident: true,
    activityScore: 0.7,
    scale: 1,
    interceptMs: 0,
    cues: target
  };
  const check = (offset) => validateAutoSyncLocalAlignment(diffuseReference(offset), target, fit);

  for (const offset of [(i) => (i < 370 ? -20000 : 0), (i) => (i < 370 ? 0 : 20000)]) {
    const rejected = check(offset);
    assert.equal(rejected.confident, false);
    assert.equal(rejected.rejectReason, AUTO_SYNC_WEAK_CUT_REJECTION);
    assert.equal(rejected.cues, fit.cues);
  }
  assert.equal(
    check(() => 0),
    fit,
    "a uniform fit"
  );
  assert.equal(
    check((i) => (i >= 250 && i <= 350 ? 20000 : 0)),
    fit,
    "one displaced scene"
  );
  assert.equal(validateAutoSyncLocalAlignment(target, target, fit), fit);
});

test("audio speech alignment finds a constant delay from normalised cues", () => {
  let state = 7;
  const random = () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  let timeMs = 3000;
  const frames = [];
  for (let index = 0; index < 250; index += 1) {
    const duration = 1500 + Math.floor(random() * 3500);
    for (let offset = 0; offset < duration; offset += 100) {
      frames.push({ timeMs: timeMs + offset, rms: 0.2 });
    }
    const gap = 1000 + Math.floor(random() * 7000);
    for (let offset = 0; offset < gap; offset += 100) {
      frames.push({ timeMs: timeMs + duration + offset, rms: 0.01 });
    }
    timeMs += duration + gap;
  }
  const speech = buildSpeechActivityTimeline(frames);
  assert.equal(isUsableSpeechTimeline(speech), true);
  const cues = normalizeAutoSyncCues(
    speech.intervals.map((interval) => ({
      startTimeMs: interval.startTimeMs + 4200,
      endTimeMs: interval.endTimeMs + 4200,
      text: ""
    }))
  );
  const aligned = alignSubtitleToAudioSpeech(cues, speech);
  assert.equal(aligned?.confident, true);
  assert.equal(aligned.interceptMs, -4200);
  assert.equal(aligned.source, "audio");
});
