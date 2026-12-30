// Chromium before 62 (Tizen 4) has no `s` flag, and there "." stops at line breaks.
const supportsDotAll = (() => {
  try {
    return new RegExp(".", "s").test("\n");
  } catch {
    return false;
  }
})();

export function expandDotAll(source) {
  return source.replace(/\\[^]|\[(?:\\[^]|[^\]\\])*\]|\./g, (token) =>
    token === "." ? "[^]" : token
  );
}

/** new RegExp(source, flags) for patterns that are only known at runtime. */
export function createRegExp(source, flags = "") {
  return supportsDotAll || !flags.includes("s")
    ? new RegExp(source, flags)
    : new RegExp(expandDotAll(source), flags.replace("s", ""));
}
