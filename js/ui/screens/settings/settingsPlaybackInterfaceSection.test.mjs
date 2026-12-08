import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

async function loadFunction(fileName, exportName, overrides = {}) {
  const source = stripModule(
    await readFile(new URL(fileName, import.meta.url), "utf8")
  );
  const context = vm.createContext({
    internals: overrides.internals || {},
    ...overrides.globals
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.fn = ${exportName};`, context);
  return context.fn;
}

test("Player Interface group carries the same overlays and details as Android TV", async () => {
  const renderBody = await loadFunction(
    "./settingsScreenPlaybackMarkup-03-interface.js",
    "renderPlaybackInterfaceBody",
    { internals: { t: (key) => key } }
  );
  const keys = [];
  const html = renderBody.call(
    {
      renderToggleRow: ({ focusKey }) => {
        keys.push(focusKey);
        return "";
      }
    },
    { player: {} }
  );
  assert.equal(typeof html, "string");
  assert.deepEqual(keys, [
    "playback:loadingOverlay",
    "playback:loadingStatus",
    "playback:pauseOverlay",
    "playback:osdClock",
    "playback:parentalGuide",
    "playback:chapters",
    "playback:chapterTitle"
  ]);
});

test("General group no longer duplicates the Player Interface toggles", async () => {
  const renderBody = await loadFunction(
    "./settingsScreenPlaybackMarkup-01-general.js",
    "renderPlaybackGeneralBody",
    {
      internals: {
        t: (key) => key,
        formatHalfStepSettingValue: (value) => String(value),
        labelForOptionId: () => "",
        formatReuseCacheDuration: () => "",
        translateOptionCaption: () => "",
        arePluginsSupported: () => false,
        STREAM_AUTOPLAY_MODE_OPTIONS: [],
        STREAM_AUTOPLAY_SOURCE_OPTIONS: [],
        STREAM_AUTOPLAY_TIMEOUT_OPTIONS: []
      }
    }
  );
  const keys = [];
  renderBody.call(
    {
      renderToggleRow: ({ focusKey }) => {
        keys.push(focusKey);
        return "";
      },
      renderActionRow: ({ focusKey }) => {
        keys.push(focusKey);
        return "";
      }
    },
    { player: {} }
  );
  for (const moved of [
    "playback:loadingOverlay",
    "playback:loadingStatus",
    "playback:pauseOverlay",
    "playback:osdClock",
    "playback:parentalGuide",
    "playback:chapters",
    "playback:chapterTitle"
  ]) {
    assert.ok(!keys.includes(moved), `${moved} must live in the Player Interface group`);
  }
  assert.ok(keys.includes("playback:skipIntro"));
});

test("Player Interface group sits between General and Audio", async () => {
  const renderSection = await loadFunction(
    "./settingsScreenPlaybackMarkup-06-section.js",
    "renderPlaybackSectionMarkup",
    {
      internals: {
        t: (key) => key,
        SECTION_META: [{ id: "playback" }],
        TorrentSettingsStore: { get: () => ({}) },
        P2pCacheService: { supportsCacheControls: () => false },
        Platform: {},
        TizenCapabilities: { isP2pUnsupported: () => false }
      },
      globals: {
        renderPlaybackGeneralBody: () => "<general>",
        renderPlaybackInterfaceBody: () => "<interface>",
        renderPlaybackAudioBody: () => "<audio>",
        renderPlaybackSubtitleBody: () => "<subtitles>",
        renderPlaybackP2pBody: () => "<p2p>"
      }
    }
  );
  const rows = [];
  renderSection.call(
    {
      expandedSections: { playback: {} },
      renderSectionHeader: () => "",
      renderCollapsibleRow: ({ focusKey, bodyHtml }) => {
        rows.push({ focusKey, bodyHtml });
        return "";
      }
    },
    { player: {}, torrent: {} }
  );
  assert.deepEqual(
    rows.map((row) => row.focusKey),
    [
      "playback:toggle:general",
      "playback:toggle:interface",
      "playback:toggle:audio",
      "playback:toggle:subtitles",
      "playback:toggle:p2p"
    ]
  );
  assert.equal(rows[1].bodyHtml, "<interface>");
});
