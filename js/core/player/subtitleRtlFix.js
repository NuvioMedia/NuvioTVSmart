// Android PlayerSubtitleRtlFix: RTL detection and visual-order repair for
// subtitles rendered in LTR containers (RLE+RLM...PDF wraps every RTL line).

const LRM = "\u200E";
const RLM = "\u200F";
const ALM = "\u061C";
const LRE = "\u202A";
const RLE = "\u202B";
const PDF = "\u202C";
const RLO = "\u202E";
const LRI = "\u2066";
const PDI = "\u2069";
const BOM = "\uFEFF";
const CR = "\r";
const LF = "\n";
const ELLIPSIS = "\u2026";
const TATWEEL = "\u0640";
const MAX_SCAN_LINES = 700;
const SESSION_THRESHOLDS = [1, 3, 8, 20, 60, 150, MAX_SCAN_LINES];
const DASHES = "-\u05BE\u2010\u2011\u2013\u2014\u2015";
const SENTENCE = ".,?!:;\u2026\u05C3\u060C\u061B\u061F\u06D4";

export const RTL_REORDER_MODE = Object.freeze({
  LOGICAL: "LOGICAL",
  MIXED_BOUNDARY: "MIXED_BOUNDARY",
  BOUNDARY_SWAPPED: "BOUNDARY_SWAPPED",
  FULLY_VISUAL: "FULLY_VISUAL"
});

export function createRtlProfile(overrides = {}) {
  return {
    reorder: RTL_REORDER_MODE.LOGICAL,
    numbersMoved: false,
    reverseAsciiNumbers: false,
    dashesIntact: true,
    quotesIntact: true,
    normalizePresentationForms: false,
    ...overrides
  };
}

function isDash(c) {
  return DASHES.indexOf(c) >= 0;
}
function isSentencePunctuation(c) {
  return SENTENCE.indexOf(c) >= 0;
}
function isClosingBracket(c) {
  return c === ")" || c === "]" || c === "}" || c === "\u00BB";
}
function isBoundaryPunctuation(c) {
  return (
    isSentencePunctuation(c) || c === "(" || c === "[" || c === "{" || c === "\u00AB" || isClosingBracket(c)
  );
}
function isQuote(c) {
  return c === '"' || c === "\u05F4" || c === "\u201C" || c === "\u201D";
}
function isApostrophe(c) {
  return c === "'" || c === "\u05F3" || c === "\u2019";
}
function isAsciiDigit(c) {
  return c >= "0" && c <= "9";
}
function isAsciiLetter(c) {
  return (c >= "A" && c <= "Z") || (c >= "a" && c <= "z");
}
function isArabicIndicDigit(c) {
  const code = c.charCodeAt(0);
  return (code >= 0x0660 && code <= 0x0669) || (code >= 0x06f0 && code <= 0x06f9);
}
function isStrongRtlCodePoint(cp) {
  if (cp === 0xfeff) return false;
  return (
    (cp >= 0x05d0 && cp <= 0x05ea) ||
    (cp >= 0x05ef && cp <= 0x05f2) ||
    (cp >= 0xfb1d && cp <= 0xfb4f) ||
    (cp >= 0x0620 && cp <= 0x064a) ||
    (cp >= 0x066e && cp <= 0x066f) ||
    (cp >= 0x0671 && cp <= 0x06d5) ||
    (cp >= 0x06e5 && cp <= 0x06e6) ||
    (cp >= 0x06ee && cp <= 0x06ef) ||
    (cp >= 0x06fa && cp <= 0x06ff) ||
    (cp >= 0x0710 && cp <= 0x072f) ||
    (cp >= 0x074d && cp <= 0x074f) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x0780 && cp <= 0x07b1) ||
    (cp >= 0x07ca && cp <= 0x07ea) ||
    (cp >= 0x0800 && cp <= 0x0815) ||
    (cp >= 0x0840 && cp <= 0x0858) ||
    (cp >= 0x08a0 && cp <= 0x08b4) ||
    (cp >= 0x08b6 && cp <= 0x08c7) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfefc) ||
    (cp >= 0x10800 && cp <= 0x10c4f) ||
    (cp >= 0x10d00 && cp <= 0x10d3f) ||
    (cp >= 0x10e80 && cp <= 0x10fff) ||
    (cp >= 0x1e800 && cp <= 0x1e95f) ||
    (cp >= 0x1ec70 && cp <= 0x1eeff)
  );
}
function isLetterChar(c) {
  if (!c) return false;
  if (isAsciiLetter(c)) return true;
  const cp = c.codePointAt(0);
  return (
    isStrongRtlCodePoint(cp) ||
    (cp >= 0x00c0 && cp <= 0x024f) ||
    (cp >= 0x0370 && cp <= 0x052f) ||
    (cp >= 0x3040 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af)
  );
}
function isLetterOrDigit(c) {
  if (!c) return false;
  if (isAsciiLetter(c) || isAsciiDigit(c)) return true;
  const cp = c.codePointAt(0);
  if (cp >= 0x0660 && cp <= 0x0669) return true;
  if (cp >= 0x06f0 && cp <= 0x06f9) return true;
  if (cp >= 0x0966 && cp <= 0x09ef) return true; // Indic digit blocks approximated
  return isLetterChar(c);
}
function isDigitChar(c) {
  if (!c) return false;
  if (isAsciiDigit(c) || isArabicIndicDigit(c)) return true;
  return isLetterOrDigit(c) && !isLetterChar(c);
}
function isNumberSeparator(c) {
  return ",.:/\u066B\u066C".indexOf(c) >= 0 || isDash(c);
}
function isBidiControl(c) {
  const code = c.charCodeAt(0);
  return (
    c === LRM || c === RLM || c === ALM || c === BOM ||
    (code >= LRE.charCodeAt(0) && code <= RLO.charCodeAt(0)) ||
    (code >= LRI.charCodeAt(0) && code <= PDI.charCodeAt(0))
  );
}
function isBlankOrBidi(c) {
  return /\s/.test(c) || isBidiControl(c);
}
function skipForward(text, from, to, keep) {
  let index = from;
  while (index < to && keep(text[index])) index += 1;
  return index;
}
function skipBack(text, from, floor, keep) {
  let index = from;
  while (index > floor && keep(text[index - 1])) index -= 1;
  return index;
}
function skipNonStrongRtl(text, from, to) {
  let index = from;
  while (index < to) {
    const cp = text.codePointAt(index);
    if (isStrongRtlCodePoint(cp)) return index;
    index += cp > 0xffff ? 2 : 1;
  }
  return to;
}
function contentEnd(line) {
  return line.endsWith(CR) ? line.length - 1 : line.length;
}
function withCr(source, content) {
  return source.endsWith(CR) ? content + CR : content;
}
function stripOuterBidiControls(text) {
  let start = 0;
  let end = text.length;
  while (start < end && isBidiControl(text[start])) start += 1;
  while (end > start && isBidiControl(text[end - 1])) end -= 1;
  return start === 0 && end === text.length ? text : text.slice(start, end);
}
// Subtitle parsers pass legacy {\a6}-style tags through unchanged.
function leadingOverrideTagEnd(line) {
  const tags = line.match(/^(?:\{\\[^{}\r\n]*\})+/);
  return tags ? tags[0].length : 0;
}
function splitLines(text) {
  return String(text ?? "").split("\n");
}

