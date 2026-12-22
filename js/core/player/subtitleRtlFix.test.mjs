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
  assert.equal(first, `${wrapped("- שלום")}\r\nHello\r\n${wrapped("- מה קורה?")}\r`);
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

// Android arabicDisplacedGuillemets_areDetectedAndRepaired_withoutBreakingBalancedOrMultilineQuotes.
test("displaced guillemets, tatweel quotes and tagged lines are repaired, logical ones kept", () => {
  const guillemetOnlyTrack = [
    "ديان»، خطرت لي مجدداً تلك الفكرة»",
    "«ماذا حدث حقاً بين «مارلين مونرو",
    "«العميل الخاص «دايل كوبر",
    "شيلي»، «نورما» جاءت»",
    "وعائلة «كيندي»؟",
    "سطر عادي"
  ];
  const visualProfile = analyzeRtlLines(guillemetOnlyTrack);
  assert.equal(RTL_REORDER_MODE.BOUNDARY_SWAPPED, visualProfile.reorder);

  assert.equal(
    wrapped("«ديان»، خطرت لي مجدداً تلك الفكرة"),
    fixSubtitleRtlLine("ديان»، خطرت لي مجدداً تلك الفكرة»", visualProfile)
  );
  assert.equal(
    wrapped("ماذا حدث حقاً بين «مارلين مونرو»"),
    fixSubtitleRtlLine("«ماذا حدث حقاً بين «مارلين مونرو", visualProfile)
  );
  assert.equal(
    wrapped("العميل الخاص «دايل كوبر»"),
    fixSubtitleRtlLine("«العميل الخاص «دايل كوبر", visualProfile)
  );
  assert.equal(
    wrapped("«شيلي»، «نورما» جاءت"),
    fixSubtitleRtlLine("شيلي»، «نورما» جاءت»", visualProfile)
  );
  assert.equal(
    wrapped("سيد «كوبر»، أنت لم تعرف «لورا بالمر»"),
    fixSubtitleRtlLine("«سيد «كوبر»، أنت لم تعرف «لورا بالمر", visualProfile)
  );
  assert.equal(wrapped("طاب صباحك «بيت»،"), fixSubtitleRtlLine("،«طاب صباحك «بيت", visualProfile));
  assert.equal(wrapped("يا إلهي! «لورا»!"), fixSubtitleRtlLine("!«يا إلهي! «لورا", visualProfile));
  assert.equal(
    wrapped("عن نشاطات «لورا»..."),
    fixSubtitleRtlLine("...«عن نشاطات «لورا", visualProfile)
  );
  assert.equal(
    wrapped('"مركز شرطة «توين بيكس»"'),
    fixSubtitleRtlLine('"«مركز شرطة «توين بيكس"', visualProfile)
  );
  assert.equal(wrapped("«مرحباً»،"), fixSubtitleRtlLine("،«مرحباً»", visualProfile));
  assert.equal(wrapped("وعائلة «كيندي»؟"), fixSubtitleRtlLine("وعائلة «كيندي»؟", visualProfile));

  const dashedProfile = { ...visualProfile, dashesIntact: false };
  assert.equal(
    wrapped("- هذا العميل الخاص «دايل كوبر»"),
    fixSubtitleRtlLine("«هذا العميل الخاص «دايل كوبر -", dashedProfile)
  );
  assert.equal(wrapped("- «أندي»، الصور"), fixSubtitleRtlLine("أندي»، الصور» -", dashedProfile));
  assert.equal(
    wrapped("- «بين»، يا له من كابوس!"),
    fixSubtitleRtlLine("!بين»، يا له من كابوس» -", dashedProfile)
  );

  const numberedProfile = { ...visualProfile, numbersMoved: true };
  assert.equal(wrapped("أمر» 12"), fixSubtitleRtlLine("12 «أمر", numberedProfile));
  assert.equal(wrapped("«كلمة» 12"), fixSubtitleRtlLine("12 «كلمة»", numberedProfile));
  assert.equal(wrapped("«أمر» و«ثان» 12"), fixSubtitleRtlLine("12 «أمر» و«ثان»", numberedProfile));
  assert.equal(wrapped("أمر «ثان»» 12"), fixSubtitleRtlLine("12 «أمر «ثان»", numberedProfile));

  const mixedRunLine = "«أهلاً hello دايل»";
  const mixedRunFixed = fixSubtitleRtlLine(mixedRunLine, visualProfile);
  assert.equal(wrapped("دايل» hello «أهلاً"), mixedRunFixed);

  const unwrappedRepaired = [
    "«ديان»، خطرت لي مجدداً تلك الفكرة",
    "ماذا حدث حقاً بين «مارلين مونرو»",
    "العميل الخاص «دايل كوبر»",
    "«شيلي»، «نورما» جاءت",
    "سيد «كوبر»، أنت لم تعرف «لورا بالمر»",
    "طاب صباحك «بيت»،",
    '"مركز شرطة «توين بيكس»"'
  ];
  for (const line of unwrappedRepaired) {
    assert.equal(wrapped(line), fixSubtitleRtlLine(line, visualProfile));
  }

  assert.equal(
    wrapped("«دونا» كانت معها بالشريط،..."),
    fixSubtitleRtlLine("،دونا» كانت معها بالشريط»...", visualProfile)
  );
  assert.equal(
    wrapped("«دونا» كانت معها بالشريط..."),
    fixSubtitleRtlLine("دونا» كانت معها بالشريط»...", visualProfile)
  );
  assert.equal(wrapped("«دونا»..."), fixSubtitleRtlLine("«دونا»...", visualProfile));
  assert.equal(wrapped("«أودري»، لا--"), fixSubtitleRtlLine("--أودري»، لا»", visualProfile));
  assert.equal(wrapped("- «هانك»، أنا--"), fixSubtitleRtlLine("--هانك»، أنا» -", dashedProfile));
  assert.equal(
    wrapped("- كلا، ليس «بيت»--"),
    fixSubtitleRtlLine("--«كلا، ليس «بيت -", dashedProfile)
  );
  assert.equal(wrapped("«ديان»؟"), fixSubtitleRtlLine("«ديان» ؟", visualProfile));
  assert.equal(wrapped("«ديان؟»"), fixSubtitleRtlLine("«ديان ؟»", visualProfile));
  const intactDashProfile = { ...visualProfile, dashesIntact: true };
  assert.equal(wrapped("- «اقتباس طويل"), fixSubtitleRtlLine("- «اقتباس طويل", intactDashProfile));
  for (const line of [
    "«دونا» كانت معها بالشريط،...",
    "«أودري»، لا--",
    "- «هانك»، أنا--",
    "- كلا، ليس «بيت»--"
  ]) {
    assert.equal(wrapped(line), fixSubtitleRtlLine(line, dashedProfile));
  }
  assert.equal(wrapped("-- سلام --"), fixSubtitleRtlLine("-- سلام --", dashedProfile));
  assert.equal(
    wrapped('بـ"الضابط «برينان»"'),
    fixSubtitleRtlLine('"«بـ"الضابط «برينان', visualProfile)
  );
  assert.equal(
    wrapped('بـ"الضابط «برينان»"'),
    fixSubtitleRtlLine('بـ"الضابط «برينان»"', visualProfile)
  );
  assert.equal(wrapped('قال لي "(جون)"'), fixSubtitleRtlLine('"(قال لي "(جون', visualProfile));
  assert.equal(wrapped('قال لي "(جون)"'), fixSubtitleRtlLine('قال لي "(جون)"', visualProfile));
  assert.equal(wrapped('قال لي "«جون»"'), fixSubtitleRtlLine('"«قال لي "«جون', visualProfile));
  assert.equal(wrapped('قال لي "«جون»"'), fixSubtitleRtlLine('قال لي "«جون»"', visualProfile));
  assert.equal(
    wrapped('لـ"دعوة إلى الحب"'),
    fixSubtitleRtlLine('"لـ"دعوة إلى الحب', visualProfile)
  );
  assert.equal(
    wrapped('لـ"دعوة إلى الحب"'),
    fixSubtitleRtlLine('لـ"دعوة إلى الحب"', visualProfile)
  );

  const padding = Array.from({ length: 60 }, () => "لقد تسببت بمقتل رجل وهناك عواقب لذلك");
  const mixedTrack = [
    "ديان»، خطرت لي مجدداً تلك الفكرة»",
    "«ماذا حدث حقاً بين «مارلين مونرو",
    '"«مركز شرطة «توين بيكس"',
    "«سطر أول من اقتباس طويل",
    ...padding
  ];
  const mixedProfile = analyzeRtlLines(mixedTrack);
  assert.equal(RTL_REORDER_MODE.MIXED_BOUNDARY, mixedProfile.reorder);
  assert.equal(
    wrapped("«ديان»، خطرت لي مجدداً تلك الفكرة"),
    fixSubtitleRtlLine("ديان»، خطرت لي مجدداً تلك الفكرة»", mixedProfile)
  );
  assert.equal(
    wrapped("ماذا حدث حقاً بين «مارلين مونرو»"),
    fixSubtitleRtlLine("«ماذا حدث حقاً بين «مارلين مونرو", mixedProfile)
  );
  assert.equal(
    wrapped('"مركز شرطة «توين بيكس»"'),
    fixSubtitleRtlLine('"«مركز شرطة «توين بيكس"', mixedProfile)
  );
  assert.equal(
    wrapped("«سطر أول من اقتباس طويل"),
    fixSubtitleRtlLine("«سطر أول من اقتباس طويل", mixedProfile)
  );
  assert.equal(
    wrapped('بـ"الضابط «برينان»"'),
    fixSubtitleRtlLine('"«بـ"الضابط «برينان', { ...mixedProfile, quotesIntact: false })
  );

  assert.equal(
    wrapped('"قصائد حب لـ«لورد بايرن»"،'),
    fixSubtitleRtlLine('،"«قصائد حب لـ«لورد بايرن"', visualProfile)
  );
  assert.equal(wrapped("سيد «نايلز»--"), fixSubtitleRtlLine("--«سيد «نايلز", visualProfile));
  assert.equal(wrapped("سيد «نايلز»--"), fixSubtitleRtlLine("سيد «نايلز»--", visualProfile));
  assert.equal(
    wrapped('"قصائد حب لـ«لورد بايرن»"،'),
    fixSubtitleRtlLine('"قصائد حب لـ«لورد بايرن»"،', visualProfile)
  );
  assert.equal(wrapped('"أمي!"،'), fixSubtitleRtlLine('،"!أمي"', visualProfile));
  assert.equal(wrapped('"أمي!"،'), fixSubtitleRtlLine('،"!أمي"', visualProfile));
  assert.equal(
    wrapped("{\\a6}أهلاً، عميل «كوبر»."),
    fixSubtitleRtlLine("{\\a6}.«أهلاً، عميل «كوبر", visualProfile)
  );
  assert.equal(
    wrapped("{\\a6}إن منحتني روحك، أبقيت على حياة «آني»."),
    fixSubtitleRtlLine("{\\a6}.«إن منحتني روحك، أبقيت على حياة «آني", visualProfile)
  );
  assert.equal(wrapped("{\\a6}دعنا نرقص!"), fixSubtitleRtlLine("{\\a6}!دعنا نرقص", visualProfile));
  assert.equal(
    wrapped("{\\a6}من حيث أتينا،"),
    fixSubtitleRtlLine("{\\a6}،من حيث أتينا", visualProfile)
  );
  assert.equal(
    wrapped("{\\a6}ولكن أليست هي تشبه «لورا بالمر» تماماً؟"),
    fixSubtitleRtlLine("{\\a6}ولكن أليست هي تشبه «لورا بالمر» تماماً؟", visualProfile)
  );
  assert.equal(
    wrapped("{\\a6}أهلاً، عميل «كوبر»."),
    fixSubtitleRtlLine("{\\a6}.«أهلاً، عميل «كوبر", mixedProfile)
  );
  const reversedNumProfile = createRtlProfile({
    reorder: RTL_REORDER_MODE.LOGICAL,
    reverseAsciiNumbers: true
  });
  assert.equal(wrapped("{\\a12}في 1960"), fixSubtitleRtlLine("{\\a12}في 0691", reversedNumProfile));
  assert.equal(wrapped("مرحباً}"), fixSubtitleRtlLine("{مرحباً", visualProfile));
  const logicalTrack = [
    "«ديان»، خطرت لي مجدداً تلك الفكرة",
    "ماذا حدث حقاً بين «مارلين مونرو»",
    "«فندق «غريت نورذرن» هنا»",
    "«سطر أول من اقتباس طويل",
    "ونهاية الاقتباس»"
  ];
  const logicalProfile = analyzeRtlLines(logicalTrack);
  assert.equal(RTL_REORDER_MODE.LOGICAL, logicalProfile.reorder);
  for (const line of logicalTrack) {
    assert.equal(wrapped(line), fixSubtitleRtlLine(line, logicalProfile));
  }
});
