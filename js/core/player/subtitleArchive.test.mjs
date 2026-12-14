import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import {
  SubtitleArchiveError,
  SubtitleArchiveReason,
  extractSubtitleArchive,
  subtitleEpisodeTag
} from "./subtitleArchive.js";

async function archive(files) {
  const zip = new JSZip();
  Object.entries(files).forEach(([name, body]) => zip.file(name, body));
  return zip.generateAsync({ type: "uint8array" });
}

function text(entry) {
  return new TextDecoder().decode(entry.bytes);
}

test("a non-archive body is left to the normal subtitle reader", () => {
  assert.equal(extractSubtitleArchive(new TextEncoder().encode("WEBVTT\n\n")), null);
});

test("a single subtitle inside a ZIP is returned", async () => {
  const entry = extractSubtitleArchive(
    await archive({ "Movie.srt": "1\n00:00:01,000 --> 00:00:02,000\nHi\n" })
  );
  assert.equal(entry.name, "Movie.srt");
  assert.match(text(entry), /Hi/);
});

test("a season pack picks the playing episode, not the largest file", async () => {
  const bytes = await archive({
    "Show.S01E01.srt": "x".repeat(500),
    "Show.S01E02.srt": "E02 subtitle",
    "Show.S01E03.srt": "y".repeat(400)
  });
  assert.equal(text(extractSubtitleArchive(bytes, { season: 1, episode: 2 })), "E02 subtitle");
});

test("multi-episode, 1x02 and E02 tags match the playing episode", async () => {
  assert.equal(
    text(
      extractSubtitleArchive(await archive({ "Show.S01E01E02.srt": "double" }), {
        season: 1,
        episode: 2
      })
    ),
    "double"
  );
  assert.equal(
    text(
      extractSubtitleArchive(await archive({ "Show.1x02.srt": "cross" }), { season: 1, episode: 2 })
    ),
    "cross"
  );
  assert.equal(
    text(extractSubtitleArchive(await archive({ "Show.E02.srt": "only" }), { episode: 2 })),
    "only"
  );
  assert.deepEqual(subtitleEpisodeTag("Show.S01E01E02.srt"), {
    season: 1,
    episodes: new Set([1, 2])
  });
});

test("a season pack without the playing episode is a miss, not another episode", async () => {
  const bytes = await archive({ "Show.S01E01.srt": "one", "Show.S01E03.srt": "three" });
  assert.throws(
    () => extractSubtitleArchive(bytes, { season: 1, episode: 2 }),
    (error) =>
      error instanceof SubtitleArchiveError && error.reason === SubtitleArchiveReason.NoSubtitle
  );
});

test("untagged archives keep Android's largest-file rule", async () => {
  assert.equal(
    text(extractSubtitleArchive(await archive({ "a.srt": "small", "b.srt": "largest" }))),
    "largest"
  );
  assert.equal(
    text(
      extractSubtitleArchive(await archive({ "a.srt": "small", "b.srt": "largest" }), {
        season: 1,
        episode: 2
      })
    ),
    "largest"
  );
});

test("RAR and 7z archives are reported as unsupported", () => {
  const rar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
  assert.throws(
    () => extractSubtitleArchive(rar),
    (error) =>
      error instanceof SubtitleArchiveError &&
      error.reason === SubtitleArchiveReason.UnsupportedFormat
  );
});
