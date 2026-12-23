// Android AmbientCatalog: the ambient picker leaves out every catalog with a required extra.
export function catalogRequiresExtras(catalog) {
  return Array.isArray(catalog?.extra) && catalog.extra.some((entry) => Boolean(entry?.isRequired));
}

function normalizeExtraName(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function requiredExtraNames(catalog) {
  const fullForm = (Array.isArray(catalog?.extra) ? catalog.extra : [])
    .filter((entry) => Boolean(entry?.isRequired))
    .map((entry) => entry.name);
  const shortForm = Array.isArray(catalog?.extraRequired) ? catalog.extraRequired : [];
  return new Set([...fullForm, ...shortForm].map(normalizeExtraName).filter(Boolean));
}

/**
 * Android requiredExtraDefaults: the manifest `default` of every required extra, so Home can
 * request a catalog that needs one (e.g. a genre). `search` and `skip` are never filled in.
 */
export function catalogRequiredExtraDefaults(catalog = {}) {
  const required = requiredExtraNames(catalog);
  required.delete("search");
  required.delete("skip");
  const defaults = {};
  (Array.isArray(catalog?.extra) ? catalog.extra : []).forEach((entry) => {
    const name = normalizeExtraName(entry?.name);
    const value = entry?.defaultValue;
    if (required.has(name) && typeof value === "string" && value.trim() && !(name in defaults)) {
      defaults[name] = value;
    }
  });
  return defaults;
}

/** Android shouldShowOnHome: an explicit showInHome wins, except for search-only catalogs. */
export function catalogShouldShowOnHome(catalog = {}) {
  const required = requiredExtraNames(catalog);
  if (required.has("search")) {
    return false;
  }
  if (catalog?.hasExplicitShowInHome === true) {
    return catalog.showInHome === true;
  }
  const defaults = catalogRequiredExtraDefaults(catalog);
  return Array.from(required).every((name) => name in defaults);
}

export function catalogSupportsExtra(catalog = {}, name = "") {
  const target = String(name || "")
    .trim()
    .toLowerCase();
  if (!target) {
    return false;
  }
  return (
    (Array.isArray(catalog?.extra) &&
      catalog.extra.some(
        (entry) =>
          String(entry?.name || entry || "")
            .trim()
            .toLowerCase() === target
      )) ||
    (Array.isArray(catalog?.extraSupported) &&
      catalog.extraSupported.some(
        (entry) =>
          String(entry || "")
            .trim()
            .toLowerCase() === target
      )) ||
    (Array.isArray(catalog?.extraRequired) &&
      catalog.extraRequired.some(
        (entry) =>
          String(entry || "")
            .trim()
            .toLowerCase() === target
      ))
  );
}

function parseAndroidInt(value) {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) {
      return null;
    }
  } else if (!/^[+-]?\d+$/.test(String(value ?? "").trim())) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= -2147483648 && parsed <= 2147483647
    ? parsed
    : null;
}

export function catalogSkipStep(catalog = {}, defaultStep = 100) {
  const fallback = parseAndroidInt(defaultStep);
  const safeFallback = fallback && fallback > 0 ? fallback : 100;
  const pageSize = parseAndroidInt(catalog?.pageSize);
  if (pageSize && pageSize > 0) {
    return pageSize;
  }

  const skipExtra = Array.isArray(catalog?.extra)
    ? catalog.extra.find(
        (entry) =>
          String(entry?.name || entry || "")
            .trim()
            .toLowerCase() === "skip"
      )
    : null;
  const numericOptions = (Array.isArray(skipExtra?.options) ? skipExtra.options : [])
    .map((option) => parseAndroidInt(option))
    .filter((option) => option !== null && option >= 0)
    .filter((option, index, values) => values.indexOf(option) === index)
    .sort((left, right) => left - right);
  let minimumPositiveDifference = null;
  for (let index = 1; index < numericOptions.length; index += 1) {
    const step = numericOptions[index] - numericOptions[index - 1];
    if (step > 0) {
      minimumPositiveDifference =
        minimumPositiveDifference === null ? step : Math.min(minimumPositiveDifference, step);
    }
  }
  return minimumPositiveDifference || safeFallback;
}

