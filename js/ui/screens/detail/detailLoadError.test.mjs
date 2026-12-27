import test from "node:test";
import assert from "node:assert/strict";
import { I18n } from "../../../i18n/index.js";

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { detailLoadErrorHtml } = await import("./detailLoadError.js");

test("the error names the add-ons, the reason and what to try", (t) => {
  t.mock.method(I18n, "t", (key, params = {}) => [key, ...Object.values(params)].join("|"));
  const tried = { status: "error", message: "x", attemptedAddonNames: ["A <b>", "B"] };

  const failed = detailLoadErrorHtml(
    { ...tried, failures: [{ addonName: "B", detail: "HTTP error" }] },
    "series",
    "tt1"
  );
  assert.match(
    failed,
    /error_meta_tried_issues\|<strong>A &lt;b&gt;, B<\/strong>\|tt1\|series\|B: HTTP error/
  );
  assert.match(failed, /\n\nID: tt1\n\n.*error_state_fix_tried_meta_addons/);

  assert.match(
    detailLoadErrorHtml({ ...tried, failures: [] }, "series", "tt1"),
    /error_meta_tried_none/
  );
  assert.match(
    detailLoadErrorHtml({ attemptedAddonNames: [], failures: [] }, "<i>", "tt1"),
    /error_meta_no_supported_addon\|&lt;i&gt;\n\nID: tt1\n\n.*error_state_fix_no_supported_metadata/
  );
  assert.equal(
    detailLoadErrorHtml({ message: "servers_failure_unreachable" }, "movie", "s1"),
    "servers_failure_unreachable\n\nID: s1"
  );
  assert.match(
    detailLoadErrorHtml(null),
    /error_state_generic_issue.*\n\n.*error_state_fix_retry_soon/
  );
});
