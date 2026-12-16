// The escaping helpers of Android's *WebPage.kt templates.
export const h = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
/** Inside '...' JS strings (String.js()). */
export const js = (value) =>
  String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\n/g, "\\n")
    .replace(/</g, "\\x3c");
/** A complete JSON string literal (Json.encodeToString). */
export const jq = (value) => JSON.stringify(String(value ?? "")).replace(/</g, "\\u003c");
/** Kotlin .replace("'", "\\'"). */
export const jsq = (value) => String(value ?? "").replace(/'/g, "\\'");

// Android WebPageDirection.AUTO_DIRECTION_SCRIPT.
export const AUTO_DIRECTION_SCRIPT = `<script>
(function () {
  var SEL = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=color]),textarea';
  function mark(root) {
    if (!root.querySelectorAll) return;
    root.querySelectorAll(SEL).forEach(function (e) {
      if (!e.hasAttribute('dir')) e.setAttribute('dir', 'auto');
    });
  }
  mark(document);
  new MutationObserver(function (records) {
    records.forEach(function (r) {
      r.addedNodes.forEach(function (n) {
        if (n.nodeType !== 1) return;
        if (n.matches && n.matches(SEL) && !n.hasAttribute('dir')) n.setAttribute('dir', 'auto');
        mark(n);
      });
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
</script>`;

const RTL_LANGUAGES = ["ar", "he", "fa", "ur"];
/** Android WebPageDirection.htmlAttributes for the app language. */
export function pageDirAttrs(language) {
  const tag = String(language || "en");
  const rtl = RTL_LANGUAGES.includes(tag.split(/[-_]/)[0].toLowerCase());
  return `lang="${h(tag)}" dir="${rtl ? "rtl" : "ltr"}"`;
}
