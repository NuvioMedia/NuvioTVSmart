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

test("an addon subtitle is not forced because of another word or a flag that is off", () => {
  for (const subtitle of [
    { id: "1", url: "https://example.test/reinforced-2020/movie.eng.srt" },
    { id: "1", url: "https://example.test/movie.unenforced.eng.srt" },
    { id: "reinforced-eng", url: "https://example.test/1.srt" },
    { id: "1", url: "https://example.test/get?lang=eng&forced=0" },
    { id: "1", url: "https://example.test/get?forced=false&lang=eng" },
    { id: "1", url: "https://example.test/get?url=https%3A%2F%2Fcdn.test%2F1%3Fforced%3D0" }
  ]) {
    assert.equal(isForcedAddonSubtitle(subtitle), false, JSON.stringify(subtitle));
  }
  for (const subtitle of [
    { id: "1", url: "https://example.test/reinforced-2020/movie.eng.forced.srt" },
    { id: "1", url: "https://example.test/movie.engforced.srt" },
    { id: "1", url: "https://example.test/get?lang=eng&forced=1" },
    { id: "eng-forced", url: "https://example.test/get?forced=0" }
  ]) {
    assert.equal(isForcedAddonSubtitle(subtitle), true, JSON.stringify(subtitle));
  }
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
