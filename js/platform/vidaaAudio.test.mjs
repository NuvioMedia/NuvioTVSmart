import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { Platform } = await import("./index.js");
const { getAudioTrackSupportState } =
  await import("../ui/screens/player/playerScreenHelpers-04-format-subtitle-codec-label.js");
const { createPlayerScreenMethods51 } =
  await import("../ui/screens/player/playerScreenMethods-51-get-startup-preferred-subtitle-language-targets.js");
const { createPlayerScreenMethods60 } =
  await import("../ui/screens/player/playerScreenMethods-60-get-audio-entries.js");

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

test("a DTS track the TV cannot play gives way to one in the preferred language", () => {
  globalThis.document = declaring("ac-3");
  const track = (codec) => getAudioTrackSupportState({ codec }).supported;
  assert.equal(track("A_DTS"), true, "other platforms keep their own rules");

  Platform.isVidaa = () => true;
  assert.equal(track("A_DTS"), false);
  assert.equal(track("DTS-HD MA"), false);
  for (const codec of ["A_AC3", "A_EAC3", "A_AAC", "A_TRUEHD", ""])
    assert.equal(track(codec), true, codec);

  const entry = (id, codec, language, selected = false) => ({
    id,
    selected,
    label: language,
    track: { codec, language },
    supported: track(codec)
  });
  const run = (entries) => {
    let applied = null;
    const screen = {
      ...createPlayerScreenMethods51(),
      ...createPlayerScreenMethods60(),
      getAudioEntries: () => entries,
      getStartupPreferredAudioLanguageTargets: () => ["en"],
      applyAudioTrack: (index) => (applied = entries[index].id)
    };
    screen.ensureSupportedAudioTrackSelected();
    return applied;
  };
  const dts = entry("dts", "A_DTS", "en", true);
  const italian = entry("it", "A_AC3", "it");
  assert.equal(run([dts, italian, entry("en", "A_AC3", "en")]), "en");
  assert.equal(run([dts, italian]), "it");
  assert.equal(run([dts]), null);
  assert.equal(run([entry("it", "A_AC3", "it", true), entry("en", "A_AC3", "en")]), null);
});
