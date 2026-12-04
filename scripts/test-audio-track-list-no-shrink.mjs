import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Many audio tracks must overflow the list and scroll. The flex column would
// otherwise shrink every row to its 54px min-height and overlap the three lines.
test("audio track rows keep their full height inside the scrolling list", async () => {
  const css = await readFile("css/components-37.css", "utf8");
  assert.match(
    css,
    /\.player-audio-track-list \.player-dialog-item \{[^}]*flex:\s*0 0 auto;/s,
    "audio track rows must not flex-shrink inside the audio track list"
  );
});