export function containsStrongRtl(text) {
  const value = String(text ?? "");
  let hasHighChar = false;
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) >= 0x0590) {
      hasHighChar = true;
      break;
    }
  }
  if (!hasHighChar) return false;
  let index = 0;
  while (index < value.length) {
    const cp = value.codePointAt(index);
    if (isStrongRtlCodePoint(cp)) return true;
    index += cp > 0xffff ? 2 : 1;
  }
  return false;
}
function isStrongRtlAt(text, index) {
  if (index < 0 || index >= text.length) return false;
  return isStrongRtlCodePoint(text.codePointAt(index));
}
function hasStrongRtl(text, from, to) {
  let index = Math.max(0, from);
  const end = Math.min(text.length, to);
  while (index < end) {
    const cp = text.codePointAt(index);
    if (isStrongRtlCodePoint(cp)) return true;
    index += cp > 0xffff ? 2 : 1;
  }
  return false;
}
function isHebrewLetter(cp) {
  return (cp >= 0x05d0 && cp <= 0x05ea) || (cp >= 0x05f0 && cp <= 0x05f2);
}
function isHebrewFinalLetter(cp) {
  return cp === 0x05da || cp === 0x05dd || cp === 0x05df || cp === 0x05e3 || cp === 0x05e5;
}

// Tatweel counts as a letter but acts as a prefix before an opening quote.
function isInsideWord(line, index) {
  return (
    index > 0 &&
    index + 1 < line.length &&
    isLetterChar(line[index - 1]) &&
    line[index - 1] !== TATWEEL &&
    isLetterChar(line[index + 1]) &&
    line[index + 1] !== TATWEEL
  );
}
function looksLikeOpeningQuote(line, index) {
  if (index + 1 >= line.length) return false;
  if (index > 0 && isLetterOrDigit(line[index - 1]) && line[index - 1] !== TATWEEL) return false;
  const next = skipForward(line, index + 1, line.length, (c) => "!?\u061F\u2026.([{\u00AB".indexOf(c) >= 0);
  return next < line.length && isLetterOrDigit(line[next]) && line[next] !== TATWEEL;
}
function looksLikeClosingQuote(line, index) {
  return index > 0 && !/\s/.test(line[index - 1]);
}

function hebrewFinalLetterStats(line) {
  let atStart = 0;
  let atEnd = 0;
  let index = 0;
  while (index < line.length) {
    const cp = line.codePointAt(index);
    if (isHebrewFinalLetter(cp)) {
      const before = index > 0 ? line.codePointAt(index - 1) : -1;
      const afterIndex = index + (cp > 0xffff ? 2 : 1);
      const after = afterIndex < line.length ? line.codePointAt(afterIndex) : -1;
      const beforeHebrew = before !== -1 && isHebrewLetter(before);
      const afterHebrew = after !== -1 && isHebrewLetter(after);
      if (!beforeHebrew && afterHebrew) atStart += 1;
      if (beforeHebrew && !afterHebrew) atEnd += 1;
    }
    index += cp > 0xffff ? 2 : 1;
  }
  return [atStart, atEnd];
}
function isCommonYear(text) {
  if (!/^\d{4}$/.test(text)) return false;
  const value = Number(text);
  return value >= 1800 && value <= 2099;
}
function asciiYearStats(line) {
  let reversed = 0;
  let normal = 0;
  let index = 0;
  while (index < line.length) {
    if (!isAsciiDigit(line[index])) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < line.length && isAsciiDigit(line[index])) index += 1;
    if (index - start === 4) {
      const text = line.slice(start, index);
      if (isCommonYear(text)) normal += 1;
      else if (isCommonYear(text.split("").reverse().join(""))) reversed += 1;
    }
  }
  return [reversed, normal];
}
function isArabicPresentationForm(cp) {
  return (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfefe);
}
function hasArabicPresentationForm(text) {
  let index = 0;
  while (index < text.length) {
    const cp = text.codePointAt(index);
    if (isArabicPresentationForm(cp)) return true;
    index += cp > 0xffff ? 2 : 1;
  }
  return false;
}
const presentationFormCache = new Map();
function singleCharPresentationReplacement(cp, width) {
  if (presentationFormCache.has(cp)) return presentationFormCache.get(cp);
  const char = String.fromCodePoint(cp);
  const normalized = char.normalize("NFKC");
  const value =
    Array.from(normalized).length === 1 &&
    normalized.length === width &&
    normalized.codePointAt(0) !== cp
      ? normalized
      : "";
  if (presentationFormCache.size >= 256) {
    presentationFormCache.delete(presentationFormCache.keys().next().value);
  }
  presentationFormCache.set(cp, value);
  return value;
}
function normalizeArabicPresentationForms(text) {
  let output = "";
  let copied = 0;
  let index = 0;
  let changed = false;
  while (index < text.length) {
    const cp = text.codePointAt(index);
    const width = cp > 0xffff ? 2 : 1;
    if (isArabicPresentationForm(cp)) {
      const replacement = singleCharPresentationReplacement(cp, width);
      if (replacement) {
        output += text.slice(copied, index) + replacement;
        copied = index + width;
        changed = true;
      }
    }
    index += width;
  }
  if (!changed) return text;
  return output + text.slice(copied);
}

