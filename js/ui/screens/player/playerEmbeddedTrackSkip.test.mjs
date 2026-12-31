import assert from "node:assert/strict";
import test from "node:test";
import { createPlayerScreenMethods40 } from "./playerScreenMethods-40-wait-for-initial-embedded-track-bootstrap.js";

function createTestScreen(overrides = {}) {
  const screen = createPlayerScreenMethods40();
  return Object.assign(screen, {
    embeddedSubtitleLoadToken: 0,
    embeddedSubtitleLoading: false,
    embeddedAudioLoading: false,
    embeddedSubtitleTracks: [],
    embeddedAudioTracks: [],
    selectedEmbeddedSubtitleTrackIndex: -1,
    selectedEmbeddedAudioTrackIndex: -1,
    embeddedTrackRequestPromise: null,
    embeddedTrackRequestUrl: "",
    lastEmbeddedTrackProbeUrl: "",
    getTrackProbeUrl: () => "https://stream.example/master.m3u8",
    canDiscoverEmbeddedSubtitleTracks: () => false,
    canDiscoverEmbeddedAudioTracks: () => false,
    refreshTrackDialogs: () => {},
    ...overrides
  });
}

test("loadEmbeddedSubtitleTracks skips loading churn and dialog refreshes when discovery is unsupported", async () => {
  let refreshCount = 0;
  const screen = createTestScreen({
    refreshTrackDialogs: () => {
      refreshCount += 1;
    }
  });

  await screen.loadEmbeddedSubtitleTracks();

  assert.equal(refreshCount, 0);
  assert.equal(screen.embeddedSubtitleLoading, false);
  assert.equal(screen.embeddedAudioLoading, false);
  assert.equal(screen.embeddedTrackRequestPromise, null);
  assert.equal(screen.embeddedSubtitleLoadToken, 1);
});

test("loadEmbeddedSubtitleTracks clears stale tracks once when switching to an unsupported stream", async () => {
  let refreshCount = 0;
  const screen = createTestScreen({
    embeddedSubtitleLoading: true,
    embeddedAudioLoading: true,
    embeddedSubtitleTracks: [{ embeddedTrackIndex: 0 }],
    embeddedAudioTracks: [{ embeddedTrackIndex: 1 }],
    selectedEmbeddedSubtitleTrackIndex: 0,
    selectedEmbeddedAudioTrackIndex: 1,
    lastEmbeddedTrackProbeUrl: "https://stream.example/old.mkv",
    embeddedTrackRequestPromise: Promise.resolve(),
    embeddedTrackRequestUrl: "https://stream.example/old.mkv",
    refreshTrackDialogs: () => {
      refreshCount += 1;
    }
  });

  await screen.loadEmbeddedSubtitleTracks();

  assert.equal(refreshCount, 1);
  assert.equal(screen.embeddedSubtitleLoading, false);
  assert.equal(screen.embeddedAudioLoading, false);
  assert.deepEqual(screen.embeddedSubtitleTracks, []);
  assert.deepEqual(screen.embeddedAudioTracks, []);
  assert.equal(screen.selectedEmbeddedSubtitleTrackIndex, -1);
  assert.equal(screen.selectedEmbeddedAudioTrackIndex, -1);
  assert.equal(screen.embeddedTrackRequestPromise, null);
  assert.equal(screen.embeddedTrackRequestUrl, "");
});
