import assert from "node:assert/strict";
const stored = new Map();
globalThis.localStorage = {
  getItem: (k) => stored.get(k) ?? null,
  setItem: (k, v) => stored.set(k, v),
  removeItem: (k) => stored.delete(k)
};
const {
  normalizeSubtitleLanguageAlias,
  normalizeHbsLanguageAlias,
  normalizeOpenSubtitlesSpanishCode
} = await import("../js/core/player/subtitleLanguageAliases.js");
const { normalizeTrackLanguageCode } =
  await import("../js/ui/screens/player/playerScreenHelpers-05-normalize-track-language-code.js");
const { normalizeSubtitleLanguageKey, subtitleLanguageLabel } =
  await import("../js/ui/screens/player/playerScreenHelpers-09-format-bytes.js");
const { detectTrackLanguageVariant } =
  await import("../js/ui/screens/player/playerScreenHelpers-07-detect-track-language-variant.js");
const { decodeSubtitleBytes } = await import("../js/core/player/subtitleCharsetDetector.js");
const { languageEmoji } =
  await import("../js/core/debrid/debridStreamPresentationHelpers-04-compare-key.js");
const { languageFor, languagesFromText } =
  await import("../js/core/debrid/debridStreamPresentationHelpers-02-has-token.js");
const { createPlayerScreenMethods49 } =
  await import("../js/ui/screens/player/playerScreenMethods-49-collect-subtitle-option-items.js");
const { createPlayerScreenMethods52 } =
  await import("../js/ui/screens/player/playerScreenMethods-52-apply-startup-audio-fallback.js");
