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

export function toggleLibraryMembershipSelection(tabs, membership, listKey, contentType = null) {
  const listTabs = Array.isArray(tabs) ? tabs : [];
  const tab = listTabs.find((candidate) => candidate.key === listKey);
  if (!tab) {
    return null;
  }
  if (contentType != null && !supportsMembershipFor(tab, contentType)) {
    return null;
  }
  const selecting = membership?.[listKey] !== true;
  const next = { ...(membership || {}) };
  if (selecting && tab.selectionGroup) {
    const providerId = String(tab.trackingProviderId || "");
    listTabs
      .filter(
        (candidate) =>
          candidate.selectionGroup === tab.selectionGroup &&
          String(candidate.trackingProviderId || "") === providerId
      )
      .forEach((candidate) => {
        next[candidate.key] = false;
      });
  }
  next[listKey] = selecting;
  return next;
}

export function mergeLibraryMembershipWithTabs(tabs, membership) {
  const next = {};
  (Array.isArray(tabs) ? tabs : []).forEach((tab) => {
    next[tab.key] = membership?.[tab.key] === true;
  });
  return next;
}
