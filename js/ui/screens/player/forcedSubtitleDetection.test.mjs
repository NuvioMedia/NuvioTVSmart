import assert from "node:assert/strict";
import test from "node:test";

if (!globalThis.localStorage) {
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
}

const { isForcedAddonSubtitle, isForcedSubtitleTrack } =
  await import("./playerScreenHelpers-06-get-track-flag-candidates.js");
const { PlayerScreen } = await import("./playerScreen.js");

test("forced subtitles are recognised by flag or by their usual names", () => {
  for (const label of [
    "BTM FRC",
    "ITA_FRC",
    "Italiano (Forzati)",
    "Español Forzados",
    "Français forcé",
    "Forc",
    "Forced"
  ]) {
    assert.equal(isForcedSubtitleTrack({ label, language: "ita" }), true, label);
  }
  for (const label of ["BTM IT", "Africa", "Air Force", "Forces", "SDH"]) {
    assert.equal(isForcedSubtitleTrack({ label, language: "ita" }), false, label);
  }
  assert.equal(isForcedSubtitleTrack({ label: "BTM IT", language: "ita", forced: true }), true);
});

test("the Cajun French language code is not a forced name", () => {
  assert.equal(isForcedSubtitleTrack({ label: "frc", language: "frc" }), false);
});

test("addon subtitles use the same names", () => {
  assert.equal(
    isForcedAddonSubtitle({ id: "1", url: "https://example.test/movie.ita.frc.srt" }),
    true
  );
  assert.equal(
    isForcedAddonSubtitle({ id: "1", url: "https://example.test/movie.ita.srt" }),
    false
  );
});

test("startup picks the FRC track only when the audio is already in the preferred language", () => {
  const option = (id, label) => ({
    id,
    sourceType: "internal",
    languageKey: "it",
    title: label,
    isForced: isForcedSubtitleTrack({ label, language: "ita" })
  });
  const player = Object.create(PlayerScreen);
  player.collectSubtitleOptionItems = () => [option("frc", "BTM FRC"), option("full", "BTM IT")];
  assert.equal(player.findStartupPreferredSubtitleOption(["it"], "audio-forced").id, "frc");
  assert.equal(player.findStartupPreferredSubtitleOption(["it"], "language").id, "full");
});
