import { test } from "node:test";
import assert from "node:assert/strict";

import {
  audioDelayLanguageMatches,
  normalizeStreamAudioDelay
} from "../streams/streamAudioDelay.js";
import { createDelayedAudioStreamController } from "./hlsAudioDelay.js";

test("the stream hint is rounded and clamped, and unusable values are ignored", () => {
  assert.deepEqual(normalizeStreamAudioDelay({ audioDelayMs: 1250.6 }), {
    delayMs: 1251,
    language: null
  });
  assert.equal(normalizeStreamAudioDelay({ audioDelayMs: -250000 }).delayMs, -60000);
  assert.equal(
    normalizeStreamAudioDelay({ audioDelayMs: 1, audioDelayLanguage: " it " }).language,
    "it"
  );
  assert.equal(normalizeStreamAudioDelay({ audioDelayMs: 0 }), null);
  assert.equal(normalizeStreamAudioDelay({ audioDelayMs: "1000" }), null);
  assert.equal(normalizeStreamAudioDelay({ audioDelayMs: Infinity }), null);
  assert.equal(normalizeStreamAudioDelay(null), null);
});

test("languages match like on Android", () => {
  assert.equal(audioDelayLanguageMatches("it-IT", "it"), true);
  assert.equal(audioDelayLanguageMatches("en", "it"), false);
  assert.equal(audioDelayLanguageMatches("es-419", "es"), false);
  assert.equal(audioDelayLanguageMatches("pt-BR", "pt-br"), true);
  assert.equal(audioDelayLanguageMatches("", "it"), false);
});

test("only the audio renditions in the stream language are moved", () => {
  class Base {
    constructor() {
      this.levels = [{ attrs: { LANGUAGE: "it" } }, { attrs: { LANGUAGE: "en" } }];
      this.trackId = 0;
    }
    onInitPtsFound(_event, data) {
      this.initPTS = data.timestampOffsets;
    }
    onAudioTrackLoaded() {}
  }
  const Controller = createDelayedAudioStreamController(
    { DefaultConfig: { audioStreamController: Base } },
    { delayMs: 3000, appliesTo: (language) => language === "it" }
  );
  const controller = new Controller();
  const details = () => {
    const fragment = { start: 4, setStart: (value) => (fragment.start = value) };
    return { live: false, fragments: [fragment] };
  };

  const timestampOffsets = [{ baseTime: 126000, timescale: 90000, trackId: 1 }];
  controller.onInitPtsFound("", { id: "main", timestampOffsets });
  assert.equal(controller.initPTS[0].baseTime, 126000 - 3 * 90000);
  assert.equal(timestampOffsets[0].baseTime, 126000, "the video reference stays untouched");

  const italian = details();
  controller.onAudioTrackLoaded("", { id: 0, details: italian });
  controller.onAudioTrackLoaded("", { id: 0, details: italian });
  assert.equal(italian.fragments[0].start, 7, "a playlist is moved once");

  controller.trackId = 1;
  const original = details();
  controller.onAudioTrackLoaded("", { id: 1, details: original });
  assert.equal(original.fragments[0].start, 4);
  assert.equal(controller.initPTS[0].baseTime, 126000);
});