function leadingNumberEnd(line) {
  const start = skipForward(line, 0, line.length, (c) => !isLetterOrDigit(c));
  let index = start;
  while (
    index < line.length &&
    (isDigitChar(line[index]) ||
      (isNumberSeparator(line[index]) &&
        index > start &&
        index + 1 < line.length &&
        isDigitChar(line[index + 1])))
  ) {
    index += 1;
  }
  return index > start ? index : -1;
}
function isPhoneLikeNumber(line) {
  const start = skipForward(line, 0, line.length, (c) => !isLetterOrDigit(c));
  const end = leadingNumberEnd(line);
  if (end === -1) return false;
  let hasDash = false;
  for (let index = start; index < end; index += 1) {
    if (isDash(line[index])) hasDash = true;
  }
  return hasDash && end < line.length && isDash(line[end]);
}
function startsWithHyphenatedNumber(line) {
  const end = leadingNumberEnd(line);
  return end !== -1 && end + 1 < line.length && isDash(line[end]) && isStrongRtlAt(line, end + 1);
}
function startsWithSentencePunctuation(line) {
  const end = contentEnd(line);
  const index = skipForward(line, 0, end, isBlankOrBidi);
  if (index >= end) return false;
  const c = line[index];
  if (!isSentencePunctuation(c)) return false;
  if (c === ELLIPSIS || (c === "." && index + 1 < end && line[index + 1] === ".")) return false;
  const after = skipForward(line, index + 1, end, (ch) => isSentencePunctuation(ch) || isBlankOrBidi(ch));
  return after < end && hasStrongRtl(line, after, end);
}
function endsWithLrmNumber(line) {
  const end = skipBack(line, contentEnd(line), 0, (c) => /\s/.test(c) || c === RLM || c === ALM);
  const start = skipBack(line, end, 0, (c) => isDigitChar(c) || isNumberSeparator(c));
  if (!(start < end && start > 0 && line[start - 1] === LRM)) return false;
  for (let index = start; index < end; index += 1) {
    if (isDigitChar(line[index])) return true;
  }
  return false;
}
function startsWithUnmatchedClosingBracket(line) {
  const end = contentEnd(line);
  const index = skipForward(line, 0, end, isBlankOrBidi);
  return index < end && isClosingBracket(line[index]) && hasStrongRtl(line, index + 1, end);
}
function isReversedBracketPair(line, open, close) {
  let openCount = 0;
  let closeCount = 0;
  let normalDepth = 0;
  let normalWentNegative = false;
  let swappedDepth = 0;
  const end = contentEnd(line);
  for (let index = 0; index < end; index += 1) {
    const c = line[index];
    if (c === open) {
      openCount += 1;
      normalDepth += 1;
      swappedDepth -= 1;
      if (swappedDepth < 0) return false;
    } else if (c === close) {
      closeCount += 1;
      normalDepth -= 1;
      if (normalDepth < 0) normalWentNegative = true;
      swappedDepth += 1;
    }
  }
  return openCount > 0 && openCount === closeCount && normalWentNegative && swappedDepth === 0;
}
function hasReversedBracketPair(line) {
  return (
    isReversedBracketPair(line, "(", ")") ||
    isReversedBracketPair(line, "[", "]") ||
    isReversedBracketPair(line, "{", "}") ||
    isReversedBracketPair(line, "\u00AB", "\u00BB")
  );
}
function trailingDisplacedOpeningBracket(line) {
  const end = contentEnd(line);
  const suffixEnd = skipBack(line, end, 0, isBlankOrBidi);
  let last = suffixEnd - 1;
  if (last <= 0) return null;
  let open = { ")": "(", "]": "[", "}": "{", "\u00BB": "\u00AB" }[line[last]];
  if (!open) {
    const ellipsisStart = trailingEllipsisStart(line, suffixEnd);
    if (ellipsisStart === suffixEnd) return null;
    last = skipBack(line, ellipsisStart, 0, isBlankOrBidi) - 1;
    if (last <= 0 || line[last] !== "\u00BB") return null;
    open = "\u00AB";
  }
  const close = line[last];
  let openers = 0;
  let unmatched = 0;
  for (let index = 0; index < last; index += 1) {
    if (line[index] === open) openers += 1;
    else if (line[index] === close) {
      if (openers > 0) openers -= 1;
      else unmatched += 1;
    }
  }
  return unmatched > 0 && openers === 0 ? [last, open] : null;
}
function trailingEllipsisStart(line, end) {
  if (end <= 0) return end;
  if (line[end - 1] === ELLIPSIS) return skipBack(line, end, 0, (c) => c === ELLIPSIS);
  const dotsStart = skipBack(line, end, 0, (c) => c === ".");
  return end - dotsStart >= 2 ? dotsStart : end;
}
function hasDoubleCloserBracket(line) {
  return trailingDisplacedOpeningBracket(line) != null;
}
function hasDoubleOpenerBracketOf(line, end, open, close, skipQuotes) {
  const runEnd = skipForward(
    line,
    0,
    end,
    (c) => isBoundaryPunctuation(c) || isBlankOrBidi(c) || (skipQuotes && isQuote(c))
  );
  let hasOpen = false;
  for (let index = 0; index < runEnd; index += 1) if (line[index] === open) hasOpen = true;
  if (!hasOpen) return false;
  let openers = 0;
  let unmatched = 0;
  for (let index = 0; index < end; index += 1) {
    if (line[index] === open && index >= runEnd) openers += 1;
    else if (line[index] === close) {
      if (openers > 0) openers -= 1;
      else unmatched += 1;
    }
  }
  return unmatched === 0 && openers > 0;
}
function hasDoubleOpenerBracket(line) {
  const end = contentEnd(line);
  const skipQuotes = leadingQuoteIsDisplacedClosing(line);
  return (
    hasDoubleOpenerBracketOf(line, end, "(", ")", skipQuotes) ||
    hasDoubleOpenerBracketOf(line, end, "[", "]", skipQuotes) ||
    hasDoubleOpenerBracketOf(line, end, "{", "}", skipQuotes) ||
    hasDoubleOpenerBracketOf(line, end, "\u00AB", "\u00BB", skipQuotes)
  );
}
function quoteBalance(line, end, skip) {
  let count = 0;
  let unmatched = 0;
  let openers = 0;
  for (let index = 0; index < end; index += 1) {
    if (index === skip || !isQuote(line[index]) || isInsideWord(line, index)) continue;
    count += 1;
    if (looksLikeOpeningQuote(line, index)) openers += 1;
    else if (looksLikeClosingQuote(line, index)) {
      if (openers > 0) openers -= 1;
      else unmatched += 1;
    }
  }
  return { count, unmatchedClosers: unmatched, unclosedOpeners: openers };
}
function hasDisplacedPairedEdgeQuote(line) {
  const end = contentEnd(line);
  const first = skipForward(line, 0, end, (c) => isBoundaryPunctuation(c) || isBlankOrBidi(c));
  if (first < end && isQuote(line[first]) && !isInsideWord(line, first)) {
    const others = quoteBalance(line, end, first);
    if (others.unclosedOpeners > 0 && others.unmatchedClosers === 0) return true;
  }
  const last = end - 1;
  if (last > 0 && isQuote(line[last]) && !isInsideWord(line, last)) {
    const others = quoteBalance(line, last, -1);
    if (others.unmatchedClosers > 0 && others.unclosedOpeners === 0) return true;
  }
  return false;
}
function hasDisplacedTrailingDash(line) {
  const end = contentEnd(line);
  const first = skipForward(line, 0, end, isBlankOrBidi);
  const last = skipBack(line, end, first, isBlankOrBidi) - 1;
  if (last <= first || !isDash(line[last]) || isDash(line[first])) return false;
  if (last > first && isDash(line[last - 1])) return false;
  return true;
}
function hasSpacedTrailingHyphen(line) {
  const end = contentEnd(line);
  const first = skipForward(line, 0, end, isBlankOrBidi);
  const last = skipBack(line, end, first, isBlankOrBidi) - 1;
  return last > first + 1 && line[last] === "-" && /\s/.test(line[last - 1]) && !isDash(line[first]);
}
function singleEdgeQuoteKind(line) {
  const end = contentEnd(line);
  const quotes = [];
  for (let index = 0; index < end; index += 1) {
    if (isQuote(line[index]) && !isInsideWord(line, index)) quotes.push(index);
  }
  if (quotes.length !== 1) return 0;
  if (looksLikeOpeningQuote(line, quotes[0])) return 1;
  if (looksLikeClosingQuote(line, quotes[0])) return -1;
  return 0;
}
function balancedOuterQuoteInner(line) {
  const end = contentEnd(line);
  if (end < 3 || !isQuote(line[0]) || !isQuote(line[end - 1])) return null;
  if (isInsideWord(line, end - 1) || quoteBalance(line, end - 1, 0).count !== 0) return null;
  return line.slice(1, end - 1);
}
function isBoundarySwapTelltale(line) {
  if (
    startsWithSentencePunctuation(line) ||
    endsWithLrmNumber(line) ||
    startsWithUnmatchedClosingBracket(line) ||
    startsWithHyphenatedNumber(line) ||
    hasReversedBracketPair(line) ||
    hasDoubleOpenerBracket(line) ||
    hasDoubleCloserBracket(line) ||
    hasDisplacedPairedEdgeQuote(line)
  ) {
    return true;
  }
  const inner = balancedOuterQuoteInner(line);
  return inner != null && isBoundarySwapTelltale(inner);
}

function isDialogueLine(line) {
  const end = contentEnd(line);
  const dash = skipForward(line, 0, end, isBlankOrBidi);
  if (dash + 1 >= end || !isDash(line[dash])) return false;
  const next = skipForward(line, dash + 1, end, isBlankOrBidi);
  if (next >= end) return false;
  const last = skipBack(line, end, next + 1, isBlankOrBidi) - 1;
  const c = line[next];
  const startsWithText =
    isLetterOrDigit(c) ||
    isQuote(c) ||
    isApostrophe(c) ||
    c === "(" ||
    c === "[" ||
    c === "\u00AB" ||
    c === ELLIPSIS ||
    (c === "." && next + 1 < end && line[next + 1] === ".");
  return startsWithText && !isDash(line[last]);
}
function isMultiLineQuoteEdge(line) {
  const end = contentEnd(line);
  const first = skipForward(line, 0, end, isBlankOrBidi);
  const last = skipBack(line, end, first + 1, isBlankOrBidi) - 1;
  if (first >= last) return false;
  const quotes = [];
  for (let index = first; index <= last; index += 1) {
    if (isQuote(line[index]) && !isInsideWord(line, index)) quotes.push(index);
  }
  if (quotes.length !== 1) return false;
  if (quotes[0] === first) {
    return (isLetterOrDigit(line[first + 1]) || line[first + 1] === "(") && !isDash(line[last]);
  }
  if (quotes[0] === last) {
    return !isSentencePunctuation(line[first]) && !isDash(line[first]);
  }
  return false;
}

