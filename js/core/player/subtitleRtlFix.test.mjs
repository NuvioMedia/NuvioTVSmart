import assert from "node:assert/strict";
import test from "node:test";

const {
  analyzeRtlLines,
  containsStrongRtl,
  createRtlProfile,
  createSubtitleRtlSession,
  fixSubtitleRtlCueText,
  fixSubtitleRtlLine,
  fixSubtitleRtlSyncCues,
  fixSubtitleRtlText,
  RTL_REORDER_MODE
} = await import("./subtitleRtlFix.js");

const LRM = "\u200E";
const RLM = "\u200F";
const RLE = "\u202B";
const PDF = "\u202C";
const wrapped = (body) => `${RLE}${RLM}${body}${PDF}`;

test("logical RTL lines are wrapped with RLE+RLM...PDF and never LRM", () => {
  const arabic = fixSubtitleRtlLine("- نحن نتحدث بالعربية");
  assert.equal(arabic, wrapped("- نحن نتحدث بالعربية"));
  assert.equal(arabic.includes(LRM), false);
  assert.equal(fixSubtitleRtlLine("- אנחנו מדברים עברית"), wrapped("- אנחנו מדברים עברית"));
  assert.equal(fixSubtitleRtlLine("Netflix الأصلي"), wrapped("Netflix الأصلي"));
  assert.equal(fixSubtitleRtlLine(arabic), arabic, "idempotent");
});

test("multi-line text keeps LTR lines and legacy RLE normalizes once", () => {
  const first = fixSubtitleRtlText("- שלום\r\nHello\r\n- מה קורה?\r");
  assert.equal(
    first,
    `${wrapped("- שלום")}\r\nHello\r\n${wrapped("- מה קורה?")}\r`
  );
  assert.equal(fixSubtitleRtlText(first), null);
  const legacy = `${RLE}שלום${PDF}`;
  const fixed = fixSubtitleRtlLine(legacy);
  assert.equal(fixed, wrapped("שלום"));
  assert.equal(fixSubtitleRtlLine(fixed), fixed);
});

test("pure LTR, BOM, Arabic digits and punctuation are not strong RTL", () => {
  assert.equal(fixSubtitleRtlText("Hello, world!\n- Second line."), null);
  assert.equal(fixSubtitleRtlLine("Hello, world!"), "Hello, world!");
  assert.equal(containsStrongRtl("\uFEFFHello world"), false);
  assert.equal(fixSubtitleRtlText("\uFEFFHello world"), null);
  assert.equal(containsStrongRtl("١٢٣٤،"), false);
  assert.equal(containsStrongRtl("۲۰۱۹"), false);
  assert.equal(containsStrongRtl("؟؟"), false);
});

test("RTL scripts are recognised and dialogue tracks stay logical", () => {
  const lines = [
    "فارسی: این یک آزمون است.",
    "اردو: یہ ایک امتحان ہے۔",
    "پښتو: دا يوه ازموينه ده.",
    "سۆرانی: ئەمە تاقیکردنەوەیە."
  ];
  lines.forEach((line) => assert.equal(containsStrongRtl(line), true));
  assert.equal(analyzeRtlLines(lines).reorder, RTL_REORDER_MODE.LOGICAL);
  assert.equal(analyzeRtlLines(["ދިވެހި ބަހުގެ ޖުމްލަ"]).reorder, RTL_REORDER_MODE.LOGICAL);
  const profile = analyzeRtlLines(["\uFEFFLine 1", "\uFEFFLine 2"]);
  assert.equal(profile.reorder, RTL_REORDER_MODE.LOGICAL);
  assert.equal(profile.normalizePresentationForms, false);
});

test("cue and sync helpers preserve untouched arrays and session updates", () => {
  const cues = [
    { start: 0, end: 1, text: "Hello" },
    { start: 1, end: 2, text: "- שלום" }
  ];
  const fixed = fixSubtitleRtlSyncCues(cues);
  assert.notEqual(fixed, cues);
  assert.equal(fixed[0], cues[0]);
  assert.equal(fixed[1].text, wrapped("- שלום"));
  const pureLtr = [{ start: 0, end: 1, text: "Hello" }];
  assert.equal(fixSubtitleRtlSyncCues(pureLtr), pureLtr);
  const cue = { text: "مرحبا" };
  assert.equal(fixSubtitleRtlCueText(cue).text, wrapped("مرحبا"));
  const session = createSubtitleRtlSession();
  assert.equal(session.fixCue({ text: "مرحبا" }).text, wrapped("مرحبا"));
  assert.ok(session.sampleCount >= 1);
  session.reset();
  assert.equal(session.sampleCount, 0);
  assert.equal(session.profile.reorder, RTL_REORDER_MODE.LOGICAL);
});

test("fully visual Hebrew and reversed years are detected by the classifier", () => {
  const fullyVisual = analyzeRtlLines(["םולש", "םיִלּג", "םיבר"]);
  // Final-letter-at-word-start evidence flips this track to FULLY_VISUAL.
  assert.equal(fullyVisual.reorder, RTL_REORDER_MODE.FULLY_VISUAL);
  const reversed = analyzeRtlLines(["9002 :םולש", "8002 :םולש", "7002 :םולש"]);
  assert.equal(reversed.reverseAsciiNumbers, true);
});
