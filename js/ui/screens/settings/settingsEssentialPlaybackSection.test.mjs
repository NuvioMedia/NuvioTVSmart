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
