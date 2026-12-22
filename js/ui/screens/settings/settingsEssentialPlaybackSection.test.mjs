import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const load = async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8"));

const source = await load("./settingsScreenMethods-10-render-playback-section.js");
const createSection = (part02) =>
  new Function(
    "registerPlaybackActionsPart01",
    "registerPlaybackActionsPart02",
    "renderPlaybackSectionMarkup",
    `${source}\nreturn createSettingsScreenMethods10();`
  )(
    () => {},
    part02,
    () => "advanced page"
  );

test("Essential mode shows its own playback page", () => {
  const section = createSection(() => "essential page");
  section.ensureExpandedState = () => {};
  assert.equal(section.renderPlaybackSection({}), "essential page");
});

test("Advanced mode keeps the full playback page", () => {
  const section = createSection(() => undefined);
  section.ensureExpandedState = () => {};
  assert.equal(section.renderPlaybackSection({}), "advanced page");
});

test("Essential page keeps its own heading and shows language names", async () => {
  const actions = await load("./settingsScreenPlaybackActions-02.js");
  const register = new Function("internals", `${actions}\nreturn registerPlaybackActionsPart02;`)({
    t: (key) => key,
    escapeHtml: String,
    TizenCapabilities: { isP2pUnsupported: () => false },
    PlayerSettingsStore: { get: () => ({}) },
    labelForPlaybackLanguage: (code) => `audio ${code}`,
    labelForSubtitlePlaybackLanguage: (code) => `subtitle ${code}`,
    normalizeSelectableSubtitleLanguageCode: String
  });
  const headers = [];
  const values = {};
  const titles = [];
  const screen = {
    actionMap: new Map(),
    renderSectionHeader: (section) => headers.push(section),
    renderActionRow: ({ focusKey, value }) => (values[focusKey] = value),
    renderToggleRow: () => "",
    openOptionDialog: ({ title }) => titles.push(title)
  };
  const model = {
    player: { subtitleLanguage: "off", preferredAudioLanguage: "system" },
    torrent: {}
  };
  register.call(screen, { ...model, experience: { mode: "ESSENTIAL" } });
  // A section id would bring back the Advanced heading.
  assert.deepEqual(headers, [
    {
      labelKey: "essential_playback_header_title",
      subtitleKey: "essential_playback_header_subtitle"
    }
  ]);
  assert.equal(values["playback:subtitleLanguage"], "subtitle off");
  assert.equal(values["playback:audioLanguage"], "audio system");
  screen.actionMap.get("playback:subtitleLanguage")();
  screen.actionMap.get("playback:audioLanguage")();
  assert.deepEqual(titles, ["essential_subtitle_language", "essential_audio_language"]);
  assert.equal(register.call(screen, { ...model, experience: { mode: "ADVANCED" } }), undefined);
});
