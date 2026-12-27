import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildAssSubtitleBody } = require("../services/webos/src/bitmapSubtitles.js")._test;

const INFO = "[Script Info]\nScriptType: v4.00+";
const STYLES = "[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,40";
const EVENTS =
  "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";
const EXTRADATA = "[Aegisub Extradata]\nData: 0,example,etest";
const DIALOGUES = [
  "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,One",
  "Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Two"
].join("\n");

const build = (header) =>
  buildAssSubtitleBody({ type: 0x11, codecId: "S_TEXT/ASS", codecPrivate: Buffer.from(header) }, [
    { timestampMs: 1000, durationMs: 1000, payload: Buffer.from("0,0,Default,,0,0,0,,One") },
    { timestampMs: 3000, durationMs: 1000, payload: Buffer.from("1,0,Default,,0,0,0,,Two") }
  ]);

test("embedded ASS dialogue stays in [Events] when other sections follow it", () => {
  for (const [name, header, expected] of [
    ["last", [INFO, STYLES, EVENTS], [INFO, STYLES, EVENTS, DIALOGUES]],
    ["extradata", [INFO, STYLES, EVENTS, EXTRADATA], [INFO, STYLES, EVENTS, DIALOGUES, EXTRADATA]],
    ["styles after events", [INFO, EVENTS, STYLES], [INFO, EVENTS, DIALOGUES, STYLES]],
    [
      "blank line",
      [INFO, STYLES, EVENTS, "", EXTRADATA],
      [INFO, STYLES, EVENTS, "", DIALOGUES, EXTRADATA]
    ]
  ]) {
    assert.equal(build(header.join("\n")), expected.join("\n") + "\n", name);
    assert.equal(build(header.join("\r\n")), expected.join("\n") + "\n", `${name}, CRLF`);
  }
  // No usable header: the default one still gets the dialogue.
  assert.ok(build("").endsWith(`Effect, Text\n${DIALOGUES}\n`));
});
