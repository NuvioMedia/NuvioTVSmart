import test from "node:test";
import assert from "node:assert/strict";
import { findAutoSyncTimeline, normalizeAutoSyncCues } from "./subtitleAutoSyncEngine.js";
import { validateAutoSyncLocalAlignment } from "./subtitleAutoSyncProgressive.js";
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