export function buildCatalogOrderKey(addonId, type, catalogId) {
  return `${addonId}_${type}_${catalogId}`;
}

export function buildCatalogDisableKey(addonBaseUrl, type, catalogId, catalogName) {
  return `${addonBaseUrl}_${type}_${catalogId}_${catalogName}`;
}

// Home requests only the catalogs it will show, in the saved Home order, so a
// disabled row never costs a request and never takes a first-batch slot from
// a visible row. Disabled checks match sortAndFilterRows: either key counts.
export function selectHomeCatalogDescriptorsToLoad(descriptors = [], homeCatalogPrefs = {}) {
  const disabledKeys = new Set(
    Array.isArray(homeCatalogPrefs?.disabled) ? homeCatalogPrefs.disabled : []
  );
  const orderIndex = new Map();
  (Array.isArray(homeCatalogPrefs?.order) ? homeCatalogPrefs.order : []).forEach((key, index) => {
    if (!orderIndex.has(key)) {
      orderIndex.set(key, index);
    }
  });
  const unordered = Number.MAX_SAFE_INTEGER;
  return (Array.isArray(descriptors) ? descriptors : [])
    .map((descriptor, position) => ({
      descriptor,
      position,
      orderKey: buildCatalogOrderKey(descriptor?.addonId, descriptor?.type, descriptor?.catalogId),
      disableKey: buildCatalogDisableKey(
        descriptor?.addonBaseUrl,
        descriptor?.type,
        descriptor?.catalogId,
        descriptor?.catalogName
      )
    }))
    .filter((entry) => !disabledKeys.has(entry.orderKey) && !disabledKeys.has(entry.disableKey))
    .map((entry) => ({
      ...entry,
      rank: orderIndex.has(entry.orderKey) ? orderIndex.get(entry.orderKey) : unordered
    }))
    .sort((left, right) => left.rank - right.rank || left.position - right.position)
    .map((entry) => entry.descriptor);
}

// Android heroOnlyCatalogs: catalogs hidden from the Home rows but selected for the hero.
export function selectHeroOnlyCatalogDescriptors(
  descriptors = [],
  homeDescriptors = [],
  heroCatalogKeys = []
) {
  if (!heroCatalogKeys.length) {
    return [];
  }
  const keyOf = (entry) => buildCatalogOrderKey(entry.addonId, entry.type, entry.catalogId);
  const pendingKeys = new Set(heroCatalogKeys);
  homeDescriptors.forEach((entry) => pendingKeys.delete(keyOf(entry)));
  return descriptors.filter((entry) => pendingKeys.delete(keyOf(entry)));
}

export function buildCollectionOrderKey(collectionId) {
  const id = String(collectionId || "").trim();
  return id ? `collection_${id}` : "";
}

// Media-server rows are local to a device: their order key starts with the
// server addon id and their base url is nuvio-server://. The account's Home
// catalog settings never contain them (Android keeps them local too).
export function isMediaServerCatalogKey(key) {
  const value = String(key || "");
  return value.startsWith("media-server-") || value.startsWith("nuvio-server://");
}

// Pulled prefs replace the local ones, so the local media-server rows are put
// back: their keys at their local position, their disabled marks and titles.
export function withLocalMediaServerPrefs(remote = {}, local = {}) {
  const localOrder = Array.isArray(local?.order) ? local.order : [];
  const serverEntries = localOrder
    .map((key, index) => [key, index])
    .filter(([key]) => isMediaServerCatalogKey(key));
  const localDisabled = (Array.isArray(local?.disabled) ? local.disabled : []).filter(
    isMediaServerCatalogKey
  );
  const localTitles = Object.fromEntries(
    Object.entries(local?.customTitles || {}).filter(([key]) => isMediaServerCatalogKey(key))
  );
  if (!serverEntries.length && !localDisabled.length && !Object.keys(localTitles).length) {
    return remote;
  }
  const order = (remote?.order || []).filter((key) => !isMediaServerCatalogKey(key));
  for (const [key, index] of serverEntries) {
    order.splice(Math.min(index, order.length), 0, key);
  }
  const disabled = [...(remote?.disabled || []), ...localDisabled].filter(
    (key, index, array) => array.indexOf(key) === index
  );
  return {
    ...remote,
    order,
    disabled,
    customTitles: { ...(remote?.customTitles || {}), ...localTitles }
  };
}