for (const input of ["spn", "SPN", " sp ", "esp", "ESP"]) {
  assert.equal(normalizeTrackLanguageCode(input), "es", input);
  assert.equal(normalizeSubtitleLanguageKey(input), "es", input);
  assert.equal(languageFor(input.trim()), "ES", input);
}
for (const input of ["zhc", "ZHC", "zc", "yue", "Cantonese", "Chinese (Cantonese)"]) {
  assert.equal(normalizeSubtitleLanguageKey(input), "zh-ca", input);
}
assert.equal(normalizeTrackLanguageCode("zhc"), "zh-ca");
assert.equal(subtitleLanguageLabel("zh-ca"), "Chinese (Cantonese)");
assert.equal(detectTrackLanguageVariant({ language: "zh-ca" }), "zh-ca");
for (const input of ["cnr", "CNR", "mne", "me", "Montenegrin", "Serbian (Montenegro)"]) {
  assert.equal(normalizeSubtitleLanguageKey(input), "sr-me", input);
}
assert.equal(detectTrackLanguageVariant({ language: "sr-me" }), "sr-me");
for (const [input, expected] of [
  ["spl", "es-419"],
  ["es-419", "es-419"],
  ["es_419", "es-419"],
  ["pt-br", "pt-br"],
  ["msa", "ms"],
  ["Bahasa Indonesia", "id"]
]) {
  assert.equal(normalizeSubtitleLanguageKey(input), expected, input);
}
assert.equal(normalizeTrackLanguageCode("spn_ES"), "es-es");
assert.equal(normalizeTrackLanguageCode("esp-AR"), "es-ar");
for (const [code, expected] of [
  ["srp", "sr"],
  ["hrv", "hr"],
  ["bos", "bs"]
]) {
  for (const separator of ["-", "_", ".", "/", " ", ""]) {
    const input = `HBS${separator}${code.toUpperCase()}`;
    assert.equal(normalizeSubtitleLanguageAlias(input), expected, input);
    assert.equal(normalizeTrackLanguageCode(input), expected, input);
    assert.equal(normalizeSubtitleLanguageKey(input), expected, input);
  }
}
for (const input of ["hbs", "hbs-unknown", "hbs-srp-hrv", "hbs-constructor", "constructor"]) {
  assert.equal(normalizeHbsLanguageAlias(input), "", input);
  assert.equal(normalizeOpenSubtitlesSpanishCode(input), "", input);
  assert.equal(normalizeSubtitleLanguageAlias(input), "", input);
}
assert.equal(normalizeSubtitleLanguageKey("hbs"), "hbs", "unqualified HBS remains unqualified");
assert.equal(normalizeSubtitleLanguageKey("eng"), "en");
for (const input of ["spn", "esp", "SPN"]) {
  assert.equal(languageEmoji(input), "🇪🇸");
  // Explicit language hints win even when the bytes look Cyrillic to heuristics.
  assert.equal(
    decodeSubtitleBytes(new Uint8Array([0xe0, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5]), {
      languageHint: input
    }),
    "àáâãäå"
  );
  assert.equal(
    decodeSubtitleBytes(new TextEncoder().encode("Español: acción"), { languageHint: input }),
    "Español: acción"
  );
}
assert.equal(
  decodeSubtitleBytes(new Uint8Array([0xff, 0xfe, 0x41, 0]), { languageHint: "spn" }),
  "A"
);
// Android f89c0621: Serbian Latin subtitles are windows-1250, Cyrillic ones windows-1251.
const serbianLatin = new Uint8Array([
  ...new TextEncoder().encode("Ovo je "),
  0x9a,
  ...new TextEncoder().encode("ala, "),
  0xe8,
  ...new TextEncoder().encode("ove")
]);
for (const hint of ["srp", "sr", "sr-Latn", "Serbian"]) {
  assert.equal(
    decodeSubtitleBytes(serbianLatin, { languageHint: hint }),
    "Ovo je šala, čove",
    hint
  );
}
assert.equal(
  decodeSubtitleBytes(
    new Uint8Array([0xc4, 0xee, 0xe1, 0xf0, 0xee, 0x20, 0xe2, 0xe5, 0xf7, 0xe5]),
    {
      languageHint: "srp"
    }
  ),
  "Добро вече"
);
assert.deepEqual(languagesFromText(["spn", "esp"]), ["ES", "ES"]);
// Android release-name aliases use whole tokens; parsed languages take precedence.
for (const [language, aliases] of Object.entries({
  EN: ["eng", "english"],
  HI: ["hin", "hindi"],
  IT: ["ita", "italian", "italiano"],
  ES: ["spa", "esp", "spanish", "espanol", "castellano"],
  FR: ["fre", "french", "truefrench"],
  DE: ["ger", "deu", "german", "deutsch"],
  PT: ["portuguese", "portugues"],
  PL: ["pol", "polish"],
  CS: ["cze", "czech"],
  LA: ["latino"],
  JA: ["jpn", "japanese"],
  KO: ["kor", "korean"],
  ZH: ["chinese"],
  HE: ["heb", "hebrew"]
})) {
  for (const alias of aliases) {
    assert.equal(languageFor(` ${alias.toUpperCase()} `), language, alias);
    assert.deepEqual(languagesFromText([], `Film.${alias.toUpperCase()}.1080p`), [language], alias);
    assert.deepEqual(languagesFromText([], `Film.x${alias}x.1080p`), [], alias);
  }
}
assert.deepEqual(languagesFromText(["ita"], "Film.TRUEFRENCH.HEBREW"), ["IT"]);
assert.deepEqual(languagesFromText(["unrecognized"], "Film.HEBREW"), ["HE"]);
assert.deepEqual(languagesFromText([], "Film.ITALIAN.TRUEFRENCH.HEBREW"), ["IT", "FR", "HE"]);
assert.deepEqual(languagesFromText([], "Film.por.chi.fra"), []);
assert.deepEqual(languagesFromText([], "Film.pt-br"), ["PT_BR"]);
assert.equal(languageEmoji("he"), "🇮🇱");
const { DEBRID_STREAM_LANGUAGES, normalizeDebridStreamPreferences } =
  await import("../js/data/local/debridSettingsStore.js");
assert(DEBRID_STREAM_LANGUAGES.some((language) => language.id === "HE"));
assert.deepEqual(
  normalizeDebridStreamPreferences({ requiredLanguages: ["HE"] }).requiredLanguages,
  ["HE"]
);

