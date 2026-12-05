import assert from "node:assert/strict";
import test from "node:test";
import {
  TV_FRAME_PACE_POLICY,
  TV_RECOVERY_TRIAL_POLICY,
  clearMeasuredTvTier,
  createFramePaceMonitor,
  getRecoveryTrialDelayMs,
  readForcedTvTier,
  readMeasuredTvTier,
  shouldAttemptTvRecoveryTrial,
  storeMeasuredTvTier
} from "./tvAdaptiveTier.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
}

// Drives the monitor with a fake clock: every frame takes frameMs.
function run({ frameMs, keys, startAt = 60000 }) {
  let clock = startAt;
  const queue = [];
  let slow = null;
  const monitor = createFramePaceMonitor({
    onSlow: (typical) => {
      slow = typical;
    },
    now: () => clock,
    requestFrame: (callback) => queue.push(callback)
  });
  clock += 30000;
  for (let key = 0; key < keys; key += 1) {
    monitor.noteKey();
    while (queue.length) {
      clock += typeof frameMs === "function" ? frameMs(key) : frameMs;
      queue.shift()();
    }
  }
  return { slow, monitor };
}

test("a TV that holds its frame rate is left on the full profile", () => {
  assert.equal(run({ frameMs: 17, keys: 40 }).slow, null);
});

test("a TV that stalls through its animations is reported once, after twelve keys", () => {
  assert.equal(run({ frameMs: 45, keys: 11 }).slow, null);
  const { slow } = run({ frameMs: 45, keys: 30 });
  assert.ok(slow > 60);
});

test("occasional hitches on a fast TV do not demote it", () => {
  const { slow } = run({ frameMs: (key) => (key % 4 === 0 ? 120 : 17), keys: 40 });
  assert.equal(slow, null);
});

test("keys during the warm-up are ignored", () => {
  let clock = 0;
  const queue = [];
  const monitor = createFramePaceMonitor({
    now: () => clock,
    requestFrame: (callback) => queue.push(callback)
  });
  monitor.noteKey();
  assert.equal(queue.length, 0);
  clock = 25000;
  monitor.noteKey();
  assert.equal(queue.length, 1);
});

test("a measured tier only applies to the build that measured it", () => {
  const storage = memoryStorage();
  assert.equal(readMeasuredTvTier("1.0.0", storage), null);
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0", lostMs: 119 }, storage);
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0", lostMs: 119 }, storage);
  assert.equal(readMeasuredTvTier("1.0.0", storage), "constrained");
  assert.equal(readMeasuredTvTier("1.0.1", storage), null);
});

test("one slow session does not carry over to the next launch", () => {
  const storage = memoryStorage();
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0", lostMs: 119 }, storage, 1000);
  assert.equal(readMeasuredTvTier("1.0.0", storage, 2000), null);
  // A record from before sessions were counted is one slow session.
  storage.setItem(
    "nuvio.tvMeasuredTier",
    JSON.stringify({ tier: "constrained", appVersion: "1.0.0", at: 1000 })
  );
  assert.equal(readMeasuredTvTier("1.0.0", storage, 2000), null);
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0", lostMs: 119 }, storage, 1500);
  assert.equal(readMeasuredTvTier("1.0.0", storage, 2000), "constrained");
});

test("a confirmed slow tier is measured again after a week, and a steady session clears it", () => {
  const storage = memoryStorage();
  const week = 7 * 24 * 60 * 60 * 1000;
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0" }, storage, 0);
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0" }, storage, 10);
  assert.equal(readMeasuredTvTier("1.0.0", storage, week - 1), "constrained");
  assert.equal(readMeasuredTvTier("1.0.0", storage, week + 10), null);
  // Slow again on the re-check: constrained for another week at once.
  storeMeasuredTvTier({ tier: "constrained", appVersion: "1.0.0" }, storage, week + 20);
  assert.equal(readMeasuredTvTier("1.0.0", storage, week + 30), "constrained");
  clearMeasuredTvTier(storage);
  assert.equal(readMeasuredTvTier("1.0.0", storage, week + 30), null);
});

test("a TV that holds its frame rate is reported steady once", () => {
  for (const consecutiveSlowWindows of [1, 2]) {
    let clock = 60000;
    const queue = [];
    let steady = 0;
    const monitor = createFramePaceMonitor({
      onSteady: () => (steady += 1),
      policy: {
        windowMs: 350,
        sampleKeys: 12,
        frameMs: 16.7,
        lateFrameMs: 25,
        slowLostMs: 60,
        consecutiveSlowWindows,
        warmupMs: 0
      },
      now: () => clock,
      requestFrame: (callback) => queue.push(callback)
    });
    for (let key = 0; key < 60; key += 1) {
      monitor.noteKey();
      while (queue.length) {
        clock += 17;
        queue.shift()();
      }
    }
    assert.equal(steady, 1);
  }
});