export function analyzeRtlLines(lines) {
  let totalRtl = 0;
  let telltale = 0;
  let hyphenatedNumberLines = 0;
  let leadingDialogueDashLines = 0;
  let displacedTrailingDashLines = 0;
  let finalAtWordStart = 0;
  let finalAtWordEnd = 0;
  let reversedYears = 0;
  let normalYears = 0;
  let presentationFormLines = 0;
  let openingQuotes = 0;
  let closingQuotes = 0;
  for (const rawLine of lines) {
    if (totalRtl >= MAX_SCAN_LINES) break;
    const untrimmed = stripOuterBidiControls(String(rawLine ?? ""));
    const line = untrimmed.slice(leadingOverrideTagEnd(untrimmed));
    if (!containsStrongRtl(line)) continue;
    totalRtl += 1;
    if (isBoundarySwapTelltale(line)) telltale += 1;
    if (startsWithHyphenatedNumber(line)) hyphenatedNumberLines += 1;
    if (isDialogueLine(line)) leadingDialogueDashLines += 1;
    if (hasDisplacedTrailingDash(line)) displacedTrailingDashLines += 1;
    const [startStats, endStats] = hebrewFinalLetterStats(line);
    finalAtWordStart += startStats;
    finalAtWordEnd += endStats;
    const [rev, normal] = asciiYearStats(line);
    reversedYears += rev;
    normalYears += normal;
    if (hasArabicPresentationForm(line)) presentationFormLines += 1;
    const quoteSide = singleEdgeQuoteKind(line);
    if (quoteSide > 0) openingQuotes += 1;
    else if (quoteSide < 0) closingQuotes += 1;
  }
  if (totalRtl === 0) return createRtlProfile();
  const quotesBalanced =
    Math.abs(openingQuotes - closingQuotes) <= Math.max(2, Math.trunc((openingQuotes + closingQuotes) / 5));
  const trailingDashesDominate =
    displacedTrailingDashLines >= 2 && displacedTrailingDashLines > leadingDialogueDashLines;
  const skewedQuoteCount = !quotesBalanced ? Math.abs(openingQuotes - closingQuotes) : 0;
  const effectiveTelltale =
    telltale +
    (trailingDashesDominate ? displacedTrailingDashLines : 0) +
    (skewedQuoteCount >= 3 ? skewedQuoteCount : 0);
  const fullyVisual =
    finalAtWordStart >= 3 &&
    finalAtWordStart > finalAtWordEnd * 3 &&
    finalAtWordStart * 100 >= totalRtl * 8;
  let reorder;
  if (fullyVisual) reorder = RTL_REORDER_MODE.FULLY_VISUAL;
  else if (effectiveTelltale >= 3 && effectiveTelltale * 5 >= totalRtl) reorder = RTL_REORDER_MODE.BOUNDARY_SWAPPED;
  else if (
    effectiveTelltale >= 2 &&
    (effectiveTelltale * 100 >= totalRtl * 4 || totalRtl <= 15)
  )
    reorder = RTL_REORDER_MODE.MIXED_BOUNDARY;
  else if (effectiveTelltale >= 5 && effectiveTelltale * 100 >= totalRtl) reorder = RTL_REORDER_MODE.MIXED_BOUNDARY;
  else reorder = RTL_REORDER_MODE.LOGICAL;
  const swapped =
    reorder === RTL_REORDER_MODE.BOUNDARY_SWAPPED || reorder === RTL_REORDER_MODE.MIXED_BOUNDARY;
  const dashesIntact = swapped ? !trailingDashesDominate : true;
  const quotesIntact =
    reorder === RTL_REORDER_MODE.MIXED_BOUNDARY
      ? quotesBalanced
      : reorder === RTL_REORDER_MODE.BOUNDARY_SWAPPED
        ? false
        : true;
  const reverseAsciiNumbers =
    (reversedYears >= 3 && reversedYears > normalYears * 2) ||
    (fullyVisual && reversedYears >= 1 && normalYears === 0);
  const normalizePresentationForms =
    presentationFormLines >= 2 && presentationFormLines * 100 >= totalRtl * 10;
  return createRtlProfile({
    reorder,
    numbersMoved: swapped && hyphenatedNumberLines > 0,
    reverseAsciiNumbers,
    dashesIntact,
    quotesIntact,
    normalizePresentationForms
  });
}

function fixReversedBracketPairs(line) {
  const pairs = [];
  if (isReversedBracketPair(line, "(", ")")) pairs.push(["(", ")"]);
  if (isReversedBracketPair(line, "[", "]")) pairs.push(["[", "]"]);
  if (isReversedBracketPair(line, "{", "}")) pairs.push(["{", "}"]);
  if (isReversedBracketPair(line, "\u00AB", "\u00BB")) pairs.push(["\u00AB", "\u00BB"]);
  if (!pairs.length) return line;
  const map = new Map();
  pairs.forEach(([open, close]) => {
    map.set(open, close);
    map.set(close, open);
  });
  const end = contentEnd(line);
  let output = "";
  for (let index = 0; index < end; index += 1) {
    output += map.get(line[index]) || line[index];
  }
  if (end < line.length) output += line.slice(end);
  return output;
}

