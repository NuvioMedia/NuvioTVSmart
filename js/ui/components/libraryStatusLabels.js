import { I18n } from "../../i18n/index.js";
import {
  LOCAL_LIBRARY_ALL_KEY,
  libraryStatusDefinition,
  libraryStatusTitleKey,
  normalizeLibraryStatus
} from "../../core/tracking/libraryStatus.js";

export function libraryStatusLabel(status, fallback = "") {
  const definition = libraryStatusDefinition(status);
  if (!definition) {
    return String(fallback || "");
  }
  return I18n.t(libraryStatusTitleKey(definition.status), {}, { fallback: definition.label });
}

export function libraryListTabLabel(tab = {}) {
  if (tab?.key === LOCAL_LIBRARY_ALL_KEY) {
    return I18n.t("library_type_all", {}, { fallback: tab.title || "All" });
  }
  if (tab?.status) {
    return libraryStatusLabel(tab.status, tab.title);
  }
  if (tab?.titleKey) {
    return I18n.t(tab.titleKey, {}, { fallback: tab.title || tab.key || "" });
  }
  return String(tab?.title || tab?.key || "");
}

export function libraryToggleMessage(wasInLibrary, addedStatus) {
  const status = normalizeLibraryStatus(addedStatus);
  if (status) {
    const label = libraryStatusLabel(status);
    return I18n.t("library_added_to_status", [label], { fallback: `Added to ${label}` });
  }
  return wasInLibrary
    ? I18n.t("detail_removed_from_library", {}, { fallback: "Removed from library" })
    : I18n.t("detail_added_to_library", {}, { fallback: "Added to library" });
}
