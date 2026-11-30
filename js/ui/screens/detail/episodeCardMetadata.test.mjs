import assert from "node:assert/strict";
import test from "node:test";

import { formatHeroRuntime, parseEpisodeRuntimeMinutes } from "./episodeCardMetadata.js";

test("parses numeric runtimes as minutes", () => {
  assert.equal(parseEpisodeRuntimeMinutes(90), 90);
  assert.equal(parseEpisodeRuntimeMinutes("142"), 142);
  assert.equal(parseEpisodeRuntimeMinutes("0"), 0);
  assert.equal(parseEpisodeRuntimeMinutes(""), 0);
  assert.equal(parseEpisodeRuntimeMinutes(null), 0);
});

test("parses hour and minute runtimes", () => {
  assert.equal(parseEpisodeRuntimeMinutes("142 min"), 142);
  assert.equal(parseEpisodeRuntimeMinutes("2h 15m"), 135);
  assert.equal(parseEpisodeRuntimeMinutes("1h"), 60);
  assert.equal(parseEpisodeRuntimeMinutes("1.5h"), 90);
  assert.equal(parseEpisodeRuntimeMinutes("0 min"), 0);
});

test("accepts a lone number with a short minute suffix", () => {
  assert.equal(parseEpisodeRuntimeMinutes("45 perc"), 45);
  assert.equal(parseEpisodeRuntimeMinutes("45'"), 45);
});

test("does not invent a runtime from metadata text", () => {
  assert.equal(parseEpisodeRuntimeMinutes("Season 3"), 0);
  assert.equal(parseEpisodeRuntimeMinutes("TV-14"), 0);
  assert.equal(parseEpisodeRuntimeMinutes("2 episodes"), 0);
  assert.equal(parseEpisodeRuntimeMinutes("Unknown (2019)"), 0);
});

test("does not merge separate numbers into one runtime", () => {
  assert.equal(parseEpisodeRuntimeMinutes("1 óra 30 perc"), 0);
  assert.equal(parseEpisodeRuntimeMinutes("2 óra 15 perc"), 0);
});

test("formats known runtimes like Android TV", () => {
  assert.equal(formatHeroRuntime("125"), "2h 5m");
  assert.equal(formatHeroRuntime("90 min"), "1h 30m");
  assert.equal(formatHeroRuntime("120"), "2h");
  assert.equal(formatHeroRuntime("45"), "45m");
  assert.equal(formatHeroRuntime("45 perc"), "45m");
  assert.equal(formatHeroRuntime("01:30"), "1h 30m");
});

test("hides unknown runtimes and keeps text without digits", () => {
  assert.equal(formatHeroRuntime(""), "");
  assert.equal(formatHeroRuntime("0"), "");
  assert.equal(formatHeroRuntime("0 min"), "");
  assert.equal(formatHeroRuntime("Season 3"), "");
  assert.equal(formatHeroRuntime("TV-14"), "");
  assert.equal(formatHeroRuntime("1 óra 30 perc"), "");
  assert.equal(formatHeroRuntime("Unknown"), "Unknown");
});