test("the forced tier accepts only known values and survives broken storage", () => {
  const storage = memoryStorage();
  storage.setItem("nuvio.debug.forceTvTier", "fast");
  assert.equal(readForcedTvTier(storage), null);
  storage.setItem("nuvio.debug.forceTvTier", "full");
  assert.equal(readForcedTvTier(storage), "full");
  const broken = {
    getItem() {
      throw new Error("denied");
    }
  };
  assert.equal(readForcedTvTier(broken), null);
  assert.equal(readMeasuredTvTier("1.0.0", broken), null);
});

test("a recovery watch reports steady only after calm windows, and never slow", () => {
  let clock = 0;
  const queue = [];
  let steady = 0;
  let slow = 0;
  const monitor = createFramePaceMonitor({
    onSteady: () => (steady += 1),
    onSlow: () => (slow += 1),
    policy: {
      windowMs: 350,
      sampleKeys: 12,
      frameMs: 16.7,
      lateFrameMs: 25,
      slowLostMs: Infinity,
      steadyLostMs: 15,
      steadyWindows: 4,
      consecutiveSlowWindows: 2,
      warmupMs: 0
    },
    now: () => clock,
    requestFrame: (callback) => queue.push(callback)
  });
  const press = (keys, frameMs) => {
    for (let key = 0; key < keys; key += 1) {
      monitor.noteKey();
      while (queue.length) {
        clock += frameMs;
        queue.shift()();
      }
    }
  };
  // Lagging under load: stays demoted however long it lasts.
  press(48, 45);
  assert.deepEqual([steady, slow], [0, 0]);
  // Three calm windows, then one busy one: the streak starts over.
  press(36, 17);
  press(12, 45);
  press(36, 17);
  assert.equal(steady, 0);
  press(12, 17);
  assert.equal(steady, 1);
  monitor.stop();
  monitor.noteKey();
  assert.equal(queue.length, 0);
});

test("a discrete commit stall is discarded instead of demoting a TV that otherwise holds its frame rate", () => {
  let clock = 60000;
  const queue = [];
  let slow = null;
  const monitor = createFramePaceMonitor({
    onSlow: (typical) => {
      slow = typical;
    },
    policy: {
      ...TV_FRAME_PACE_POLICY,
      warmupMs: 0,
      slowLostMs: 90,
      consecutiveSlowWindows: 2
    },
    now: () => clock,
    requestFrame: (callback) => queue.push(callback)
  });

  // Each key renders a first frame, then a 500 ms commit/decode stall, then
  // smooth frames. That stall is a discrete workload, not steady frame loss.
  for (let key = 0; key < 40; key += 1) {
    monitor.noteKey();
    clock += 16.7;
    queue.shift()(clock);
    clock += 500;
    queue.shift()(clock);
    while (queue.length) {
      clock += 16.7;
      queue.shift()(clock);
    }
  }

  assert.equal(slow, null);
  assert.equal(monitor.getStats().windowsCompleted, 0, "stalled windows must not count");
});

test("sparse slow samples expire instead of chaining into a demotion", () => {
  let clock = 60000;
  const queue = [];
  let slow = null;
  const monitor = createFramePaceMonitor({
    onSlow: (typical) => {
      slow = typical;
    },
    policy: {
      ...TV_FRAME_PACE_POLICY,
      warmupMs: 0,
      sampleKeys: 2,
      slowLostMs: 60,
      consecutiveSlowWindows: 2,
      sampleMaxAgeMs: 30000
    },
    now: () => clock,
    requestFrame: (callback) => queue.push(callback)
  });
  const slowPress = (keys) => {
    for (let key = 0; key < keys; key += 1) {
      monitor.noteKey();
      while (queue.length) {
        clock += 45;
        queue.shift()(clock);
      }
    }
  };

  // One slow window, then a long idle gap: the old window must not pair with
  // the next one as if the two were consecutive.
  slowPress(2);
  assert.equal(monitor.getStats().slowWindowStreak, 1);
  clock += 35000;
  slowPress(2);
  assert.equal(monitor.getStats().slowWindowStreak, 1);
  assert.equal(slow, null);
});

test("idle recovery trials back off after failed promotions and cap", () => {
  assert.equal(getRecoveryTrialDelayMs(0), TV_RECOVERY_TRIAL_POLICY.initialDelayMs);
  assert.equal(getRecoveryTrialDelayMs(1), 20000);
  assert.equal(getRecoveryTrialDelayMs(2), 40000);
  assert.equal(getRecoveryTrialDelayMs(3), 80000);
  assert.equal(getRecoveryTrialDelayMs(4), 120000);
  assert.equal(getRecoveryTrialDelayMs(20), TV_RECOVERY_TRIAL_POLICY.maxDelayMs);
});

test("an idle recovery trial waits for a quiet, visible Home", () => {
  const ready = {
    route: "home",
    hidden: false,
    trailerPlaying: false,
    loading: false,
    nowMs: 100000,
    lastInputAt: 70000
  };
  assert.equal(shouldAttemptTvRecoveryTrial(ready), true);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, route: "detail" }), false);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, hidden: true }), false);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, ambientShowing: true }), false);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, trailerPlaying: true }), false);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, loading: true }), false);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, lastInputAt: 70001 }), false);
  assert.equal(shouldAttemptTvRecoveryTrial({ ...ready, lastInputAt: 0 }), true);
});
