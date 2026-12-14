// The model year says which engine a TV has, not how fast its board is: a 2023
// entry-level set gets the full effect set and cannot hold it. This measures
// what the TV actually delivers after each D-pad press and, when it falls
// behind, moves it to the constrained profile. One slow session (a busy start,
// a network hiccup) only demotes that session: the tier sticks across launches
// once two sessions in a row were slow, and even then the TV is measured again
// after a week. A session that holds its frame rate clears the record.
const STORAGE_KEY = "nuvio.tvMeasuredTier";
const CONFIRMING_SLOW_SESSIONS = 2;
const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
// Test hook: "full" or "constrained" pins the tier whatever the TV reports.
const FORCED_TIER_KEY = "nuvio.debug.forceTvTier";

export const TV_FRAME_PACE_POLICY = Object.freeze({
  // One sample is the time lost to late frames in this window after a key.
  windowMs: 350,
  sampleKeys: 12,
  frameMs: 16.7,
  lateFrameMs: 25,
  // A gap this long is a discrete commit/decode stall, not the steady frame
  // pacing this policy measures. Discard the whole window instead of billing
  // the stall as lost animation time and demoting a TV that navigates smoothly.
  maxFrameIntervalMs: 250,
  // Keys are sampled one per burst, so stale samples must not chain into a slow
  // window minutes after the navigation that produced them.
  sampleMaxAgeMs: 30000,
  // Measured with every effect on: a 2025 OLED loses about 33 ms of each
  // window, a 2019 entry-level set 75 to 120 ms (up to a third of every
  // animation). The limit sits between the two.
  slowLostMs: 60,
  consecutiveSlowWindows: 1,
  // A demoted TV gets its animations back once the same windows, measured
  // without them, stay this calm: well under the slow limit, so the effects
  // fit back in with margin instead of tipping it over again.
  recoverLostMs: 15,
  // Startup renders and first-run network work are not the steady state.
  warmupMs: 20000
});

// Recovery used to depend on the same key-driven monitor that demoted the TV.
// Fast catalog browsing suppresses those samples, so a demoted set could stay
// constrained until the app restarted. After the viewer stops pressing keys,
// try the full profile again; each failed trial doubles the wait so a set that
// genuinely cannot hold the effects does not flip between the two tiers.
export const TV_RECOVERY_TRIAL_POLICY = Object.freeze({
  quietMs: 30000,
  initialDelayMs: 20000,
  maxDelayMs: 120000,
  retryWhenBusyMs: 5000
});

export function getRecoveryTrialDelayMs(demotions = 0, policy = TV_RECOVERY_TRIAL_POLICY) {
  const failedTrials = Math.max(0, Math.floor(Number(demotions) || 0) - 1);
  const initialDelayMs = Math.max(0, Number(policy.initialDelayMs) || 0);
  const maxDelayMs = Math.max(initialDelayMs, Number(policy.maxDelayMs) || initialDelayMs);
  return Math.min(maxDelayMs, initialDelayMs * 2 ** Math.min(8, failedTrials));
}

export function shouldAttemptTvRecoveryTrial({
  route = "",
  hidden = false,
  ambientShowing = false,
  trailerPlaying = false,
  loading = false,
  nowMs = Date.now(),
  lastInputAt = 0,
  policy = TV_RECOVERY_TRIAL_POLICY
} = {}) {
  if (route !== "home" || hidden || ambientShowing || trailerPlaying || loading) {
    return false;
  }
  const quietMs = Math.max(0, Number(policy.quietMs) || 0);
  const lastInput = Number(lastInputAt) || 0;
  return quietMs === 0 || lastInput <= 0 || Number(nowMs) - lastInput >= quietMs;
}

function readStorage(storage, key) {
  try {
    return storage?.getItem?.(key) ?? null;
  } catch (_error) {
    return null;
  }
}

export function readForcedTvTier(storage = globalThis.localStorage) {
  const value = readStorage(storage, FORCED_TIER_KEY);
  return value === "full" || value === "constrained" ? value : null;
}

function readStoredTier(storage, appVersion) {
  try {
    const stored = JSON.parse(readStorage(storage, STORAGE_KEY) || "null");
    // A new build may be lighter: let it be measured again.
    return stored?.tier === "constrained" && stored.appVersion === String(appVersion)
      ? stored
      : null;
  } catch (_error) {
    return null;
  }
}

/** "constrained" when this build was measured slow in consecutive sessions recently, else null. */
export function readMeasuredTvTier(
  appVersion = "",
  storage = globalThis.localStorage,
  nowMs = Date.now()
) {
  const stored = readStoredTier(storage, appVersion);
  // Records written before sessions were counted read as one slow session.
  const slowSessions = Number(stored?.slowSessions) || (stored ? 1 : 0);
  return slowSessions >= CONFIRMING_SLOW_SESSIONS &&
    nowMs - Number(stored.at || 0) < RECHECK_AFTER_MS
    ? "constrained"
    : null;
}

export function storeMeasuredTvTier(
  { tier, appVersion = "", lostMs = 0 },
  storage = globalThis.localStorage,
  nowMs = Date.now()
) {
  const previous = readStoredTier(storage, appVersion);
  const slowSessions = (Number(previous?.slowSessions) || (previous ? 1 : 0)) + 1;
  try {
    storage?.setItem?.(
      STORAGE_KEY,
      JSON.stringify({ tier, appVersion: String(appVersion), lostMs, at: nowMs, slowSessions })
    );
  } catch (_error) {
    // Without storage the TV is simply measured again next launch.
  }
}