const subtitleMethods = createPlayerScreenMethods49();
const collect = subtitleMethods.collectSubtitleOptionItems;
const tracks = ["spn", "es", "esp", "spl", "hbs-srp", "sr", "hbs-hrv", "hbs-bos", "hbs"];
const player = {
  trackDialogCache: {},
  getSubtitleEntries: (tab) =>
    tab === "builtIn"
      ? tracks.map((language, i) => ({ id: `t${i}`, label: language, track: { language } }))
      : []
};
const options = collect.call(player);
assert.deepEqual(
  options.map((o) => o.languageKey),
  ["es", "es", "es", "es-419", "sr", "sr", "hr", "bs", "hbs"]
);
assert.equal(
  new Set(options.slice(0, 3).map((o) => o.languageLabel)).size,
  1,
  "Spanish aliases share a display label"
);
const addonPlayer = {
  trackDialogCache: {},
  getSubtitleOptionStableId: subtitleMethods.getSubtitleOptionStableId,
  getSubtitleEntries: (tab) =>
    tab === "addons"
      ? tracks.map((language, i) => ({
          id: `a${i}`,
          secondary: "Fixture",
          track: { id: `${language}-${i}`, language, url: `https://fixture.invalid/${i}` }
        }))
      : []
};
const addonOptions = collect.call(addonPlayer);
assert.deepEqual(
  addonOptions.map((o) => o.languageKey),
  options.map((o) => o.languageKey)
);
assert.equal(
  new Set(addonOptions.map((o) => o.id)).size,
  tracks.length,
  "grouping retains distinct subtitle files"
);
const startup = createPlayerScreenMethods52();
for (const [index, target] of [
  [0, "es"],
  [2, "es"],
  [3, "es-419"],
  [4, "sr"],
  [6, "hr"],
  [7, "bs"]
]) {
  assert.equal(startup.matchesStartupSubtitleTarget.call(startup, options[index], target), true);
}
assert.equal(
  options[3].languageKey === options[0].languageKey,
  false,
  "Latin American Spanish remains separate"
);

const { createPlayerScreenMethods51 } =
  await import("../js/ui/screens/player/playerScreenMethods-51-get-startup-preferred-subtitle-language-targets.js");
const { PlayerSettingsStore } = await import("../js/data/local/playerSettingsStore.js");
for (const [input, expected] of [
  ["cn", "zh-ca"],
  ["cmn", "zh"],
  ["nb", "no"],
  ["nob", "no"],
  ["nn", "no"],
  ["nno", "no"]
]) {
  assert.equal(normalizeTrackLanguageCode(input), expected, input);
}
const audioMethods = createPlayerScreenMethods51();
const previousGetSettings = PlayerSettingsStore.get;
PlayerSettingsStore.get = () => ({
  preferredAudioLanguage: "original",
  secondaryPreferredAudioLanguage: "none",
  subtitlesEnabled: false
});
const audioScreen = (contentLanguage, languages) => ({
  ...audioMethods,
  contentLanguage,
  getAudioEntries: () =>
    languages.map((language, index) => ({
      id: `audio-${index}`,
      label: language === "yue" ? "Cantonese" : language.toUpperCase(),
      selected: index === 0,
      supported: true,
      track: { language }
    }))
});
try {
  assert.deepEqual(audioScreen("cn", ["eng", "yue"]).getStartupPreferredAudioLanguageTargets(), [
    "zh-ca"
  ]);
  assert.equal(
    audioScreen("cn", ["eng", "yue"]).findStartupPreferredAudioOption()?.entryIndex,
    1,
    "Cantonese wins for TMDB cn"
  );
  assert.equal(
    audioScreen("cn", ["eng", "chi", "yue"]).findStartupPreferredAudioOption()?.entryIndex,
    2,
    "Cantonese wins over an earlier Mandarin track"
  );
  assert.equal(
    audioScreen("cn", ["eng", "chi"]).findStartupPreferredAudioOption()?.entryIndex,
    1,
    "Mandarin remains the fallback for a Cantonese film without a Cantonese track"
  );
  assert.equal(
    audioScreen("cn", ["eng", "cmn"]).findStartupPreferredAudioOption()?.entryIndex,
    1,
    "cmn matches the Chinese base for a Cantonese film without a Cantonese track"
  );
  for (const language of ["nb", "nob", "nn", "nno"]) {
    const screen = audioScreen("no", ["eng", language]);
    assert.deepEqual(screen.getStartupPreferredAudioLanguageTargets(), ["no"], language);
    assert.equal(screen.findStartupPreferredAudioOption()?.entryIndex, 1, language);
  }
} finally {
  PlayerSettingsStore.get = previousGetSettings;
}

