import { javaStringHash } from "../../../core/util/javaStringHash.js";

const HERO_SLOTS = 7;

// Home selects again each time a catalog arrives; a row keeps its items array meanwhile.
const orderedItemsCache = new WeakMap();

// Android's stableHeroCandidates: shuffled, but the same at every launch.
function orderedItems(row) {
  const items = row.result.data?.items || [];
  let ordered = orderedItemsCache.get(items);
  if (!ordered) {
    const prefix = `${row.addonId}|${row.type}|${row.catalogId}|`;
    ordered = items
      .filter((item) => item?.id)
      .map((item) => ({ item, id: String(item.id), hash: javaStringHash(`${prefix}${item.id}`) }))
      .sort((a, b) => a.hash - b.hash || (a.id < b.id ? -1 : Number(a.id > b.id)));
    orderedItemsCache.set(items, ordered);
  }
  return ordered;
}

// Android's slotShuffled: the slots are split between the rows, the first ones take the rest.
function fillSlots(rows, requireArtwork) {
  const seen = new Set();
  const selected = [];
  rows.slice(0, HERO_SLOTS).forEach((row, index) => {
    const slots = Math.floor(HERO_SLOTS / rows.length) + (index < HERO_SLOTS % rows.length ? 1 : 0);
    const unique = orderedItems(row).filter(({ item, id }) => {
      if ((requireArtwork && !item.background) || seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    });
    unique.slice(0, slots).forEach(({ item }) => selected.push({ row, item }));
  });
  return selected;
}

export function selectHeroItems(rows = [], heroOnlyRows = [], heroCatalogKeys = []) {
  const loadedRows = rows.filter((row) => row?.result?.status === "success");
  if (!heroCatalogKeys.length) {
    return fillSlots(
      loadedRows.filter((row) => row.rowKind !== "collection"),
      true
    );
  }
  const selectedRows = loadedRows.filter((row) => heroCatalogKeys.includes(row.homeCatalogKey));
  heroCatalogKeys.forEach((key) => {
    selectedRows.push(...heroOnlyRows.filter((row) => row.homeCatalogKey === key));
  });
  const withArtwork = fillSlots(selectedRows, true);
  return withArtwork.length ? withArtwork : fillSlots(selectedRows, false);
}
