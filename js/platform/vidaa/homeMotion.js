// Device-local only. A slower TV must never inherit motion from another device.
const key = "nuvio.vidaa.homeMotionMode";

function applyMode(value) {
  const root = globalThis.document?.documentElement;
  if (!root?.dataset) return;
  if (value === "balanced" || value === "full") {
    root.dataset.vidaaHomeMotion = value;
  } else {
    delete root.dataset.vidaaHomeMotion;
  }
}

export function restoreVidaaHomeMotion() {
  let mode;
  try {
    mode = globalThis.localStorage?.getItem(key);
  } catch {
    // Storage may be disabled on this TV.
  }
  applyMode(mode);
}

export function setVidaaHomeMotion(mode) {
  applyMode(mode);
  try {
    if (mode === "off") globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, mode);
  } catch {
    // Keep the selection for this session.
  }
}
