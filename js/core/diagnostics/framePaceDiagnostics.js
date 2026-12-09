// The frame-pace monitor can demote a TV while Home is also hydrating artwork,
// releasing evicted rows or running a deferred render. That work is billed as
// animation loss by the window, so a demotion needs both numbers and the Home
// work that overlapped it. Kept separate from the monitor so the diagnostics
// stay read-only and never change the tier policy.

let homeActivityProvider = null;
let lastDemotion = null;

export function setFramePaceHomeActivityProvider(provider) {
  homeActivityProvider = typeof provider === "function" ? provider : null;
}

export function buildHomeActivitySnapshot(screen, artwork = null) {
  if (!screen) {
    return null;
  }
  const artworkQueued = Math.max(0, Number(artwork?.queued) || 0);
  const artworkActive = Math.max(0, Number(artwork?.active) || 0);
  return {
    initialLoad: Boolean(screen.isInitialHomeLoading),
    render: Boolean(screen.homeRenderTimer || screen.homeRenderFrame),
    hydration: Boolean(
      screen.homeLazyImageHydrationRaf ||
      screen.homeLazyImageHydrationSettleTimer ||
      screen.homeLazyImageQuietPrefetchTimer ||
      screen.homeLazyImageCommitRaf ||
      artworkActive > 0
    ),
    eviction: Boolean(screen.homeLazyImageEvictTimer || screen.homeLazyImageEvictMaxTimer),
    artworkQueued,
    artworkActive
  };
}

export function readHomeActivitySnapshot() {
  if (!homeActivityProvider) {
    return null;
  }
  try {
    const activity = homeActivityProvider();
    return activity && typeof activity === "object" ? activity : null;
  } catch (_error) {
    return null;
  }
}

function formatSamples(values) {
  if (!Array.isArray(values) || !values.length) {
    return "none";
  }
  return values.map((value) => Math.round(Number(value) || 0)).join(", ");
}

function roundMs(value) {
  return Math.round(Number(value) || 0);
}

export function formatFramePaceContext(stats = {}, homeActivity = null) {
  const parts = [
    `windows=${Number(stats?.windowsCompleted) || 0}`,
    `slowStreak=${Number(stats?.slowWindowStreak) || 0}`,
    `median=${roundMs(stats?.lastMedianMs)}ms`,
    `samples=[${formatSamples(stats?.lastSamples)}]`
  ];
  if (Array.isArray(stats?.samples) && stats.samples.length) {
    parts.push(`pending=[${formatSamples(stats.samples)}]`);
  }
  if (homeActivity) {
    parts.push(
      `home initialLoad=${homeActivity.initialLoad ? "yes" : "no"}`,
      `render=${homeActivity.render ? "yes" : "no"}`,
      `hydration=${homeActivity.hydration ? "yes" : "no"}`,
      `eviction=${homeActivity.eviction ? "yes" : "no"}`,
      `artwork=${Number(homeActivity.artworkQueued) || 0}q/${Number(homeActivity.artworkActive) || 0}a`
    );
  } else {
    parts.push("home=unknown");
  }
  return `Frame pace: ${parts.join(" ")}`;
}

export function recordFramePaceDemotion({ lostMs = 0, stats = {}, homeActivity = null } = {}) {
  lastDemotion = {
    at: Date.now(),
    lostMs: roundMs(lostMs),
    stats: {
      windowsCompleted: Number(stats?.windowsCompleted) || 0,
      slowWindowStreak: Number(stats?.slowWindowStreak) || 0,
      lastMedianMs: roundMs(stats?.lastMedianMs),
      lastSamples: Array.isArray(stats?.lastSamples) ? stats.lastSamples.slice() : []
    },
    homeActivity: homeActivity ? { ...homeActivity } : null
  };
  return formatFramePaceContext(stats, homeActivity);
}

export function getFramePaceStatsView() {
  const monitor = globalThis.__NUVIO_FRAME_PACE__;
  const stats = typeof monitor?.getStats === "function" ? monitor.getStats() : null;
  if (!stats) {
    return "";
  }
  const lines = [formatFramePaceContext(stats, readHomeActivitySnapshot())];
  if (lastDemotion) {
    lines.push(`Last demotion (${lastDemotion.lostMs} ms lost per key)`);
    lines.push(formatFramePaceContext(lastDemotion.stats, lastDemotion.homeActivity));
  }
  return lines.join("\n");
}
