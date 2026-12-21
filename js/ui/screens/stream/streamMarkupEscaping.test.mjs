import assert from "node:assert/strict";
import test from "node:test";
import * as cheerio from "cheerio";

const storageMap = new Map();
globalThis.localStorage = {
  getItem: (key) => (storageMap.has(String(key)) ? storageMap.get(String(key)) : null),
  setItem: (key, value) => storageMap.set(String(key), String(value)),
  removeItem: (key) => storageMap.delete(String(key)),
  key: (index) => Array.from(storageMap.keys())[index] ?? null,
  get length() {
    return storageMap.size;
  }
};

globalThis.HTMLElement = class HTMLElement {};
globalThis.HTMLImageElement = class HTMLImageElement {};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty: () => {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: {
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {}
};

globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  navigator: { language: "en-US", languages: ["en-US"] }
};

const { createStreamScreenMethods09 } = await import("./streamScreenMethods-09-render.js");

test("Stream keeps addon logo and backdrop payloads inside their intended attributes", () => {
  const logoPayload = 'x" onerror="alert(1)';
  const backdropPayload = 'x"><img src=x onerror=alert(1)><div style="';
  const container = {
    innerHTML: "",
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const screen = {
    ...createStreamScreenMethods09(),
    container,
    params: { logo: logoPayload, backdrop: backdropPayload },
    focusState: { zone: "card", row: 0 },
    listScrollTop: 0,
    streamUserMovedFocus: false,
    streamVirtualFocusReset: false,
    autoResumeUiActive: false,
    cancelScheduledRender() {},
    getHeaderMeta: () => ({
      isSeries: false,
      title: "Demo",
      subtitle: "",
      episodeLabel: "",
      detailLine: "",
      resumeLabel: ""
    }),
    getBackdropUrl: () => backdropPayload,
    buildSourceChipMarkup: () => "",
    getFilteredStreams: () => [],
    hasPendingSourceLoads: () => false,
    shouldUseStreamVirtualization: () => false,
    renderContinueWatchingResumeOverlay: () => "",
    renderAutoPlayOverlay: () => "",
    restoreScrollPosition() {},
    hydrateVisibleStreamBadges() {},
    bindAddonLogoFallbacks() {},
    applyFocus() {},
    bindListScrollState() {}
  };

  const previousWarn = console.warn;
  console.warn = () => {};
  try {
    screen.render();
  } finally {
    console.warn = previousWarn;
  }

  const $ = cheerio.load(container.innerHTML);
  assert.equal($("img").length, 1, "backdrop must not create an injected image element");
  const logo = $(".stream-route-logo");
  assert.equal(logo.length, 1);
  assert.equal(logo.attr("src"), logoPayload);
  assert.equal(logo.attr("onerror"), undefined);
  assert.equal($(".stream-route-backdrop").length, 1);
});

const [
  { createStreamScreenMethods05 },
  { PlayerSettingsStore },
  { StreamPreferencesStore },
  { addonRepository },
  { Router }
] = await Promise.all([
  import("./streamScreenMethods-05-maybe-auto-resume-stream.js"),
  import("../../../data/local/playerSettingsStore.js"),
  import("../../../data/local/streamPreferencesStore.js"),
  import("../../../data/repository/addonRepository.js"),
  import("../../navigation/routerState.js")
]);

function withStreamAutoPlaySettings(settings, run) {
  const previousGet = PlayerSettingsStore.get;
  const previousLatest = StreamPreferencesStore.getLatestForContent;
  const previousAddons = addonRepository.getCachedInstalledAddons;
  const previousCurrent = Router.getCurrent;
  PlayerSettingsStore.get = () => settings;
  StreamPreferencesStore.getLatestForContent = () => settings.savedPreference || null;
  addonRepository.getCachedInstalledAddons = () => [];
  Router.getCurrent = () => "stream";
  return Promise.resolve()
    .then(run)
    .finally(() => {
      PlayerSettingsStore.get = previousGet;
      StreamPreferencesStore.getLatestForContent = previousLatest;
      addonRepository.getCachedInstalledAddons = previousAddons;
      Router.getCurrent = previousCurrent;
    });
}

function createDirectAutoPlayScreen(extra = {}) {
  return {
    ...createStreamScreenMethods05(),
    params: { itemId: "tt1", itemTitle: "Demo" },
    streams: [],
    sourceChips: [],
    addonFilter: "all",
    loading: true,
    directAutoPlayFlowEnabled: false,
    directAutoPlayOverlayActive: false,
    directAutoPlayMessage: "",
    autoResumeUiActive: false,
    autoResumeAttempted: false,
    autoPlayAttempted: false,
    autoPlaySelectionReady: true,
    autoPlayTimeoutUnlimited: false,
    requestRender() {},
    getPartySharedEntry: () => null,
    ...extra
  };
}

test("direct auto-play starts on the loading overlay for FIRST_STREAM and hides no-play regex flows", async () => {
  await withStreamAutoPlaySettings(
    {
      streamAutoPlayMode: "FIRST_STREAM",
      streamAutoPlayTimeoutSeconds: 3,
      showPlayerLoadingStatus: true
    },
    () => {
      const screen = createDirectAutoPlayScreen();
      screen.initializeDirectAutoPlayFlow();
      assert.equal(screen.directAutoPlayFlowEnabled, true);
      assert.equal(screen.directAutoPlayOverlayActive, true);
      assert.equal(screen.directAutoPlayMessage, "Finding stream source");
      screen.cancelAutoPlayHardTimeout();
    }
  );

  await withStreamAutoPlaySettings(
    {
      streamAutoPlayMode: "REGEX_MATCH",
      streamAutoPlayRegex: "  ",
      streamAutoPlayTimeoutSeconds: 3,
      showPlayerLoadingStatus: true
    },
    () => {
      const screen = createDirectAutoPlayScreen();
      screen.initializeDirectAutoPlayFlow();
      assert.equal(screen.directAutoPlayFlowEnabled, false);
      assert.equal(screen.directAutoPlayOverlayActive, false);
    }
  );

  await withStreamAutoPlaySettings(
    {
      streamAutoPlayMode: "MANUAL",
      streamAutoPlayReuseBingeGroup: true,
      streamAutoPlayPreferBingeGroupForNextEpisode: true,
      savedPreference: { bingeGroup: "group-1" },
      streamAutoPlayTimeoutSeconds: 3,
      showPlayerLoadingStatus: false
    },
    () => {
      const screen = createDirectAutoPlayScreen();
      screen.initializeDirectAutoPlayFlow();
      assert.equal(screen.directAutoPlayFlowEnabled, true);
      assert.equal(screen.directAutoPlayOverlayActive, true);
      assert.equal(screen.directAutoPlayMessage, "");
      screen.cancelAutoPlayHardTimeout();
    }
  );

  await withStreamAutoPlaySettings(
    { streamAutoPlayMode: "FIRST_STREAM", streamAutoPlayTimeoutSeconds: 3 },
    () => {
      const manual = createDirectAutoPlayScreen({
        params: { itemId: "tt1", manualSelection: true }
      });
      manual.initializeDirectAutoPlayFlow();
      assert.equal(manual.directAutoPlayOverlayActive, false);

      const returning = createDirectAutoPlayScreen();
      returning.initializeDirectAutoPlayFlow({ returningFromPlayer: true });
      assert.equal(returning.directAutoPlayOverlayActive, false);
    }
  );
});

test("Stream direct auto-play renders the Android loading overlay instead of the source screen", () => {
  const container = {
    innerHTML: "",
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const screen = {
    ...createDirectAutoPlayScreen(),
    ...createStreamScreenMethods09(),
    container,
    renderedMarkup: "",
    params: {
      itemTitle: "Demo",
      logo: 'x" onerror="alert(1)',
      backdrop: "https://img.test/backdrop.jpg"
    },
    directAutoPlayOverlayActive: true,
    directAutoPlayMessage: "Finding stream source",
    getBackdropUrl: () => "https://img.test/backdrop.jpg",
    bindStreamLoadingOverlayFallback() {},
    cancelScheduledRender() {}
  };

  screen.render();

  const $ = cheerio.load(container.innerHTML);
  assert.equal($(".stream-route-loading-overlay").length, 1);
  assert.equal($(".stream-route-content").length, 0);
  assert.equal($(".stream-route-list").length, 0);
  assert.equal($(".player-loading-identity.has-logo").length, 1);
  assert.equal($(".player-loading-title").text(), "Demo");
  assert.equal($(".player-loading-status").text(), "Finding stream source");
  assert.equal($(".player-loading-logo-base").attr("src"), 'x" onerror="alert(1)');
  assert.equal($(".player-loading-logo-base").attr("onerror"), undefined);
  assert.match($(".player-loading-backdrop").attr("style") || "", /backdrop\.jpg/);
});

test("direct auto-play launches the selected stream and falls back to the picker when nothing matches", async () => {
  const stream = {
    id: "stream-1",
    name: "Stream 1",
    url: "https://media.test/stream.mp4",
    addonName: "Addon"
  };
  await withStreamAutoPlaySettings(
    {
      streamAutoPlayMode: "FIRST_STREAM",
      streamAutoPlaySource: "ALL_SOURCES",
      streamAutoPlayTimeoutSeconds: 0,
      showPlayerLoadingStatus: true
    },
    () => {
      const plays = [];
      const screen = createDirectAutoPlayScreen({
        streams: [stream],
        directAutoPlayFlowEnabled: true,
        directAutoPlayOverlayActive: true,
        getFilteredStreams: () => [stream],
        playStream: (id, options) => {
          plays.push({ id, options });
        }
      });
      screen.maybeAutoPlayStream();
      assert.deepEqual(plays, [{ id: "stream-1", options: { autoSelected: true } }]);
      assert.equal(screen.autoPlayAttempted, true);
      assert.equal(screen.directAutoPlayOverlayActive, true);
    }
  );

  await withStreamAutoPlaySettings(
    {
      streamAutoPlayMode: "FIRST_STREAM",
      streamAutoPlaySource: "ALL_SOURCES",
      streamAutoPlayTimeoutSeconds: 0,
      showPlayerLoadingStatus: true
    },
    () => {
      let renders = 0;
      const screen = createDirectAutoPlayScreen({
        streams: [stream],
        directAutoPlayFlowEnabled: true,
        directAutoPlayOverlayActive: true,
        getFilteredStreams: () => [],
        requestRender() {
          renders += 1;
        }
      });
      screen.maybeAutoPlayStream();
      assert.equal(screen.directAutoPlayFlowEnabled, false);
      assert.equal(screen.directAutoPlayOverlayActive, false);
      assert.equal(screen.autoPlayAttempted, true);
      assert.equal(renders, 1);
    }
  );

  await withStreamAutoPlaySettings(
    {
      streamAutoPlayMode: "FIRST_STREAM",
      streamAutoPlaySource: "ALL_SOURCES",
      streamAutoPlayTimeoutSeconds: 0,
      showPlayerLoadingStatus: true
    },
    () => {
      let renders = 0;
      const screen = createDirectAutoPlayScreen({
        streams: [],
        directAutoPlayFlowEnabled: true,
        directAutoPlayOverlayActive: true,
        requestRender() {
          renders += 1;
        }
      });
      screen.maybeAutoPlayStream({ allLoaded: true });
      assert.equal(screen.directAutoPlayOverlayActive, false);
      assert.equal(renders, 1);
    }
  );
});
