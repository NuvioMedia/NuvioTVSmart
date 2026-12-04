// Home rows are cheap on engines with content-visibility: parking them keeps
// the layout cached. On webOS 6 / Chromium 79 there is no content-visibility,
// and on 1 GB sets the full first mount parses thousands of nodes at once.
// Stage that initial mount on those runtimes only; modern TVs keep the current
// single render.
const LEGACY_INITIAL_ROWS = 8;
const CONSTRAINED_INITIAL_ROWS = 12;
const LEGACY_BATCH_ROWS = 4;
const CONSTRAINED_BATCH_ROWS = 6;

const DISABLED_POLICY = Object.freeze({
  enabled: false,
  initialRows: 0,
  batchRows: 0
});

function isLowMemory(deviceMemory) {
  const value = Number(deviceMemory) || 0;
  return value > 0 && value <= 1;
}

export function getHomeRowMountPolicy({
  profile = null,
  deviceMemory = 0,
  supportsContentVisibility = true
} = {}) {
  if (!profile?.isTvRuntime) {
    return DISABLED_POLICY;
  }
  if (supportsContentVisibility && !isLowMemory(deviceMemory)) {
    return DISABLED_POLICY;
  }
  const legacy = Boolean(profile.isLegacyTvRuntime);
  return {
    enabled: true,
    initialRows: legacy ? LEGACY_INITIAL_ROWS : CONSTRAINED_INITIAL_ROWS,
    batchRows: legacy ? LEGACY_BATCH_ROWS : CONSTRAINED_BATCH_ROWS
  };
}

export function findHomeRowIndex(rows, rowKey) {
  const key = String(rowKey || "").trim();
  if (!key) {
    return -1;
  }
  const list = Array.isArray(rows) ? rows : [];
  return list.findIndex((row) => String(row?.homeCatalogKey || "") === key);
}

export function clampHomeRowMountCap({
  current = 0,
  total = 0,
  initialRows = 0,
  focusRowIndex = -1
} = {}) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const initial = Math.max(0, Number(initialRows) || 0);
  if (!safeTotal || !initial) {
    return 0;
  }
  const focusEnd = Number(focusRowIndex) >= 0 ? Number(focusRowIndex) + 3 : 0;
  return Math.min(safeTotal, Math.max(Number(current) || initial, focusEnd));
}

export function advanceHomeRowMountCap({ current = 0, total = 0, batchRows = 0 } = {}) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const batch = Math.max(1, Number(batchRows) || 1);
  return Math.min(safeTotal, Math.max(0, Number(current) || 0) + batch);
}
