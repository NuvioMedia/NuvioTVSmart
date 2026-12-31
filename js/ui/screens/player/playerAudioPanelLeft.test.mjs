import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
}

const { PlayerScreen } = await import("./playerScreen.js");

const LEFT = 37;
const RIGHT = 39;

function openAudioPanel(audioAmplificationDb, audioAmplificationAvailable = true) {
  return Object.assign(Object.create(PlayerScreen), {
    audioFocusedColumn: "tracks",
    audioMixFocusIndex: 0,
    audioAmplificationDb,
    audioAmplificationAvailable,
    getAudioEntries: () => [{}, {}],
    renderAudioDialog() {},
    adjustAudioAmplification(delta) {
      this.audioAmplificationDb = Math.max(0, this.audioAmplificationDb + delta);
    }
  });
}

function press(player, ...keys) {
  keys.forEach((keyCode) => player.handleAudioDialogKey({ keyCode }));
  return [player.audioFocusedColumn, player.audioAmplificationDb];
}

test("Left on the amplification lowers it first and then goes back to the tracks", () => {
  assert.deepEqual(press(openAudioPanel(1), RIGHT, LEFT), ["controls", 0]);
  assert.deepEqual(press(openAudioPanel(1), RIGHT, LEFT, LEFT), ["tracks", 0]);
});

test("Left goes back to the tracks when the amplification is not available", () => {
  assert.deepEqual(press(openAudioPanel(3, false), RIGHT, LEFT), ["tracks", 3]);
});
