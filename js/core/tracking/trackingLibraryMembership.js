const SERIES_CONTENT_TYPES = ["tv", "show", "anime"];

export function supportsMembershipFor(tab, contentType) {
  if (!tab || tab.isMembershipDestination === false) {
    return false;
  }
  const supported = tab.supportedContentTypes;
  if (!Array.isArray(supported)) {
    return true;
  }
  const normalized = String(contentType || "").toLowerCase();
  return supported.some((entry) => {
    const value = String(entry || "").toLowerCase();
    return (
      value === normalized || (value === "series" && SERIES_CONTENT_TYPES.includes(normalized))
    );
  });
}

/**
 * Android toggleTrackingMembershipSelection: a tab with a selection group
 * (Simkl statuses, Nuvio library statuses) allows one choice in that group;
 * other lists toggle on their own.
 */
export function toggleMembershipSelection(tabs = [], membership = {}, key = "") {
  const nextSelected = membership?.[key] !== true;
  const group =
    (Array.isArray(tabs) ? tabs : []).find((tab) => tab.key === key)?.selectionGroup || null;
  if (!group) {
    return { membership: { ...(membership || {}), [key]: nextSelected }, grouped: false };
  }
  const groupState = Object.fromEntries(
    tabs
      .filter((tab) => tab.selectionGroup === group)
      .map((tab) => [tab.key, nextSelected && tab.key === key])
  );
  return { membership: { ...(membership || {}), ...groupState }, grouped: true };
}
