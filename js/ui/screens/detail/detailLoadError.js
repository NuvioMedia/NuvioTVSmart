import { t } from "./metaDetailsScreenHelpers-01-tmdb-base-url.js";
import { escapeHtml } from "./metaDetailsScreenHelpers-05-get-addon-badge-label.js";

function withPossibleFix(issue, fixKey) {
  return `${issue}\n\n${t("error_state_possible_fix", [t(fixKey)])}`;
}

function strong(value) {
  return `<strong>${escapeHtml(value)}</strong>`;
}

// Android MetaRepository.buildAggregateFailureMessage + ErrorState: names the add-ons
// that were asked, why they failed and what to try. Returns HTML for a pre-line text.
export function detailLoadErrorHtml(result, type, id) {
  const idLine = `\n\nID: ${escapeHtml(id)}`;
  if (String(result?.message || "").startsWith("servers_failure_")) {
    return `${escapeHtml(t(result.message))}${idLine}`;
  }
  if (!result?.attemptedAddonNames) {
    return withPossibleFix(
      `<strong>${t("error_state_generic_issue")}</strong>`,
      "error_state_fix_retry_soon"
    );
  }
  if (!result.attemptedAddonNames.length) {
    const issue = t("error_meta_no_supported_addon", [escapeHtml(type)]);
    return withPossibleFix(`${issue}${idLine}`, "error_state_fix_no_supported_metadata");
  }
  const params = [strong(result.attemptedAddonNames.join(", ")), escapeHtml(id), escapeHtml(type)];
  const issues = [
    ...new Set(result.failures.map(({ addonName, detail }) => `${addonName}: ${detail}`))
  ].slice(0, 3);
  const issue = issues.length
    ? t("error_meta_tried_issues", [...params, escapeHtml(issues.join("; "))])
    : t("error_meta_tried_none", params);
  return withPossibleFix(`${issue}${idLine}`, "error_state_fix_tried_meta_addons").replace(
    /\bid=[^\s.,)]+/g,
    "<strong>$&</strong>"
  );
}
