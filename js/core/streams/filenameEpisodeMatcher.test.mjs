import test from "node:test";
import assert from "node:assert/strict";

import {
  buildNextFilename,
  expectedEpisodeFilename,
  extractSeasonEpisode,
  filenameMatches
} from "./filenameEpisodeMatcher.js";

test("sxe pattern advances the episode and keeps zero padding", () => {
  assert.equal(
    buildNextFilename("Show.Name.S01E03.1080p.mkv", 1, 3, 1, 4),
    "Show.Name.S01E04.1080p.mkv"
  );
  assert.equal(
    buildNextFilename("Show.Name.S01E12.1080p.mkv", 1, 12, 2, 1),
    "Show.Name.S02E01.1080p.mkv"
  );
  assert.equal(buildNextFilename("show.s01e03.web.mkv", 1, 3, 1, 4), "show.s01e04.web.mkv");
  assert.equal(buildNextFilename("Show.S1E3.mkv", 1, 3, 1, 4), "Show.S1E4.mkv");
});

test("sxe pattern keeps the spacing between the parts", () => {
  assert.equal(buildNextFilename("Show S01 E10.mkv", 1, 10, 2, 1), "Show S02 E01.mkv");
  assert.equal(buildNextFilename("Show.S01 E10.mkv", 1, 10, 1, 11), "Show.S01 E11.mkv");
  assert.equal(buildNextFilename("Show S01E 10.mkv", 1, 10, 2, 1), "Show S02E 01.mkv");
  assert.equal(buildNextFilename("Show S01 E 10.mkv", 1, 10, 2, 1), "Show S02 E 01.mkv");
});

test("sxe pattern recognises dot, dash and underscore separators", () => {
  assert.equal(buildNextFilename("Show.S01.E10.1080p.mkv", 1, 10, 2, 1), "Show.S02.E01.1080p.mkv");
  assert.equal(buildNextFilename("Show.S01.E10.1080p.mkv", 1, 10, 1, 11), "Show.S01.E11.1080p.mkv");
  assert.equal(buildNextFilename("Show_S01-E10.mkv", 1, 10, 2, 1), "Show_S02-E01.mkv");
  assert.equal(buildNextFilename("Show.2024.S01.E10.mkv", 1, 10, 2, 1), "Show.2024.S02.E01.mkv");
});

test("cross pattern keeps the x separator", () => {
  assert.equal(buildNextFilename("Show.1x03.DVDRip.mkv", 1, 3, 1, 4), "Show.1x04.DVDRip.mkv");
  assert.equal(buildNextFilename("Show.01x03.DVDRip.mkv", 1, 3, 1, 4), "Show.01x04.DVDRip.mkv");
  assert.equal(buildNextFilename("Movie.1920x1080.BluRay.mkv", 1920, 1080, 1920, 1081), null);
});

test("episode-only pattern keeps its separator", () => {
  assert.equal(buildNextFilename("Anime.EP03.720p.mkv", null, 3, null, 4), "Anime.EP04.720p.mkv");
  assert.equal(buildNextFilename("Anime.EP.03.720p.mkv", null, 3, null, 4), "Anime.EP.04.720p.mkv");
  assert.equal(buildNextFilename("Show.E03.mkv", null, 3, null, 4), "Show.E04.mkv");
});

test("unrelated filenames are left alone", () => {
  assert.equal(buildNextFilename("The.Matrix.1999.2160p.mkv", null, 0, null, 0), null);
  assert.equal(buildNextFilename("Show.S01E05.mkv", 1, 3, 1, 4), null);
  assert.equal(buildNextFilename("", 1, 3, 1, 4), null);
});

test("extractSeasonEpisode reads the same tokens buildNextFilename rewrites", () => {
  assert.deepEqual(extractSeasonEpisode("Show.S02E05.1080p.mkv"), { season: 2, episode: 5 });
  assert.deepEqual(extractSeasonEpisode("Show.S01.E10.1080p.mkv"), { season: 1, episode: 10 });
  assert.deepEqual(extractSeasonEpisode("Show S01 E10.mkv"), { season: 1, episode: 10 });
  assert.deepEqual(extractSeasonEpisode("Show.1x03.DVDRip.mkv"), { season: 1, episode: 3 });
  assert.deepEqual(extractSeasonEpisode("Anime.EP.03.720p.mkv"), { season: null, episode: 3 });
  assert.equal(extractSeasonEpisode("The.Matrix.1999.mkv"), null);
  assert.equal(extractSeasonEpisode("Movie.1920x1080.mkv"), null);
});

test("expectedEpisodeFilename reuses the current release name", () => {
  assert.equal(expectedEpisodeFilename("Show S01 E10.mkv", 2, 1), "Show S02 E01.mkv");
  assert.equal(expectedEpisodeFilename("Show.S01.E10.1080p.mkv", 2, 1), "Show.S02.E01.1080p.mkv");
  assert.equal(expectedEpisodeFilename("Show.S01E10.mkv", 1, 11), "Show.S01E11.mkv");
});

test("filenameMatches is case insensitive", () => {
  assert.equal(filenameMatches("Show.S01E04.mkv", "show.s01e04.mkv"), true);
  assert.equal(filenameMatches("", "show.mkv"), false);
  assert.equal(filenameMatches("show.mkv", null), false);
});