export function clearMeasuredTvTier(storage = globalThis.localStorage) {
  try {
    storage?.removeItem?.(STORAGE_KEY);
  } catch (_error) {
    // Nothing stored means nothing to clear.
  }
}

export function median(values) {
  const sorted = values.slice().sort((left, right) => left - right);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
}

export function createFramePaceMonitor({
  onSlow,
  onSteady = null,
  policy = TV_FRAME_PACE_POLICY,
  now = () => globalThis.performance.now(),
  requestFrame = (callback) => globalThis.requestAnimationFrame(callback),
  shouldSample = null
} = {}) {
  const startedAt = now();
  const samples = [];
  const sampleTimestamps = [];
  let sampling = false;
  let reported = false;
  let slowWindowStreak = 0;
  let steadyWindowStreak = 0;
  let steadyReported = false;
  let lastWindowAt = 0;
  const steadyLostMs = Number(policy.steadyLostMs ?? policy.slowLostMs);
  const noteSteadyWindow = (requiredWindows, typical) => {
    if (typical > steadyLostMs) {
      steadyWindowStreak = 0;
      return;
    }
    steadyWindowStreak += 1;
    if (!steadyReported && steadyWindowStreak >= Number(policy.steadyWindows || requiredWindows)) {
      steadyReported = true;
      // The steady decision settles this monitor: keep sampling only until the
      // tier is decided, not after every Home key for the rest of the session.
      // The recovery monitor already stops through its onSteady callback; this
      // also stops the full-profile monitor once it clears the stored tier.
      reported = true;
      onSteady?.();
    }
  };
  let windowsCompleted = 0;
  let lastMedianMs = 0;
  let lastSamples = [];

  return {
    samples,
    stop() {
      reported = true;
    },
    getStats: () => ({
      windowsCompleted,
      slowWindowStreak,
      lastMedianMs,
      lastSamples: lastSamples.slice(),
      samples: samples.slice()
    }),
    // Call on every key press. Presses that arrive while a window is open
    // (held keys) are covered by that window.
    noteKey() {
      if (reported || sampling || now() - startedAt < policy.warmupMs) {
        return;
      }
      if (typeof shouldSample === "function" && !shouldSample()) {
        return;
      }
      sampling = true;
      const keyAt = now();
      let lastFrameAt = null;
      let lostMs = 0;
      const maxFrameIntervalMs =
        Number(policy.maxFrameIntervalMs) > 0 ? Number(policy.maxFrameIntervalMs) : 1000;
      const onFrame = () => {
        const frameAt = now();
        if (globalThis.document?.hidden) {
          sampling = false;
          return;
        }
        if (lastFrameAt === null) {
          // Anchor cadence to the first rAF so key dispatch and the initial
          // vsync wait are not billed as lost animation time.
          if (frameAt - keyAt > maxFrameIntervalMs) {
            sampling = false;
            return;
          }
          lastFrameAt = frameAt;
        } else {
          const interval = frameAt - lastFrameAt;
          lastFrameAt = frameAt;
          if (interval > maxFrameIntervalMs) {
            // A discrete commit/decode stall says nothing about steady pacing.
            sampling = false;
            return;
          }
          if (interval > policy.lateFrameMs) {
            lostMs += interval - policy.frameMs;
          }
        }
        if (frameAt - keyAt < policy.windowMs) {
          requestFrame(onFrame);
          return;
        }
        sampling = false;
        if (typeof shouldSample === "function" && !shouldSample()) {
          return;
        }
        const sampleMaxAgeMs = Math.max(0, Number(policy.sampleMaxAgeMs || 0));
        if (sampleMaxAgeMs > 0) {
          while (sampleTimestamps.length && frameAt - sampleTimestamps[0] > sampleMaxAgeMs) {
            samples.shift();
            sampleTimestamps.shift();
          }
          if (lastWindowAt > 0 && frameAt - lastWindowAt > sampleMaxAgeMs) {
            slowWindowStreak = 0;
          }
        }
        samples.push(lostMs);
        sampleTimestamps.push(frameAt);
        const requiredSlowWindows = Math.max(1, Number(policy.consecutiveSlowWindows || 1));
        if (requiredSlowWindows > 1) {
          if (samples.length >= policy.sampleKeys) {
            const typical = median(samples);
            windowsCompleted += 1;
            lastMedianMs = typical;
            lastSamples = samples.slice();
            lastWindowAt = frameAt;
            samples.length = 0;
            sampleTimestamps.length = 0;
            if (typical > policy.slowLostMs) {
              steadyWindowStreak = 0;
              slowWindowStreak += 1;
              if (slowWindowStreak >= requiredSlowWindows) {
                reported = true;
                onSlow?.(typical);
              }
            } else {
              slowWindowStreak = 0;
              noteSteadyWindow(requiredSlowWindows, typical);
            }
          }
        } else {
          if (samples.length > policy.sampleKeys) {
            samples.shift();
            sampleTimestamps.shift();
          }
          if (samples.length >= policy.sampleKeys) {
            const typical = median(samples);
            windowsCompleted += 1;
            lastMedianMs = typical;
            lastSamples = samples.slice();
            lastWindowAt = frameAt;
            if (typical > policy.slowLostMs) {
              reported = true;
              onSlow?.(typical);
            } else {
              noteSteadyWindow(1, typical);
            }
          }
        }
      };
      requestFrame(onFrame);
    }
  };
}