function spacedNumberEnd(text, start, groupEnd) {
  const length = groupEnd - start;
  for (let index = start; index < groupEnd; index += 1) {
    if (!isAsciiDigit(text[index])) return null;
  }
  let maxAfter;
  let minAfter;
  if (length === 3 && text.startsWith(", ", groupEnd)) {
    maxAfter = 3;
    minAfter = 1;
  } else if (length === 2 && text.startsWith(" :", groupEnd)) {
    maxAfter = 2;
    minAfter = 2;
  } else return null;
  const digitsStart = groupEnd + 2;
  const digitsEnd = skipForward(text, digitsStart, text.length, isAsciiDigit);
  const count = digitsEnd - digitsStart;
  return count >= minAfter && count <= maxAfter ? digitsEnd : null;
}
function reverseAsciiNumbers(text) {
  let output = "";
  let copied = 0;
  let index = 0;
  while (index < text.length) {
    if (!isAsciiDigit(text[index])) {
      index += 1;
      continue;
    }
    const start = index;
    index += 1;
    while (
      index < text.length &&
      (isAsciiDigit(text[index]) ||
        (isNumberSeparator(text[index]) && isAsciiDigit(text[index + 1])))
    ) {
      index += 1;
    }
    const end = spacedNumberEnd(text, start, index) ?? index;
    index = end;
    if (end - start < 2) continue;
    const original = text.slice(start, end).split(" ").join("");
    const reversed = original.split("").reverse().join("");
    if (reversed === original) continue;
    output += text.slice(copied, start) + reversed;
    copied = end;
  }
  return copied === 0 ? text : output + text.slice(copied);
}
function removeSpaceBeforePunctuation(text) {
  let output = "";
  let copied = 0;
  let index = 0;
  while (index < text.length) {
    if (!/\s/.test(text[index])) {
      index += 1;
      continue;
    }
    const spaceStart = index;
    index = skipForward(text, index, text.length, (c) => /\s/.test(c));
    const punctuationEnd = skipForward(
      text,
      index,
      text.length,
      (c) => isSentencePunctuation(c) && c !== ":" && c !== ";"
    );
    if (punctuationEnd === index || spaceStart === 0) continue;
    const before = text[spaceStart - 1];
    const beforeOk =
      isLetterOrDigit(before) ||
      isQuote(before) ||
      isApostrophe(before) ||
      before === ")" ||
      before === "]" ||
      before === "\u00BB" ||
      (isSentencePunctuation(before) && before !== ":" && before !== ";");
    if (!beforeOk) continue;
    if (punctuationEnd < text.length) {
      const after = text[punctuationEnd];
      const afterOk =
        /\s/.test(after) ||
        isQuote(after) ||
        isApostrophe(after) ||
        after === ")" ||
        after === "]" ||
        after === "\u00BB" ||
        isDash(after);
      if (!afterOk) continue;
    }
    output += text.slice(copied, spaceStart);
    copied = index;
    index = punctuationEnd;
  }
  return copied === 0 ? text : output + text.slice(copied);
}
function isNumberCharBefore(line, index, end) {
  const c = line[index - 1];
  return (
    isDigitChar(c) ||
    (isNumberSeparator(c) &&
      index < end &&
      isDigitChar(line[index]) &&
      index >= 2 &&
      isDigitChar(line[index - 2]))
  );
}
function restoreLeadingNumber(line, numbersMoved) {
  const end = contentEnd(line);
  let numberStart = end;
  while (numberStart > 0 && isNumberCharBefore(line, numberStart, end)) numberStart -= 1;
  if (numberStart === end || numberStart === 0 || line[numberStart - 1] !== LRM) return null;
  const bodyEnd = skipBack(line, numberStart - 1, 0, isBlankOrBidi);
  if (bodyEnd === 0) return null;
  const body = applyBoundaryRules(line.slice(0, bodyEnd), numbersMoved);
  return withCr(line, line.slice(numberStart, end) + " " + body);
}
function displacedOpeningQuoteIndex(line) {
  const end = contentEnd(line);
  const index = end - 1;
  if (index <= 0 || !isQuote(line[index]) || isInsideWord(line, index)) return -1;
  const others = quoteBalance(line, index, -1);
  return others.count === 0 || (others.unmatchedClosers > 0 && others.unclosedOpeners === 0)
    ? index
    : -1;
}
function restoreLeadingQuote(line, numbersMoved) {
  const quoteIndex = displacedOpeningQuoteIndex(line);
  if (quoteIndex < 0) return null;
  const body = applyBoundaryRules(line.slice(0, quoteIndex), numbersMoved);
  return withCr(line, line.slice(quoteIndex, quoteIndex + 1) + body);
}
function restoreTrailingDisplacedOpeningBracket(line, numbersMoved) {
  const trailing = trailingDisplacedOpeningBracket(line);
  if (!trailing) return null;
  const [closeIndex, openChar] = trailing;
  const suffixEnd = skipBack(line, contentEnd(line), closeIndex + 1, isBlankOrBidi);
  const body = applyBoundaryRules(line.slice(0, closeIndex), numbersMoved);
  return withCr(line, openChar + body + line.slice(closeIndex + 1, suffixEnd));
}
function hasDashAtBothEnds(line) {
  const start = skipForward(line, 0, line.length, isBlankOrBidi);
  const end = skipBack(line, line.length, start, isBlankOrBidi) - 1;
  return start < end && isDash(line[start]) && isDash(line[end]);
}
function swapDashWithFollowingPunctuation(line) {
  const end = contentEnd(line);
  const dash = skipForward(line, 0, end, isBlankOrBidi);
  if (dash >= end || !isDash(line[dash])) return line;
  const punctuationStart = skipForward(line, dash + 1, end, (c) => /\s/.test(c));
  let apostrophes = 0;
  for (let index = 0; index < end; index += 1) {
    if (isApostrophe(line[index]) && !isInsideWord(line, index)) apostrophes += 1;
  }
  const loneApostrophe = apostrophes === 1;
  const punctuationEnd = skipForward(
    line,
    punctuationStart,
    end,
    (c) => isSentencePunctuation(c) || (loneApostrophe && isApostrophe(c))
  );
  if (punctuationEnd === punctuationStart) return line;
  return (
    line.slice(0, dash) +
    line.slice(punctuationStart, punctuationEnd) +
    line.slice(dash + 1, punctuationStart) +
    line.slice(dash, dash + 1) +
    line.slice(punctuationEnd, line.length)
  );
}
function moveLeadingTokensToEnd(line, runEnd, body, movable, movableQuote, mirroredOpen) {
  const spaceStart = skipBack(line, runEnd, 0, (c) => /\s/.test(c));
  let output = body;
  for (let index = runEnd - 1; index >= 0; index -= 1) {
    const c = line[index];
    const mirrored = mirroredOpen(c);
    if (movableQuote(c)) output += c;
    else if (mirrored != null) output += mirrored;
  }
  output += line.slice(spaceStart, runEnd);
  for (let index = 0; index < runEnd; index += 1) {
    const c = line[index];
    if (mirroredOpen(c) == null && movable(c) && !movableQuote(c)) output += c;
  }
  return withCr(line, output);
}
function leadingOpenBracketIsDisplacedClosing(line, end, open, close, skipQuotes = false) {
  const runEnd = skipForward(
    line,
    0,
    end,
    (c) => isBoundaryPunctuation(c) || isBlankOrBidi(c) || (skipQuotes && isQuote(c))
  );
  let hasOpen = false;
  for (let index = 0; index < runEnd; index += 1) if (line[index] === open) hasOpen = true;
  if (!hasOpen) return false;
  let openers = 0;
  let unmatched = 0;
  for (let index = 0; index < end; index += 1) {
    if (line[index] === open && index >= runEnd) openers += 1;
    else if (line[index] === close) {
      if (openers > 0) openers -= 1;
      else unmatched += 1;
    }
  }
  let restHasBrackets = false;
  for (let index = runEnd; index < end; index += 1) {
    if (line[index] === open || line[index] === close) restHasBrackets = true;
  }
  return unmatched === 0 && (openers > 0 || !restHasBrackets);
}
function leadingQuoteIsDisplacedClosing(line) {
  const end = contentEnd(line);
  const index = skipForward(line, 0, end, (c) => isBoundaryPunctuation(c) || isBlankOrBidi(c));
  if (index >= end || isInsideWord(line, index)) return false;
  if (isApostrophe(line[index])) {
    let count = 0;
    for (let i = 0; i < end; i += 1) {
      if (isApostrophe(line[i]) && !isInsideWord(line, i)) count += 1;
    }
    return count === 1;
  }
  if (!isQuote(line[index])) return false;
  const others = quoteBalance(line, end, index);
  return others.count === 0 || (others.unclosedOpeners > 0 && others.unmatchedClosers === 0);
}
function moveLeadingPunctuationToEnd(
  line,
  { allowDash = false, allowLeadingGuillemet = true, numbersMoved = false } = {}
) {
  const end = contentEnd(line);
  if (end === 0) return line;
  const quotesMovable = leadingQuoteIsDisplacedClosing(line);
  const parenMovable = leadingOpenBracketIsDisplacedClosing(line, end, "(", ")", quotesMovable);
  const squareMovable = leadingOpenBracketIsDisplacedClosing(line, end, "[", "]", quotesMovable);
  const curlyMovable = leadingOpenBracketIsDisplacedClosing(line, end, "{", "}", quotesMovable);
  const guillemetMovable =
    allowLeadingGuillemet &&
    leadingOpenBracketIsDisplacedClosing(line, end, "\u00AB", "\u00BB", quotesMovable);
  const movableQuote = (c) => quotesMovable && (isQuote(c) || isApostrophe(c));
  const mirroredOpen = (c) => {
    if (c === "(" && parenMovable) return ")";
    if (c === "[" && squareMovable) return "]";
    if (c === "{" && curlyMovable) return "}";
    if (c === "\u00AB" && guillemetMovable) return "\u00BB";
    return null;
  };
  const movable = (c) => {
    if (c === "(") return parenMovable;
    if (c === "[") return squareMovable;
    if (c === "{") return curlyMovable;
    if (c === "\u00AB") return guillemetMovable;
    if (allowDash && isDash(c)) return true;
    return isBoundaryPunctuation(c) || movableQuote(c);
  };
  let runEnd = 0;
  let hasPunctuation = false;
  while (runEnd < end) {
    const c = line[runEnd];
    if (movable(c)) hasPunctuation = true;
    else if (!isBlankOrBidi(c)) break;
    runEnd += 1;
  }
  if (!hasPunctuation || runEnd >= end) return line;
  const body = line.slice(runEnd, end);
  const repairedBody = allowLeadingGuillemet ? repairOuterQuotePair(body, numbersMoved) : null;
  return moveLeadingTokensToEnd(line, runEnd, repairedBody ?? body, movable, movableQuote, mirroredOpen);
}
function repairOuterQuotePair(line, numbersMoved) {
  const inner = balancedOuterQuoteInner(line);
  if (inner == null) return null;
  const repaired = applyBoundaryRules(inner, numbersMoved);
  if (repaired === inner) return null;
  const end = contentEnd(line);
  return withCr(line, line.slice(0, 1) + repaired + line.slice(end - 1));
}
function moveTrailingDashToFront(line, numbersMoved) {
  const end = contentEnd(line);
  if (end <= 1 || !isDash(line[end - 1]) || isDash(line[0]) || isDash(line[end - 2])) return null;
  const dash = end - 1;
  const bodyEnd = skipBack(line, dash, 0, (c) => /\s/.test(c));
  const bodyStart = bodyEnd < dash ? skipForward(line, 0, bodyEnd, (c) => /\s/.test(c)) : 0;
  const body = line.slice(bodyStart, bodyEnd);
  return withCr(line, line[dash] + line.slice(bodyEnd, dash) + repairDashBody(body, numbersMoved, true));
}
function keepLeadingDashAndMovePunctuation(line, numbersMoved) {
  const end = contentEnd(line);
  const dash = skipForward(line, 0, end, isBlankOrBidi);
  if (dash >= end || !isDash(line[dash]) || hasDashAtBothEnds(line)) return null;
  const bodyStart = skipForward(line, dash + 1, end, (c) => /\s/.test(c));
  if (bodyStart >= end) return null;
  const body = line.slice(bodyStart, end);
  const fixedBody = repairDashBody(body, numbersMoved, false);
  if (fixedBody === body) return null;
  return withCr(line, line.slice(0, bodyStart) + fixedBody);
}
function repairDashBody(body, numbersMoved, allowDash) {
  return (
    repairOuterQuotePair(body, numbersMoved) ??
    restoreTrailingDisplacedOpeningBracket(body, numbersMoved) ??
    moveLeadingPunctuationToEnd(body, { allowDash, numbersMoved })
  );
}
function repairPunctuation(line, numbersMoved) {
  let source = line;
  if (hasDashAtBothEnds(line)) {
    source = swapDashWithFollowingPunctuation(line);
    if (source === line) return swapAsymmetricEdgeDashes(line, numbersMoved) ?? line;
  }
  return (
    moveTrailingDashToFront(source, numbersMoved) ??
    keepLeadingDashAndMovePunctuation(source, numbersMoved) ??
    moveLeadingPunctuationToEnd(source, { numbersMoved })
  );
}
function swapAsymmetricEdgeDashes(line, numbersMoved) {
  const space = (c) => /\s/.test(c);
  const end = contentEnd(line);
  const leadStart = skipForward(line, 0, end, isBlankOrBidi);
  const leadEnd = skipForward(line, leadStart, end, isDash);
  const trailEnd = skipBack(line, end, leadEnd, isBlankOrBidi);
  const trailStart = skipBack(line, trailEnd, leadEnd, isDash);
  if (leadEnd - leadStart < 2 || trailEnd - trailStart !== 1) return null;
  const bodyStart = skipForward(line, leadEnd, trailStart, space);
  const bodyEnd = skipBack(line, trailStart, bodyStart, space);
  if (bodyStart >= bodyEnd) return null;
  return withCr(
    line,
    line.slice(trailStart, trailEnd) +
      line.slice(bodyEnd, trailStart) +
      repairDashBody(line.slice(bodyStart, bodyEnd), numbersMoved, false) +
      line.slice(leadEnd, bodyStart) +
      line.slice(leadStart, leadEnd)
  );
}
function restoreDoubleDash(line, numbersMoved) {
  const end = contentEnd(line);
  if (end < 3 || !isDash(line[0])) return null;
  const second = skipForward(line, 1, end, isBlankOrBidi);
  if (second >= end || !isDash(line[second]) || hasDashAtBothEnds(line)) return null;
  if (second === 1) {
    const dashEnd = skipForward(line, 0, end, isDash);
    if (dashEnd >= end) return null;
    const body = repairDashBody(line.slice(dashEnd, end), numbersMoved, false);
    return withCr(line, body + line.slice(0, dashEnd));
  }
  return withCr(line, line.slice(second, end) + " " + line[0]);
}
function hasMatchingCloser(line, openIndex, end, open, close) {
  let depth = 0;
  for (let index = openIndex; index < end; index += 1) {
    if (line[index] === open) depth += 1;
    else if (line[index] === close) {
      depth -= 1;
      if (depth === 0) return true;
    }
  }
  return false;
}
function moveLeadingRunToEnd(line) {
  const end = contentEnd(line);
  let runEnd = 0;
  while (runEnd < end) {
    const c = line[runEnd];
    const inRun =
      isBoundaryPunctuation(c) ||
      isDash(c) ||
      isDigitChar(c) ||
      isBlankOrBidi(c) ||
      c === "\u066B" ||
      c === "\u066C";
    if (!inRun) break;
    if (c === "\u00AB" && hasMatchingCloser(line, runEnd, end, "\u00AB", "\u00BB")) break;
    runEnd += 1;
  }
  if (runEnd === 0 || runEnd >= end) return line;
  const chunks = [];
  let index = 0;
  while (index < runEnd) {
    const c = line[index];
    if (isBidiControl(c)) {
      index += 1;
    } else if (isDigitChar(c)) {
      const start = index;
      index += 1;
      while (
        index < runEnd &&
        (isDigitChar(line[index]) ||
          (isNumberSeparator(line[index]) && index + 1 < runEnd && isDigitChar(line[index + 1])))
      ) {
        index += 1;
      }
      chunks.push({ start, end: index });
    } else {
      chunks.push({ start: index, end: index + 1 });
      index += 1;
    }
  }
  if (!chunks.length) return line;
  let output = line.slice(runEnd, end);
  for (let chunkIndex = chunks.length - 1; chunkIndex >= 0; chunkIndex -= 1) {
    const chunk = chunks[chunkIndex];
    const c = line[chunk.start];
    if (chunk.end > chunk.start + 1) output += line.slice(chunk.start, chunk.end);
    else if (c === "(") output += ")";
    else if (c === ")") output += "(";
    else if (c === "\u00AB") output += "\u00BB";
    else if (c === "\u00BB") output += "\u00AB";
    else output += c;
  }
  return withCr(line, output);
}
function restoreLeadingRun(line) {
  const end = contentEnd(line);
  const edge = (c) => /\s/.test(c) || isDash(c) || isBidiControl(c);
  const coreStart = skipForward(line, 0, end, edge);
  const coreEnd = skipBack(line, end, coreStart, edge);
  if (coreStart === coreEnd || isDigitChar(line[coreEnd - 1])) return null;
  const framed = hasDashAtBothEnds(line);
  const core = framed ? line.slice(coreStart, coreEnd) : line;
  if (leadingNumberEnd(core) === -1 || isPhoneLikeNumber(core)) return null;
  const moved = moveLeadingRunToEnd(core);
  if (moved === core) return line;
  if (!framed) return moved;
  return line.slice(0, coreStart) + moved + line.slice(coreEnd, line.length);
}
function findDecorationFrame(line) {
  const decoration = (c) => /\s/.test(c) || isDash(c) || "=<>*~_|#".indexOf(c) >= 0;
  const end = contentEnd(line);
  const start = skipForward(line, 0, end, decoration);
  const last = skipBack(line, end, start, decoration) - 1;
  if (start >= last + 1) return null;
  let hasPrefix = false;
  for (let index = 0; index < start; index += 1) if (!/\s/.test(line[index])) hasPrefix = true;
  let hasSuffix = false;
  for (let index = last + 1; index < end; index += 1) if (!/\s/.test(line[index])) hasSuffix = true;
  return hasPrefix && hasSuffix ? [start, last] : null;
}
function restoreTrailingLatinSegment(line, numbersMoved) {
  const frame = findDecorationFrame(line);
  if (frame) {
    const repaired = restoreTrailingLatinSegment(line.slice(frame[0], frame[1] + 1), numbersMoved);
    if (repaired == null) return null;
    return line.slice(0, frame[0]) + repaired + line.slice(frame[1] + 1, line.length);
  }
  const restStart = skipNonStrongRtl(line, 0, line.length);
  if (restStart === 0 || restStart >= line.length) return null;
  const segmentEnd = skipBack(line, restStart, 0, (c) => /\s/.test(c) || isDash(c));
  if (segmentEnd === 0) return null;
  let hasSpace = false;
  for (let index = segmentEnd; index < restStart; index += 1) if (/\s/.test(line[index])) hasSpace = true;
  if (!hasSpace) return null;
  if (isDash(line[0])) return null;
  let hasLetter = false;
  for (let index = 0; index < segmentEnd; index += 1) if (isLetterChar(line[index])) hasLetter = true;
  if (!hasLetter) return null;
  const rest = applyBoundaryRules(line.slice(restStart, line.length), numbersMoved);
  const punctuationEnd = skipForward(line, 0, segmentEnd, isSentencePunctuation);
  const output =
    rest +
    line.slice(segmentEnd, restStart) +
    line.slice(punctuationEnd, segmentEnd) +
    line.slice(0, punctuationEnd);
  return output;
}
function splitIntoRuns(line, start, end) {
  const runs = [];
  let index = start;
  while (index < end) {
    if (/\s/.test(line[index])) {
      index += 1;
      continue;
    }
    const wordStart = index;
    index = skipForward(line, index, end, (c) => !/\s/.test(c));
    const word = line.slice(wordStart, index);
    const isRtl = containsStrongRtl(word);
    let hasLetter = false;
    for (let charIndex = 0; charIndex < word.length; charIndex += 1) {
      if (isLetterChar(word[charIndex])) {
        hasLetter = true;
        break;
      }
    }
    const isLatin = !isRtl && hasLetter;
    const last = runs.length ? runs[runs.length - 1] : null;
    if (last && ((!isRtl && !isLatin) || last.isRtl === isRtl)) {
      runs[runs.length - 1] = { start: last.start, end: index, isRtl: last.isRtl };
    } else {
      runs.push({ start: wordStart, end: index, isRtl });
    }
  }
  return runs;
}
function reorderMixedRuns(line) {
  const end = contentEnd(line);
  const coreStart = skipForward(line, 0, end, (c) => /\s/.test(c) || isDash(c));
  const coreEnd = skipBack(line, end, coreStart, (c) => /\s/.test(c) || isDash(c));
  if (coreStart === coreEnd) return null;
  let prefixDash = false;
  let suffixDash = false;
  for (let index = 0; index < coreStart; index += 1) if (isDash(line[index])) prefixDash = true;
  for (let index = coreEnd; index < end; index += 1) if (isDash(line[index])) suffixDash = true;
  if (prefixDash !== suffixDash) return null;
  const runs = splitIntoRuns(line, coreStart, coreEnd);
  if (runs.length < 3 || !runs[0].isRtl || !runs[runs.length - 1].isRtl) return null;
  let output = line.slice(0, coreStart);
  for (let runIndex = runs.length - 1; runIndex >= 0; runIndex -= 1) {
    const part = line.slice(runs[runIndex].start, runs[runIndex].end);
    output += runs[runIndex].isRtl
      ? moveLeadingPunctuationToEnd(part, { allowLeadingGuillemet: false })
      : part;
    if (runIndex > 0) output += line.slice(runs[runIndex - 1].end, runs[runIndex].start);
  }
  output += line.slice(coreEnd, line.length);
  return output;
}
function applyBoundaryRules(line, numbersMoved) {
  return (
    restoreLeadingNumber(line, numbersMoved) ??
    restoreLeadingQuote(line, numbersMoved) ??
    repairOuterQuotePair(line, numbersMoved) ??
    restoreTrailingDisplacedOpeningBracket(line, numbersMoved) ??
    restoreTrailingLatinSegment(line, numbersMoved) ??
    reorderMixedRuns(line) ??
    restoreDoubleDash(line, numbersMoved) ??
    (numbersMoved ? restoreLeadingRun(line) : null) ??
    repairPunctuation(line, numbersMoved)
  );
}
function hasMixedBoundaryEvidence(line, profile) {
  if (isBoundarySwapTelltale(line)) return true;
  const end = contentEnd(line);
  if (leadingOpenBracketOrClosing(line, end)) return true;
  if (hasSpacedTrailingHyphen(line)) return true;
  if (!profile.dashesIntact && hasDisplacedTrailingDash(line)) return true;
  if (
    !profile.quotesIntact &&
    (displacedOpeningQuoteIndex(line) >= 0 || leadingQuoteIsDisplacedClosing(line))
  ) {
    return true;
  }
  const inner = balancedOuterQuoteInner(line);
  if (
    inner != null &&
    (leadingOpenBracketOrClosing(inner, inner.length) || startsWithEllipsis(inner))
  ) {
    return true;
  }
  const dash = skipForward(line, 0, end, isBlankOrBidi);
  if (!profile.dashesIntact && dash < end && isDash(line[dash]) && !hasDashAtBothEnds(line)) {
    const bodyStart = skipForward(line, dash + 1, end, (c) => /\s/.test(c));
    if (bodyStart < end) {
      const body = line.slice(bodyStart, end);
      if (isBoundarySwapTelltale(body) || leadingOpenBracketOrClosing(body, body.length)) return true;
    }
  }
  return false;
}
// Leaves out guillemets, so logical multi-line quotes stay untouched in MIXED_BOUNDARY tracks.
function leadingOpenBracketOrClosing(line, end) {
  return (
    leadingOpenBracketIsDisplacedClosing(line, end, "(", ")") ||
    leadingOpenBracketIsDisplacedClosing(line, end, "[", "]") ||
    leadingOpenBracketIsDisplacedClosing(line, end, "{", "}")
  );
}
function startsWithEllipsis(line) {
  const end = contentEnd(line);
  const index = skipForward(line, 0, end, isBlankOrBidi);
  if (index >= end) return false;
  return line[index] === ELLIPSIS || (line[index] === "." && index + 1 < end && line[index + 1] === ".");
}
function repairBoundaryLine(core, profile) {
  let current = fixReversedBracketPairs(core);
  if (profile.dashesIntact && isDialogueLine(current)) {
    return profile.reverseAsciiNumbers ? reverseAsciiNumbers(current) : current;
  }
  if (profile.quotesIntact && isMultiLineQuoteEdge(current)) {
    return profile.reverseAsciiNumbers ? reverseAsciiNumbers(current) : current;
  }
  let fixed = applyBoundaryRules(current, profile.numbersMoved);
  if (profile.reverseAsciiNumbers) fixed = reverseAsciiNumbers(fixed);
  return removeSpaceBeforePunctuation(fixed);
}

