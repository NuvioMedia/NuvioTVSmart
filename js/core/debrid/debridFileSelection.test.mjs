import assert from "node:assert/strict";
import test from "node:test";
import { selectDebridFile } from "./debridFileSelection.js";

const torbox = (...names) =>
  names.map((name, index) => ({ id: index, name, size: (index + 1) * 100 }));

test("an exact filename hint wins, also with & renamed to and", () => {
  const files = torbox("Pack/Tom and Jerry 1080p.mkv", "Pack/Sample.mkv");
  assert.equal(
    selectDebridFile(files, { filename: "Tom & Jerry 1080p.mkv" }, { kind: "torbox" })?.id,
    0
  );
});

test("an extensionless hint matches the main file after every strict hint fails", () => {
  const files = torbox("Movie.2020.1080p/Movie.2020.1080p.mkv", "Movie.2020.1080p/Sample.mkv");
  assert.equal(
    selectDebridFile(files, { filename: "Movie.2020.1080p" }, { kind: "torbox" })?.id,
    0
  );
});

test("a missed hint falls back only when a single video is playable", () => {
  const files = torbox("Show S01E01.mkv", "Show S01E02.mkv");
  assert.equal(selectDebridFile(files, { filename: "Other.mkv" }, { kind: "torbox" }), null);
  assert.equal(selectDebridFile(torbox("Movie.renamed.mkv"), { filename: "Movie.original.mkv" }, { kind: "torbox" })?.id, 0);
  assert.equal(selectDebridFile(torbox("Movie.renamed.mkv", "Sample.mkv"), { filename: "Other.mkv" }, { kind: "torbox" }), null);
  assert.equal(selectDebridFile(torbox("Show S01E01.mkv"), {}, { season: 1, episode: 3, kind: "torbox" }), null);
  assert.equal(selectDebridFile(files, {}, { season: 1, episode: 2, kind: "torbox" })?.id, 1);
});

test("without hints the file index, then the largest file, is used", () => {
  const files = torbox("a.mkv", "b.mkv", "notes.txt");
  assert.equal(selectDebridFile(files, { fileIdx: 0 }, { kind: "torbox" })?.id, 0);
  assert.equal(selectDebridFile(files, {}, { kind: "torbox" })?.id, 1);
});
