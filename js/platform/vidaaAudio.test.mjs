import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { Platform } = await import("./index.js");
const { createPlayerScreenMethods07 } =
  await import("../ui/screens/player/playerScreenMethods-07-build-subtitle-lookup-context.js");
const { createPlayerScreenMethods51 } =
  await import("../ui/screens/player/playerScreenMethods-51-get-startup-preferred-subtitle-language-targets.js");
const { createPlayerScreenMethods52 } =
  await import("../ui/screens/player/playerScreenMethods-52-apply-startup-audio-fallback.js");

const declaring = (...codecs) => ({
  createElement: () => ({
    canPlayType: (type) => (codecs.some((codec) => type.includes(`"${codec}"`)) ? "probably" : "")
  })
});
async function canPlayDts(...codecs) {
  globalThis.document = declaring(...codecs);
  const { canVidaaPlayDts } = await import(`./vidaa/vidaaAudio.js?codecs=${codecs.join()}`);
  return canVidaaPlayDts();
}

test("DTS is refused only by a TV that declares AC-3 without DTS", async () => {
  assert.equal(await canPlayDts("ac-3", "dtsc"), true);
  assert.equal(await canPlayDts("ac-3"), false);
  assert.equal(await canPlayDts(), true);
});

function createScreen(tracks, { targets = ["en"], remembered = null } = {}) {
  const entries = tracks.map(([codec, language], index) => ({
    id: `${codec}-${language}`,
    selected: index === 0,
    label: language,
    track: { codec, language }
  }));
  return {
    ...createPlayerScreenMethods07(),
    ...createPlayerScreenMethods51(),
    ...createPlayerScreenMethods52(),
    rememberedAudioTrackPreference: remembered,
    getAudioEntries: () => entries,
    getAudioTrackPreference: (entry) => ({ trackId: entry.id, language: entry.track.language }),
    getStartupPreferredAudioLanguageTargets: () => targets,
    isAudioPreferenceDiscoveryPending: () => false,
    isStartupAudioTrackListComplete: () => true,
    clearStartupAudioPreferenceRetry() {},
    scheduleStartupAudioPreferenceRetry: () => false,
    invalidateTrackDialogCaches() {},
    applyAudioTrack: (index) =>
      entries.forEach((entry, other) => (entry.selected = other === index)),
    selectedId: () => entries.find((entry) => entry.selected).id
  };
}
function startWith(tracks, options) {
  const screen = createScreen(tracks, options);
  screen.applyStartupAudioPreference();
  assert.equal(screen.startupAudioPreferenceApplied, true);
  return screen.selectedId();
}

test("startup leaves a DTS track the TV cannot play", () => {
  globalThis.document = declaring("ac-3");
  const dts = ["DTS", "en"];
  const italian = ["AC3", "it"];
  const english = ["AC3", "en"];
  assert.equal(startWith([dts, italian, english]), "DTS-en", "other platforms are unchanged");

  Platform.isVidaa = () => true;
  assert.equal(startWith([dts, italian, english]), "AC3-en");
  assert.equal(startWith([dts, italian]), "AC3-it");
  assert.equal(startWith([dts, italian], { targets: [] }), "AC3-it");
  // Both preferred languages come before the first playable track.
  const romanian = ["AC3", "ro"];
  assert.equal(startWith([italian, dts, romanian, english], { targets: ["en", "ro"] }), "AC3-en");
  assert.equal(startWith([italian, dts, romanian], { targets: ["en", "ro"] }), "AC3-ro");
  assert.equal(startWith([dts]), "DTS-en");
  assert.equal(startWith([["TRUEHD", "en"], english]), "TRUEHD-en");

  // The viewer picked DTS for this title: an amplifier may decode it.
  const remembered = { trackId: "DTS-en", language: "en" };
  assert.equal(startWith([dts, english], { remembered }), "DTS-en");
});

test("startup runs again when the codecs arrive after it", () => {
  const screen = createScreen([
    ["", "en"],
    ["", "en"]
  ]);
  screen.applyStartupAudioPreference();
  assert.equal(screen.maybeReapplyTizenStartupAudioPreference({ includeWebOs: true }), false);
  const [dts, ac3] = screen.getAudioEntries();
  dts.track.codec = "DTS";
  ac3.track.codec = "AC3";
  assert.equal(screen.maybeReapplyTizenStartupAudioPreference({ includeWebOs: true }), true);
  screen.applyStartupAudioPreference();
  assert.equal(ac3.selected, true);

  dts.selected = true;
  ac3.selected = false;
  screen.userAudioTrackSelected = true;
  screen.webOsLateAudioPreferenceAttempted = false;
  assert.equal(screen.maybeReapplyTizenStartupAudioPreference({ includeWebOs: true }), false);
});