const previousReapplySettings = PlayerSettingsStore.get;
const reapplyScreen = (overrides = {}) => {
  const calls = { audio: 0, subtitle: 0, clear: 0, invalidate: 0, render: 0 };
  return {
    ...audioMethods,
    contentLanguage: "ko",
    startupTrackPreferenceReady: true,
    startupAudioPreferenceApplied: true,
    startupAudioPreferenceApplying: false,
    startupAudioFallbackApplied: true,
    startupSubtitlePreferenceApplied: true,
    userAudioTrackSelected: false,
    rememberedAudioTrackPreference: null,
    audioDialogVisible: false,
    clearStartupAudioPreferenceRetry() {
      calls.clear += 1;
    },
    invalidateTrackDialogCaches() {
      calls.invalidate += 1;
    },
    applyStartupAudioPreference() {
      calls.audio += 1;
      this.startupAudioPreferenceApplied = true;
      return true;
    },
    applyStartupSubtitlePreference() {
      calls.subtitle += 1;
      this.startupSubtitlePreferenceApplied = true;
      return true;
    },
    renderControlButtons() {
      calls.render += 1;
    },
    renderAudioDialog() {},
    calls,
    ...overrides
  };
};
try {
  PlayerSettingsStore.get = () => ({ preferredAudioLanguage: "original", secondaryPreferredAudioLanguage: "none" });
  const screen = reapplyScreen();
  assert.equal(screen.reapplyStartupAudioForResolvedContentLanguage(), true);
  assert.equal(screen.startupAudioPreferenceApplied, true);
  assert.equal(screen.startupSubtitlePreferenceApplied, true);
  assert.equal(screen.calls.clear, 1);
  assert.equal(screen.calls.audio, 1);
  assert.equal(screen.calls.subtitle, 1);

  PlayerSettingsStore.get = () => ({ preferredAudioLanguage: "system", secondaryPreferredAudioLanguage: "none" });
  const systemScreen = reapplyScreen();
  assert.equal(systemScreen.reapplyStartupAudioForResolvedContentLanguage(), false);
  assert.equal(systemScreen.startupAudioPreferenceApplied, true);
  assert.equal(systemScreen.calls.audio, 0);

  PlayerSettingsStore.get = () => ({ preferredAudioLanguage: "original", secondaryPreferredAudioLanguage: "none" });
  const rememberedScreen = reapplyScreen({ rememberedAudioTrackPreference: { language: "en" } });
  assert.equal(rememberedScreen.reapplyStartupAudioForResolvedContentLanguage(), false);
  assert.equal(rememberedScreen.startupAudioPreferenceApplied, true);
  assert.equal(rememberedScreen.calls.audio, 0);

  const pendingScreen = reapplyScreen({ startupTrackPreferenceReady: false });
  assert.equal(pendingScreen.reapplyStartupAudioForResolvedContentLanguage(), false);
  assert.equal(pendingScreen.calls.audio, 0);
} finally {
  PlayerSettingsStore.get = previousReapplySettings;
}
console.log(
  "Subtitle language parity passed: normalization, real option grouping, startup matching, charset, flags and unknown HBS"
);