function mirrorCodePoint(char) {
  return (
    {
      "(": ")",
      ")": "(",
      "[": "]",
      "]": "[",
      "{": "}",
      "}": "{",
      "<": ">",
      ">": "<",
      "\u00AB": "\u00BB",
      "\u00BB": "\u00AB",
      "\u2039": "\u203A",
      "\u203A": "\u2039"
    }[char] || char
  );
}
function isLtrRunStart(c) {
  return isAsciiLetter(c) || isAsciiDigit(c);
}
function isLtrInternalConnector(c) {
  return (
    c === " " || c === "'" || c === "." || c === "," || c === ":" || c === "/" ||
    c === "-" || c === "_" || c === "@" || c === "?" || c === "=" || c === "&" ||
    c === "#" || c === "%" || c === "+"
  );
}
function splitVisualSegments(line) {
  const segments = [];
  let index = 0;
  while (index < line.length) {
    if (isLtrRunStart(line[index])) {
      const start = index;
      let lastAlnumEnd = index + 1;
      index += 1;
      while (index < line.length) {
        const c = line[index];
        if (isLtrRunStart(c)) {
          index += 1;
          lastAlnumEnd = index;
        } else if (isLtrInternalConnector(c)) {
          index += 1;
        } else break;
      }
      segments.push({ start, end: lastAlnumEnd, isLtrRun: true });
      index = lastAlnumEnd;
    } else {
      const start = index;
      while (index < line.length && !isLtrRunStart(line[index])) {
        const cp = line.codePointAt(index);
        index += cp > 0xffff ? 2 : 1;
      }
      segments.push({ start, end: index, isLtrRun: false });
    }
  }
  return segments;
}
function reverseFullVisualLine(line, reverseDigits) {
  const segments = splitVisualSegments(line);
  let output = "";
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    const raw = line.slice(segment.start, segment.end);
    if (segment.isLtrRun) {
      let hasLetter = false;
      let hasDigit = false;
      for (let i = 0; i < raw.length; i += 1) {
        if (isAsciiLetter(raw[i])) hasLetter = true;
        if (isAsciiDigit(raw[i])) hasDigit = true;
      }
      if (reverseDigits && !hasLetter && hasDigit) output += reverseAsciiNumbers(raw);
      else output += raw;
    } else {
      const chars = [];
      let i = segment.end;
      while (i > segment.start) {
        const cp = line.codePointAt(i - 1);
        const width = cp > 0xffff ? 2 : 1;
        i -= width;
        chars.push(mirrorCodePoint(String.fromCodePoint(cp)));
      }
      output += chars.join("");
    }
  }
  return output;
}

