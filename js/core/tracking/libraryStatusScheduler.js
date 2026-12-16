import { ProfileManager } from "../profile/profileManager.js";
import { registerSessionTeardownHandler } from "../auth/sessionLifecycle.js";

// Android LibraryStatusAutomation debounces watch/library writes before it
// applies automatic status transitions. Smart mirrors it with a small scheduler
// that has no static dependency on the repositories, so watch-progress writes
// can schedule the automation without creating module cycles.
const DEFAULT_DELAY_MS = 1500;
const pendingTimers = new Map();
let schedulerGeneration = 0;

function resolveProfileId(profileId = null) {
  return String(profileId ?? ProfileManager.getActiveProfileId() ?? "1").trim() || "1";
}

export function scheduleLibraryStatusAutomation(profileId = null, options = {}) {
  const resolvedProfileId = resolveProfileId(profileId);
  const requestedDelay =
    typeof options === "number" ? options : Number(options?.delayMs ?? DEFAULT_DELAY_MS);
  const delayMs = Number.isFinite(requestedDelay)
    ? Math.max(0, Math.trunc(requestedDelay))
    : DEFAULT_DELAY_MS;
  const existing = pendingTimers.get(resolvedProfileId);
  if (existing) {
    clearTimeout(existing);
  }
  const generation = schedulerGeneration;
  const timer = setTimeout(() => {
    pendingTimers.delete(resolvedProfileId);
    if (generation !== schedulerGeneration) {
      return;
    }
    import("../../data/repository/libraryStatusAutomation.js")
      .then(({ runLibraryStatusAutomation }) => runLibraryStatusAutomation({ profileId: resolvedProfileId }))
      .catch((error) => {
        console.warn("Library status automation failed", error);
      });
  }, delayMs);
  timer?.unref?.();
  pendingTimers.set(resolvedProfileId, timer);
  return timer;
}

export function stopLibraryStatusAutomation() {
  schedulerGeneration += 1;
  pendingTimers.forEach((timer) => clearTimeout(timer));
  pendingTimers.clear();
  return Promise.resolve(true);
}

registerSessionTeardownHandler?.(() => stopLibraryStatusAutomation());
