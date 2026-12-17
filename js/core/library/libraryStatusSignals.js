// Repositories report library, progress and watched writes here; the status
// automation listens without the repositories importing it (no import cycle).
let listener = null;

export function onLibraryStatusInputsChanged(callback) {
  listener = typeof callback === "function" ? callback : null;
}

export function notifyLibraryStatusInputsChanged(profileId) {
  listener?.(profileId);
}