function isAlreadyWrapped(line) {
  const end = contentEnd(line);
  const start = skipForward(line, 0, end, (c) => /\s/.test(c));
  return (
    start + 2 < end &&
    line[start] === RLE &&
    line[start + 1] === RLM &&
    line[end - 1] === PDF
  );
}
function wrapRtlLine(line, appendCr) {
  const clean = stripOuterBidiControls(line);
  if (!clean) return line;
  return RLE + RLM + clean + PDF + (appendCr ? CR : "");
}

export function fixSubtitleRtlLine(line, profile = createRtlProfile()) {
  const value = String(line ?? "");
  if (!value || !containsStrongRtl(value)) return value;
  if (isAlreadyWrapped(value)) return value;
  const hasCr = value.endsWith(CR);
  const body = hasCr ? value.slice(0, -1) : value;
  if (!body) return value;
  let core = stripOuterBidiControls(body);
  if (!core || !containsStrongRtl(core)) return value;
  const tags = core.slice(0, leadingOverrideTagEnd(core));
  core = core.slice(tags.length);
  if (profile.normalizePresentationForms && hasArabicPresentationForm(core)) {
    core = normalizeArabicPresentationForms(core);
  }
  switch (profile.reorder) {
    case RTL_REORDER_MODE.LOGICAL:
      if (profile.reverseAsciiNumbers) core = reverseAsciiNumbers(core);
      break;
    case RTL_REORDER_MODE.MIXED_BOUNDARY:
      if (hasMixedBoundaryEvidence(core, profile)) core = repairBoundaryLine(core, profile);
      else if (profile.reverseAsciiNumbers) core = reverseAsciiNumbers(core);
      break;
    case RTL_REORDER_MODE.BOUNDARY_SWAPPED:
      core = repairBoundaryLine(core, profile);
      break;
    case RTL_REORDER_MODE.FULLY_VISUAL:
      core = reverseFullVisualLine(core, profile.reverseAsciiNumbers);
      break;
    default:
      break;
  }
  return wrapRtlLine(tags + core, hasCr);
}