export function toDisplayTypeLabel(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
}

function customTitleForKey(customTitles = {}, key = "") {
  return String(customTitles?.[key] || "").trim();
}

export function buildOrderedHomeCatalogItems(
  addons,
  collections = [],
  savedOrderKeys = [],
  disabledKeys = [],
  customTitles = {}
) {
  const defaultEntries = [];
  const seenKeys = new Set();
  const disabledSet = new Set(disabledKeys || []);

  (addons || []).forEach((addon) => {
    (addon.catalogs || [])
      .filter((catalog) => catalogShouldShowOnHome(catalog))
      .forEach((catalog) => {
        const key = buildCatalogOrderKey(addon.id, catalog.apiType, catalog.id);
        if (seenKeys.has(key)) {
          return;
        }
        seenKeys.add(key);
        defaultEntries.push({
          key,
          // A server's base url carries ?revision=N, which changes whenever the
          // connection is edited, so its rows are disabled by their order key.
          disableKey: isMediaServerCatalogKey(addon.baseUrl)
            ? key
            : buildCatalogDisableKey(addon.baseUrl, catalog.apiType, catalog.id, catalog.name),
          addonBaseUrl: addon.baseUrl,
          addonId: addon.id,
          addonName: addon.displayName,
          catalogId: catalog.id,
          catalogName: customTitleForKey(customTitles, key) || catalog.name,
          originalCatalogName: catalog.name,
          type: catalog.apiType,
          isPinnedToTop: false,
          isDisabled: false
        });
      });
  });

  (collections || []).forEach((collection) => {
    const key = buildCollectionOrderKey(collection?.id);
    if (!key || seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    const folderCount = Array.isArray(collection?.folders) ? collection.folders.length : 0;
    defaultEntries.push({
      key,
      disableKey: key,
      addonBaseUrl: "",
      addonId: "",
      addonName: folderCount === 1 ? "1 folder" : `${folderCount} folders`,
      catalogId: collection.id,
      catalogName: customTitleForKey(customTitles, key) || collection.title,
      originalCatalogName: collection.title,
      type: "collection",
      isCollection: true,
      collectionId: collection.id,
      isPinnedToTop: Boolean(collection?.pinToTop),
      isDisabled: false
    });
  });

  // Pinned collections always sit above the rest and cannot be moved, matching
  // Android and the Home row builder.
  const pinnedEntries = defaultEntries.filter((entry) => entry.isPinnedToTop);
  const unpinnedEntries = defaultEntries.filter((entry) => !entry.isPinnedToTop);
  const entryByKey = new Map(unpinnedEntries.map((entry) => [entry.key, entry]));
  const defaultOrderKeys = unpinnedEntries.map((entry) => entry.key);
  const savedValid = (savedOrderKeys || []).filter(
    (key, index, array) => array.indexOf(key) === index && entryByKey.has(key)
  );
  const savedSet = new Set(savedValid);
  const unpinnedOrder = [...savedValid, ...defaultOrderKeys.filter((key) => !savedSet.has(key))];
  const effectiveOrder = [...pinnedEntries, ...unpinnedOrder.map((key) => entryByKey.get(key))];
  const firstUnpinnedIndex = pinnedEntries.length;

  function isEntryDisabled(entry) {
    return disabledSet.has(entry.disableKey) || disabledSet.has(entry.key);
  }

  return effectiveOrder.filter(Boolean).map((entry, index, array) => ({
    ...entry,
    disableKey:
      disabledSet.has(entry.key) && !disabledSet.has(entry.disableKey)
        ? entry.key
        : entry.disableKey,
    isDisabled: isEntryDisabled(entry),
    canMoveUp: entry.isPinnedToTop ? false : index > firstUnpinnedIndex,
    canMoveDown: entry.isPinnedToTop ? false : index < array.length - 1
  }));
}
