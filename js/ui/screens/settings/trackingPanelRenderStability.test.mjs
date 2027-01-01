import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

function makeInternalsProxy(overrides = {}) {
  return new Proxy(overrides, {
    get(target, prop) {
      if (prop in target) {
        return target[prop];
      }
      return () => ({});
    }
  });
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

test("SettingsScreen.render keeps settings-slide-panel on section entry and strips it on same-section re-renders", async () => {
  const source = stripModule(
    await readFile(
      new URL("./settingsScreenMethods-12-render-trakt-stats-strip.js", import.meta.url),
      "utf8"
    )
  );

  let activeSectionId = "trakt";
  const context = vm.createContext({
    renderAmbientSection: () => "",
    renderWatchPartySection: () => "",
    internals: makeInternalsProxy({
      ScreenUtils: { routeEnterClass: () => "", indexFocusables() {} },
      getVisibleSections: () => [{ id: "appearance" }, { id: "trakt" }],
      getSettingsSectionById: (id) => ({ id: id || activeSectionId }),
      clamp: (v, min, max) => Math.max(min, Math.min(max, v))
    })
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.api = createSettingsScreenMethods12();`, context);

  let contentWriteCount = 0;
  let contentHtml = "";
  const contentSlot = {
    classList: { add() {}, remove() {} },
    get firstElementChild() {
      return contentHtml ? { tagName: "SECTION" } : null;
    },
    get innerHTML() {
      return contentHtml;
    },
    set innerHTML(val) {
      contentWriteCount += 1;
      contentHtml = String(val);
    }
  };
  const navSlot = {
    innerHTML: "",
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    addEventListener() {},
    removeEventListener() {}
  };
  const dialogSlot = { innerHTML: "" };
  const rootSidebarSlot = { innerHTML: "" };
  const shell = { dataset: {}, classList: { toggle() {} } };
  const container = {
    querySelector(selector) {
      if (selector === ".settings-shell") return shell;
      if (selector === "[data-settings-root-sidebar]") return rootSidebarSlot;
      if (selector === "[data-settings-nav]") return navSlot;
      if (selector === "[data-settings-content]") return contentSlot;
      if (selector === "[data-settings-dialog]") return dialogSlot;
      return null;
    }
  };

  let trackingVersion = 1;
  const screen = Object.assign(Object.create(context.api), {
    isMounted: true,
    settingsMountToken: 1,
    activeSection: "trakt",
    container,
    model: { layout: {}, theme: {} },
    ensureShell() {},
    ensureExpandedState() {},
    persistUiState() {},
    renderNav: () => "<nav></nav>",
    renderOptionDialog: () => "",
    renderTextDialog: () => "",
    bindTextDialogEvents() {},
    applyFocus() {},
    renderTrackingSection() {
      return `<section class="settings-slide-panel settings-trakt-panel settings-tracking-panel">v${trackingVersion}</section>`;
    },
    renderAppearanceSection() {
      return `<div class="appearance-panel">appearance</div>`;
    }
  });

  // 1) Initial entry into trakt retains settings-slide-panel.
  await screen.render({ refreshModel: false });
  assert.equal(contentWriteCount, 1);
  assert.ok(
    contentHtml.includes("settings-slide-panel "),
    "initial render into trakt should keep settings-slide-panel for entry animation"
  );

  // 2) Same-section re-render with updated content strips settings-slide-panel.
  trackingVersion = 2;
  await screen.render({ refreshModel: false });
  assert.equal(contentWriteCount, 2);
  assert.ok(
    !contentHtml.includes("settings-slide-panel"),
    "same-section re-render must strip settings-slide-panel to prevent flicker"
  );
  assert.ok(contentHtml.includes("settings-trakt-panel settings-tracking-panel"));

  // 3) skipUnchangedContent short-circuits using canonical rawSectionHtml (zero DOM writes).
  await screen.render({ refreshModel: false, skipUnchangedContent: true });
  assert.equal(
    contentWriteCount,
    2,
    "skipUnchangedContent must still match rawSectionHtml even after stripping settings-slide-panel from DOM"
  );

  // 4) Switching to another section and returning to trakt restores settings-slide-panel once.
  activeSectionId = "appearance";
  screen.activeSection = "appearance";
  await screen.render({ refreshModel: false });
  assert.equal(contentWriteCount, 3);

  activeSectionId = "trakt";
  screen.activeSection = "trakt";
  await screen.render({ refreshModel: false });
  assert.equal(contentWriteCount, 4);
  assert.ok(
    contentHtml.includes("settings-slide-panel "),
    "returning to trakt from another section should animate entry once"
  );
});

function loadTrackingMethodsContext(overrides = {}) {
  const scheduled = [];
  const timers = new Map();
  let nextTimerId = 1;

  const context = vm.createContext({
    followTrackingSources: (action) => action(),
    console,
    Date,
    setTimeout(fn, delay) {
      const id = nextTimerId++;
      const entry = { id, fn, delay };
      timers.set(id, entry);
      scheduled.push(entry);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval: () => 1,
    clearInterval() {},
    ProfileManager: { getActiveProfileId: () => "1" },
    Router: { getCurrent: () => "settings" },
    I18n: { t: (_key, _params, opts) => opts?.fallback || _key },
    ScreenUtils: {},
    Platform: {},
    focusWithoutScroll() {},
    registerMdbListAccountActions() {},
    MdbListAccount: { connected: () => false, configured: () => false, user: () => null },
    TrackingRatings: { availableSources: () => [], source: () => null, setSource() {} },
    SimklSyncService: { refresh: async () => true, clearCurrentProfile() {} },
    ensureQrCodeLibrary: () => new Promise(() => {}),
    createTraktQrDataUrl: () => "",
    TraktSettingsStore: { get: () => ({}) },
    SimklAnimeIdPreference: {},
    MoreLikeThisSourcePreference: {},
    TraktLibrarySourceMode: {},
    WatchProgressSource: {},
    normalizeTraktContinueWatchingDaysCap: (v) => v,
    TraktAuthService: {
      getCurrentAuthState: () => ({}),
      isAuthenticated: () => false,
      pollDeviceToken: async () => ({ type: "pending" }),
      fetchStats: async () => null
    },
    SimklAuthService: {
      getCurrentAuthState: () => ({}),
      isAuthenticated: () => false,
      pollPin: async () => ({ type: "pending" })
    },
    ...overrides
  });
  context.globalThis = context;
  return { context, scheduled, timers };
}

test("startTraktPolling avoids re-rendering on unchanged pending polls and passes refreshModel: false", async () => {
  const source = stripModule(
    await readFile(new URL("./trackingSettingsMethods.js", import.meta.url), "utf8")
  );

  let traktState = { deviceCode: "dc-1", userCode: "ABCD", pollInterval: 5 };
  const pollResponses = [
    { type: "pending" },
    { type: "pending" },
    { type: "pending" },
    { type: "slow_down", pollIntervalSeconds: 10 },
    { type: "expired" }
  ];
  let pollIdx = 0;

  const { context, scheduled, timers } = loadTrackingMethodsContext({
    TraktAuthService: {
      getCurrentAuthState: () => traktState,
      isAuthenticated: () => false,
      pollDeviceToken: async () => {
        const res = pollResponses[pollIdx++] || { type: "pending" };
        if (res.type === "expired") {
          traktState = { deviceCode: null };
        }
        return res;
      },
      fetchStats: async () => null
    }
  });
  vm.runInContext(`${source}\nglobalThis.api = createTrackingSettingsMethods();`, context);

  const renderCalls = [];
  const screen = Object.assign(Object.create(context.api), {
    isMounted: true,
    activeSection: "trakt",
    traktStatusMessage: "Enter the code on trakt.tv/activate",
    traktErrorMessage: null,
    stopTraktPolling() {
      if (this.traktPollTimer) {
        context.clearTimeout(this.traktPollTimer);
        this.traktPollTimer = null;
      }
    },
    render(opts) {
      renderCalls.push(opts || null);
      return Promise.resolve();
    }
  });

  // 1) Initial poll -> pending (status message changes from activation prompt to "Waiting for approval").
  screen.startTraktPolling();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0]?.refreshModel, false);

  // 2) Second & third pending polls -> status/error unchanged -> zero re-renders.
  const tick2 = scheduled.shift();
  assert.ok(tick2 && timers.has(tick2.id));
  tick2.fn();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 1, "unchanged pending Trakt poll must not call render()");

  const tick3 = scheduled.shift();
  assert.ok(tick3 && timers.has(tick3.id));
  tick3.fn();
  await flushMicrotasks();
  assert.equal(
    renderCalls.length,
    1,
    "subsequent unchanged pending Trakt poll must not call render()"
  );

  // 3) Status changes to slow_down -> renders once with refreshModel: false.
  const tick4 = scheduled.shift();
  tick4.fn();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 2);
  assert.equal(renderCalls[1]?.refreshModel, false);

  // 4) Expired -> renders once with refreshModel: false and stops scheduling.
  const tick5 = scheduled.shift();
  tick5.fn();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 3);
  assert.equal(renderCalls[2]?.refreshModel, false);
  assert.equal(scheduled.length, 0);

  // 5) Approved -> loads stats and renders with refreshModel: false.
  renderCalls.length = 0;
  traktState = { deviceCode: "dc-2", userCode: "EFGH", pollInterval: 5 };
  pollResponses.length = 0;
  pollResponses.push({ type: "approved", username: "alice" });
  pollIdx = 0;
  screen.startTraktPolling(true);
  await flushMicrotasks();
  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0]?.refreshModel, false);
});

test("startSimklPolling avoids re-rendering on unchanged pending polls and passes refreshModel: false", async () => {
  const source = stripModule(
    await readFile(new URL("./trackingSettingsMethods.js", import.meta.url), "utf8")
  );

  let simklState = { userCode: "SIM123", pollInterval: 5 };
  const pollResponses = [
    { type: "pending" },
    { type: "pending" },
    { type: "pending" },
    { type: "expired" }
  ];
  let pollIdx = 0;

  const { context, scheduled, timers } = loadTrackingMethodsContext({
    SimklAuthService: {
      getCurrentAuthState: () => simklState,
      isAuthenticated: () => false,
      pollPin: async () => {
        const res = pollResponses[pollIdx++] || { type: "pending" };
        if (res.type === "expired") {
          simklState = { userCode: null };
        }
        return res;
      }
    }
  });
  vm.runInContext(`${source}\nglobalThis.api = createTrackingSettingsMethods();`, context);

  const renderCalls = [];
  const screen = Object.assign(Object.create(context.api), {
    isMounted: true,
    activeSection: "trakt",
    simklStatusMessage: "Enter the code on Simkl to finish connecting.",
    simklErrorMessage: null,
    render(opts) {
      renderCalls.push(opts || null);
      return Promise.resolve();
    }
  });

  // 1) First pending poll transitions status message -> renders once with refreshModel: false.
  screen.startSimklPolling();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0]?.refreshModel, false);

  // 2) Subsequent unchanged pending polls -> zero re-renders.
  const tick2 = scheduled.shift();
  assert.ok(tick2 && timers.has(tick2.id));
  tick2.fn();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 1, "unchanged pending Simkl poll must not call render()");

  const tick3 = scheduled.shift();
  assert.ok(tick3 && timers.has(tick3.id));
  tick3.fn();
  await flushMicrotasks();
  assert.equal(
    renderCalls.length,
    1,
    "subsequent unchanged pending Simkl poll must not call render()"
  );

  // 3) Expired -> renders once with refreshModel: false and stops.
  const tick4 = scheduled.shift();
  tick4.fn();
  await flushMicrotasks();
  assert.equal(renderCalls.length, 2);
  assert.equal(renderCalls[1]?.refreshModel, false);
  assert.equal(scheduled.length, 0);

  // 4) Approved -> renders once with refreshModel: false.
  renderCalls.length = 0;
  simklState = { userCode: "SIM456", pollInterval: 5 };
  pollResponses.length = 0;
  pollResponses.push({ type: "approved", username: "bob" });
  pollIdx = 0;
  screen.startSimklPolling(true);
  await flushMicrotasks();
  assert.equal(renderCalls.length, 1);
  assert.equal(renderCalls[0]?.refreshModel, false);
});

test("Clicking the Trakt row starts device auth and focuses the expanded QR card", async () => {
  const source = stripModule(
    await readFile(new URL("./trackingSettingsMethods.js", import.meta.url), "utf8")
  );

  let traktState = {};
  let startCalls = 0;
  const { context } = loadTrackingMethodsContext({
    MdbListAccount: { connected: () => false, configured: () => false, user: () => null },
    TraktAuthService: {
      hasRequiredCredentials: () => true,
      getCurrentAuthState: () => traktState,
      isAuthenticated: () => false,
      startDeviceAuth: async () => {
        startCalls += 1;
        traktState = {
          deviceCode: "dc-1",
          userCode: "ABCD",
          verificationUrl: "https://trakt.tv/activate",
          expiresAt: Date.now() + 60_000,
          pollInterval: 5
        };
        return traktState;
      },
      pollDeviceToken: async () => ({ type: "pending" }),
      fetchStats: async () => null,
      disconnect: async () => {
        traktState = {};
      }
    }
  });
  vm.runInContext(`${source}\nglobalThis.api = createTrackingSettingsMethods();`, context);

  const screen = Object.assign(Object.create(context.api), {
    isMounted: true,
    activeSection: "trakt",
    actionMap: new Map(),
    expandedProvider: null,
    traktStats: null,
    traktStatsLoading: false,
    startTraktClock() {},
    stopTraktPolling() {},
    renderActionRow({ focusKey, title, subtitle = "" }) {
      return `<button data-focus-key="${focusKey}" data-route-action>${title}${subtitle}</button>`;
    },
    renderToggleRow({ focusKey }) {
      return `<button data-focus-key="${focusKey}"></button>`;
    },
    renderTraktStatsStrip: () => "",
    render() {
      return Promise.resolve();
    }
  });

  const html = screen.renderTrackingSection();
  assert.ok(html.includes('data-focus-key="tracking:trakt"'));
  await screen.actionMap.get("tracking:trakt")();
  assert.equal(startCalls, 1, "clicking Trakt row must start device auth");
  assert.equal(screen.expandedProvider, "trakt");
  assert.equal(screen.contentFocusKey, "tracking:traktCancel");

  const waitingHtml = screen.renderTrackingTraktAccount(traktState, false, true);
  assert.ok(waitingHtml.includes('data-focus-key="tracking:traktCancel"'));
  assert.ok(waitingHtml.includes("ABCD"));

  await screen.actionMap.get("tracking:traktCancel")();
  assert.equal(screen.expandedProvider, null);
  assert.equal(screen.contentFocusKey, "tracking:trakt");
  assert.equal(traktState.deviceCode, undefined);
});

test("Clicking the Simkl row starts pin auth and focuses the expanded card", async () => {
  const source = stripModule(
    await readFile(new URL("./trackingSettingsMethods.js", import.meta.url), "utf8")
  );

  let simklState = {};
  let startCalls = 0;
  let cancelCalls = 0;
  const { context } = loadTrackingMethodsContext({
    MdbListAccount: { connected: () => false, configured: () => false, user: () => null },
    SimklAuthService: {
      hasRequiredCredentials: () => true,
      getCurrentAuthState: () => simklState,
      isAuthenticated: () => false,
      startPinAuth: async () => {
        startCalls += 1;
        simklState = {
          userCode: "SIM123",
          verificationUrl: "https://simkl.com/pin",
          expiresAt: Date.now() + 60_000,
          pollInterval: 5
        };
        return simklState;
      },
      pollPin: async () => ({ type: "pending" }),
      cancelPinAuth: () => {
        cancelCalls += 1;
        simklState = {};
      }
    }
  });
  vm.runInContext(`${source}\nglobalThis.api = createTrackingSettingsMethods();`, context);

  const screen = Object.assign(Object.create(context.api), {
    isMounted: true,
    activeSection: "trakt",
    actionMap: new Map(),
    expandedProvider: null,
    startTraktClock() {},
    stopTraktPolling() {},
    renderActionRow({ focusKey, title, subtitle = "" }) {
      return `<button data-focus-key="${focusKey}" data-route-action>${title}${subtitle}</button>`;
    },
    renderToggleRow({ focusKey }) {
      return `<button data-focus-key="${focusKey}"></button>`;
    },
    renderTraktStatsStrip: () => "",
    render() {
      return Promise.resolve();
    }
  });

  screen.renderTrackingSection();
  await screen.actionMap.get("tracking:simkl")();
  assert.equal(startCalls, 1, "clicking Simkl row must start pin auth");
  assert.equal(screen.expandedProvider, "simkl");
  assert.equal(screen.contentFocusKey, "tracking:simklCancel");

  const waitingHtml = screen.renderTrackingSimklAccount(simklState, false, true);
  assert.ok(waitingHtml.includes('data-focus-key="tracking:simklCancel"'));
  assert.ok(waitingHtml.includes("SIM123"));

  screen.actionMap.get("tracking:simklCancel")();
  assert.equal(cancelCalls, 1);
  assert.equal(screen.expandedProvider, null);
  assert.equal(screen.contentFocusKey, "tracking:simkl");
});

test("Tracking account cards render countdown attributes and updateTraktCountdowns updates them in place", async () => {
  const source = stripModule(
    await readFile(new URL("./trackingSettingsMethods.js", import.meta.url), "utf8")
  );

  const now = Date.now();
  const traktState = {
    username: "alice",
    createdAt: Math.floor(now / 1000),
    expiresIn: 3665,
    expiresAt: now + 125_000,
    userCode: "CODE1"
  };
  const simklState = {
    expiresAt: now + 305_000,
    userCode: "PIN1"
  };

  const { context } = loadTrackingMethodsContext({
    TraktAuthService: {
      getCurrentAuthState: () => traktState,
      isAuthenticated: () => false
    },
    SimklAuthService: {
      getCurrentAuthState: () => simklState,
      isAuthenticated: () => false
    }
  });
  vm.runInContext(`${source}\nglobalThis.api = createTrackingSettingsMethods();`, context);

  const traktDeviceNode = { textContent: "" };
  const traktTokenNode = { textContent: "" };
  const simklDeviceNode = { textContent: "" };
  let renderCalls = 0;

  const screen = Object.assign(Object.create(context.api), {
    traktStats: null,
    traktStatsLoading: false,
    renderActionRow: () => "",
    renderTraktStatsStrip: () => "",
    render() {
      renderCalls += 1;
      return Promise.resolve();
    },
    container: {
      querySelector(selector) {
        if (selector === "[data-trakt-device-countdown]") return traktDeviceNode;
        if (selector === "[data-trakt-token-countdown]") return traktTokenNode;
        if (selector === "[data-simkl-device-countdown]") return simklDeviceNode;
        return null;
      }
    }
  });

  const traktConnectedHtml = screen.renderTrackingTraktAccount(traktState, true, false);
  assert.ok(
    traktConnectedHtml.includes("<span data-trakt-token-countdown>"),
    "connected Trakt card must include data-trakt-token-countdown span"
  );

  const traktWaitingHtml = screen.renderTrackingTraktAccount(traktState, false, true);
  assert.ok(
    traktWaitingHtml.includes("<span data-trakt-device-countdown>"),
    "waiting Trakt card must include data-trakt-device-countdown span"
  );

  const simklWaitingHtml = screen.renderTrackingSimklAccount(simklState, false, true);
  assert.ok(
    simklWaitingHtml.includes("<span data-simkl-device-countdown>"),
    "waiting Simkl card must include data-simkl-device-countdown span"
  );

  screen.updateTraktCountdowns();
  assert.equal(renderCalls, 0);
  assert.match(traktDeviceNode.textContent, /^2m \d+s$/);
  assert.match(traktTokenNode.textContent, /^1h 1m$/);
  assert.match(simklDeviceNode.textContent, /^5m \d+s$/);
});