export function fixSubtitleRtlText(text, profile = createRtlProfile()) {
  const value = String(text ?? "");
  const lines = splitLines(value);
  const fixed = lines.map((line) => fixSubtitleRtlLine(line, profile));
  return fixed.some((line, index) => line !== lines[index]) ? fixed.join(LF) : null;
}

export function fixSubtitleRtlCueText(cue, profile = createRtlProfile()) {
  if (!cue?.text || !containsStrongRtl(cue.text)) return cue;
  const fixed = fixSubtitleRtlText(cue.text, profile);
  return fixed == null ? cue : { ...cue, text: fixed };
}

export function fixSubtitleRtlSyncCues(cues = [], profile = null) {
  const list = Array.isArray(cues) ? cues : [];
  if (!list.length) return list;
  const resolved =
    profile ||
    analyzeRtlLines(list.flatMap((cue) => splitLines(cue?.text || "")));
  let changed = false;
  const result = list.map((cue) => {
    if (!cue?.text || !containsStrongRtl(cue.text)) return cue;
    const fixed = fixSubtitleRtlText(cue.text, resolved);
    if (fixed == null) return cue;
    changed = true;
    return { ...cue, text: fixed };
  });
  return changed ? result : list;
}

export function createSubtitleRtlSession() {
  const samples = [];
  let nextThresholdIndex = 0;
  let profile = createRtlProfile();
  const observe = (text) => {
    if (samples.length >= MAX_SCAN_LINES) return;
    const before = samples.length;
    for (const line of splitLines(text)) {
      if (samples.length >= MAX_SCAN_LINES) break;
      if (!isAlreadyWrapped(line) && containsStrongRtl(line)) samples.push(line);
    }
    if (samples.length === before) return;
    let recompute = false;
    while (
      nextThresholdIndex < SESSION_THRESHOLDS.length &&
      samples.length >= SESSION_THRESHOLDS[nextThresholdIndex]
    ) {
      nextThresholdIndex += 1;
      recompute = true;
    }
    if (recompute) profile = analyzeRtlLines(samples);
  };
  return {
    reset() {
      samples.length = 0;
      nextThresholdIndex = 0;
      profile = createRtlProfile();
    },
    get profile() {
      return profile;
    },
    get sampleCount() {
      return samples.length;
    },
    fixText(text) {
      const value = String(text ?? "");
      if (!containsStrongRtl(value)) return null;
      observe(value);
      return fixSubtitleRtlText(value, profile);
    },
    fixCue(cue) {
      if (!cue?.text || !containsStrongRtl(cue.text)) return cue;
      observe(cue.text);
      const fixed = fixSubtitleRtlText(cue.text, profile);
      return fixed == null ? cue : { ...cue, text: fixed };
    }
  };
}
