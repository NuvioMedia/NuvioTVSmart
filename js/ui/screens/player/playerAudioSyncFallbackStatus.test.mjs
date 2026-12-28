import assert from "node:assert/strict";
import test from "node:test";
import { AudioSyncSettingsStore } from "../../../data/local/audioSyncSettingsStore.js";
import { PlayerController } from "../../../core/player/playerController.js";
import {
  AUTO_SYNC_STATUS,
  createPlayerScreenMethods74
} from "./playerScreenMethods-74-automatic-subtitle-sync.js";

const POLL_MS = 2000;
const subtitle = { url: "https://subs.example/a.srt" };

async function startFallback(t, { matchAfterMs = Infinity } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AudioSyncSettingsStore, "get", () => ({
    fallbackEnabled: true,
    samplingMode: "LOW"
  }));
  const screen = {
    ...createPlayerScreenMethods74(),
    paused: false,
    heardMs: 5000,
    attempts: 0,
    getAutomaticSubtitleSyncSettings: () => ({ enabled: true, audioFallbackEnabled: true }),
    ensureAudioSpeechSampler: () => ({
      isAvailable: () => true,
      timeline: () => ({ durationMs: screen.heardMs })
    }),
    async tryAudioSubtitleSync() {
      screen.attempts += 1;
      if (screen.heardMs < matchAfterMs) return false;
      screen.setAutoSyncStatus(subtitle.url, AUTO_SYNC_STATUS.SYNCED, { via: "audio" });
      return true;
    }
  };
  assert.equal(await screen.scheduleAudioSubtitleSyncFallback(subtitle, {}, []), true);
  const advance = async (ms, { hearing = false } = {}) => {
    for (let elapsed = 0; elapsed < ms; elapsed += POLL_MS) {
      if (hearing) screen.heardMs += POLL_MS;
      t.mock.timers.tick(POLL_MS);
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { screen, advance, state: () => screen.autoSyncStatus?.state };
}

test("the status fails after 90 s of playback even when no new audio is heard", async (t) => {
  const { screen, advance, state } = await startFallback(t);
  await advance(88_000);
  assert.equal(state(), AUTO_SYNC_STATUS.IN_PROGRESS);
  await advance(POLL_MS);
  assert.equal(state(), AUTO_SYNC_STATUS.FAILED);
  assert.equal(screen.attempts, 2);
  await advance(808_000);
  assert.ok(screen.audioSyncFallbackPending);
  await advance(POLL_MS);
  assert.equal(screen.audioSyncFallbackPending, null);
});

test("paused time does not count", async (t) => {
  const { screen, advance, state } = await startFallback(t);
  screen.paused = true;
  await advance(1_200_000);
  assert.equal(state(), AUTO_SYNC_STATUS.IN_PROGRESS);
  screen.paused = false;
  await advance(90_000);
  assert.equal(state(), AUTO_SYNC_STATUS.FAILED);
});

test("a match found after the failure is still applied", async (t) => {
  const { screen, advance, state } = await startFallback(t, { matchAfterMs: 120_000 });
  await advance(90_000, { hearing: true });
  assert.equal(state(), AUTO_SYNC_STATUS.FAILED);
  await advance(30_000, { hearing: true });
  assert.equal(state(), AUTO_SYNC_STATUS.SYNCED);
  assert.equal(screen.audioSyncFallbackPending, null);
});

test("the audio fallback is not offered while AVPlay plays the stream", async (t) => {
  t.mock.method(PlayerController, "isUsingAvPlay", () => true);
  const screen = {
    ...createPlayerScreenMethods74(),
    getAutomaticSubtitleSyncSettings: () => ({ enabled: true, audioFallbackEnabled: true })
  };
  assert.equal(screen.isAudioSyncAvailable(), false);
  assert.equal(await screen.scheduleAudioSubtitleSyncFallback(subtitle, {}, []), false);
  assert.equal(screen.audioSyncSpeechSampler, undefined);
});
