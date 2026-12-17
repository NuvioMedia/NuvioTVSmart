import { getTvRuntimePerformanceProfile } from "../../platform/tvRuntimePerformance.js";

// Bound source/addon network and parse bursts on constrained TV runtimes.
// Non-constrained runtimes keep the existing unbounded completion-order fan-out.
export const CONSTRAINED_ADDON_STREAM_CONCURRENCY = 4;
export const CONSTRAINED_MANIFEST_REFRESH_CONCURRENCY = 4;

export function getConstrainedRequestConcurrency(limit) {
  const normalizedLimit = Math.max(1, Math.trunc(Number(limit) || 1));
  return getTvRuntimePerformanceProfile()?.isPerformanceConstrained
    ? normalizedLimit
    : 0;
}
