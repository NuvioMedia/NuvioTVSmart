import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { selectAutoPlayStream } from "../js/core/streams/streamAutoPlaySelector.js";
import { orderStreamsByAddonOrder } from "../js/core/streams/streamOrdering.js";

const NEXT_EPISODE = { videoId: "tt1:1:2", season: 1, episode: 2, hasAired: true };
const PLUGIN_GROUP = "local-plugin-easystreams|1080p";

async function loadMethods(streamRepository, overrides = {}) {
  const [cardSource, autoplaySource] = await Promise.all([
    readFile(
      new URL(
        "../js/ui/screens/player/playerScreenMethods-22-should-show-next-episode-card.js",
        import.meta.url
      ),
      "utf8"
    ),
    readFile(
      new URL(
        "../js/ui/screens/player/playerScreenMethods-23-maybe-autoplay-next-episode.js",
        import.meta.url
      ),
      "utf8"
    )
  ]);
  const internals = {
    PlayerController: {},
    shouldTreatAsNaturalPlaybackCompletion: () => true,
    PlayerSettingsStore: {
      get: () => ({ preloadNextEpisodeSources: true }),
      getSnapshot: () => ({ preloadNextEpisodeSources: true })
    },
    Router: {},
    shouldShowNextEpisodeCardRule: () => true,
    normalizeItemType: (value) => String(value || "series").toLowerCase(),
    isSeriesItemType: () => true,
    streamRepository,
    MediaServerRepository: { preferredStreamSourceNames: () => [] },
    addonRepository: { getInstalledAddons: async () => [] },
    selectAutoPlayStream: () => null,
    orderStreamsByAddonOrder: (streams) => streams,
    DebridStreamPresentation: { isDirectDebrid: () => false },
    shouldEnterStillWatchingPrompt: () => false,
    NEXT_EPISODE_SOURCE_RESOLVE_TIMEOUT_MS: 1000,
    flattenStreamGroups: (result) =>
      result?.status === "success"
        ? (result.data || []).flatMap((group) => group.streams || [])
        : [],
    mergeStreamItems: (left, right) => [...left, ...right],
    ...overrides
  };
  const context = vm.createContext({
    internals,
    setTimeout,
    clearTimeout,
    USENET_GROUP_NAME: "Built-in Usenet",
    buildNextFilename: () => null,
    scraperIdFromPluginBingeGroup: (group) =>
      String(group || "").startsWith("local-plugin-")
        ? String(group).slice("local-plugin-".length).split("|")[0]
        : null
  });
  const strip = (source) => source.replace(/^import .*$/gm, "").replace(/^export /gm, "");
  vm.runInContext(
    `${strip(cardSource)}\n${strip(autoplaySource)}\nthis.methods = { ...createPlayerScreenMethods22(), ...createPlayerScreenMethods23() };`,
    context
  );
  return context.methods;
}

function buildScreen(methods, { bingeGroup = "" }) {
  const screen = Object.create(methods);
  Object.assign(screen, {
    params: { itemType: "series" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    nextEpisodePrefetchAttemptedKey: "",
    renderCount: 0,
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    shouldPrefetchNextEpisodeStreams: () => true,
    getCurrentStreamBingeGroup: () => bingeGroup
  });
  // The card render calls the prefetch guard again, which is where the
  // finished plugin-only search used to be restarted forever.
  screen.renderNextEpisodeCard = () => {
    screen.renderCount += 1;
    assert.ok(screen.renderCount < 50, "the card render must not restart the prefetch forever");
    screen.ensureNextEpisodeStreamsPrefetch();
  };
  return screen;
}

function repository(onFetch) {
  const repository = {
    calls: 0,
    setLocalPluginSearchPaused() {},
    async getStreamsFromAllAddons() {
      repository.calls += 1;
      return onFetch(repository.calls);
    }
  };
  return repository;
}

const flushed = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a finished plugin-only prefetch is reused, not restarted by the card render", async () => {
  const repo = repository(() => ({
    status: "success",
    data: [{ addonName: "EasyStreams", streams: [{ url: "https://example.test/s1e2.mkv" }] }]
  }));
  const methods = await loadMethods(repo);
  const screen = buildScreen(methods, { bingeGroup: PLUGIN_GROUP });

  screen.ensureNextEpisodeStreamsPrefetch();
  await flushed();

  assert.equal(repo.calls, 1);
  assert.equal(screen.renderCount, 1);
  assert.deepEqual(
    [...screen.streamCandidatesByVideoId.keys()],
    [screen.getStreamCacheKey(NEXT_EPISODE.videoId, "series", 1, 2, true)],
    "the plugin-only result is stored under the plugin-aware key"
  );
  assert.equal(screen.hasCachedPlayableStreamsForNextEpisode(), true);

  screen.ensureNextEpisodeStreamsPrefetch();
  await flushed();
  assert.equal(repo.calls, 1, "the next UI tick must not search again");
  assert.equal(screen.renderCount, 1);
});

test("an empty next-episode search is attempted once, like Android's preload flag", async () => {
  const repo = repository(() => ({ status: "success", data: [] }));
  const methods = await loadMethods(repo);
  const screen = buildScreen(methods, { bingeGroup: PLUGIN_GROUP });

  for (let tick = 0; tick < 5; tick += 1) {
    screen.ensureNextEpisodeStreamsPrefetch();
    await flushed();
  }

  assert.equal(repo.calls, 1);
  assert.equal(screen.renderCount, 1);
});

test("an addon prefetch keeps the plain cache key and is reused", async () => {
  const repo = repository(() => ({
    status: "success",
    data: [{ addonName: "Addon", streams: [{ url: "https://example.test/s1e2.mkv" }] }]
  }));
  const methods = await loadMethods(repo);
  const screen = buildScreen(methods, { bingeGroup: "" });

  screen.ensureNextEpisodeStreamsPrefetch();
  await flushed();
  screen.ensureNextEpisodeStreamsPrefetch();
  await flushed();

  assert.equal(repo.calls, 1);
  assert.equal(screen.renderCount, 1);
  assert.deepEqual(
    [...screen.streamCandidatesByVideoId.keys()],
    [screen.getStreamCacheKey(NEXT_EPISODE.videoId, "series", 1, 2, false)]
  );
});

test("next-episode auto-play prioritizes the addon that played the current episode", async () => {
  const methods = await loadMethods(repository(() => ({ status: "success", data: [] })), {
    selectAutoPlayStream,
    orderStreamsByAddonOrder
  });
  const screen = Object.create(methods);
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "AddonA",
      behaviorHints: { filename: "Show.S01E01.mkv" }
    }),
    getCurrentStreamBingeGroup: () => "",
    getCurrentStreamAddonName: () => "AddonA"
  });
  const settings = {
    autoplayNextEpisode: true,
    streamAutoPlayMode: "FIRST_STREAM",
    streamAutoPlaySource: "ALL_SOURCES",
    streamAutoPlayTimeoutSeconds: 10,
    streamAutoPlayPreferBingeGroupForNextEpisode: true
  };
  const streams = [
    { addonName: "AddonB", name: "B", title: "B", url: "https://b.test/s01e02.mkv" },
    { addonName: "AddonA", name: "A", title: "A", url: "https://a.test/s01e02.mkv" }
  ];
  const selected = await screen.selectNextEpisodeStreamByAutoPlayPolicy(streams, settings, {
    installedAddonNames: new Set(["AddonA", "AddonB"])
  });
  assert.equal(selected.addonName, "AddonA");
  const disabled = await screen.selectNextEpisodeStreamByAutoPlayPolicy(
    streams,
    { ...settings, streamAutoPlayPreferBingeGroupForNextEpisode: false },
    { installedAddonNames: new Set(["AddonA", "AddonB"]) }
  );
  assert.equal(disabled.addonName, "AddonB");
});

test("next-episode search holds a binge-group pick until the watched addon answers", async () => {
  const methods = await loadMethods(repository(() => ({ status: "success", data: [] })), {
    selectAutoPlayStream,
    orderStreamsByAddonOrder,
    addonRepository: {
      getInstalledAddons: async () => [{ displayName: "AddonA" }, { displayName: "AddonB" }]
    }
  });
  const screen = Object.create(methods);
  const streamsA = [
    {
      addonName: "AddonA",
      name: "A",
      title: "A",
      url: "https://a.test/s01e02.mkv",
      behaviorHints: { bingeGroup: "shared" }
    }
  ];
  const streamsB = [
    {
      addonName: "AddonB",
      name: "B",
      title: "B",
      url: "https://b.test/s01e02.mkv",
      behaviorHints: { bingeGroup: "shared" }
    }
  ];
  screen.getPlayableStreamsForVideo = async (videoId, itemType, options = {}) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    options.onChunk?.(streamsB);
    await new Promise((resolve) => setTimeout(resolve, 15));
    options.onChunk?.(streamsA);
    return [...streamsA, ...streamsB];
  };
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "AddonA",
      behaviorHints: { filename: "Show.S01E01.mkv", bingeGroup: "shared" }
    }),
    getCurrentStreamBingeGroup: () => "shared",
    getCurrentStreamAddonName: () => "AddonA"
  });
  const settings = {
    autoplayNextEpisode: true,
    streamAutoPlayMode: "MANUAL",
    streamAutoPlaySource: "ALL_SOURCES",
    streamAutoPlayTimeoutSeconds: 5,
    streamAutoPlayNextEpisodeFallbackEnabled: true,
    streamAutoPlayPreferBingeGroupForNextEpisode: true
  };
  const result = await screen.resolveNextEpisodeStreamByAutoPlayPolicy(
    NEXT_EPISODE,
    "series",
    settings
  );
  assert.equal(result.selectedStream?.addonName, "AddonA");
});

test("next-episode search waits for the timeout before picking a non-binge watched addon", async () => {
  const methods = await loadMethods(repository(() => ({ status: "success", data: [] })), {
    selectAutoPlayStream,
    orderStreamsByAddonOrder,
    addonRepository: {
      getInstalledAddons: async () => [{ displayName: "AddonA" }, { displayName: "AddonB" }]
    }
  });
  const screen = Object.create(methods);
  const streamsA = [
    {
      addonName: "AddonA",
      name: "A",
      title: "A",
      url: "https://a.test/s01e02.mkv",
      behaviorHints: { filename: "Show.S01E02.mkv" }
    }
  ];
  const streamsB = [
    {
      addonName: "AddonB",
      name: "B",
      title: "B",
      url: "https://b.test/s01e02.mkv",
      behaviorHints: { filename: "Show.S01E02.mkv" }
    }
  ];
  screen.getPlayableStreamsForVideo = (_videoId, _itemType, options = {}) => {
    options.onChunk?.(streamsB);
    setTimeout(() => options.onChunk?.([...streamsB, ...streamsA]), 5);
    // Keep the search open as if slower addons were still answering.
    return new Promise(() => {});
  };
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "AddonA",
      behaviorHints: { filename: "Show.S01E01.mkv" }
    }),
    getCurrentStreamBingeGroup: () => "",
    getCurrentStreamAddonName: () => "AddonA"
  });
  const settings = {
    autoplayNextEpisode: true,
    streamAutoPlayMode: "MANUAL",
    streamAutoPlaySource: "ALL_SOURCES",
    streamAutoPlayTimeoutSeconds: 1,
    streamAutoPlayPreferBingeGroupForNextEpisode: true
  };
  let settled = false;
  const pending = screen
    .resolveNextEpisodeStreamByAutoPlayPolicy(NEXT_EPISODE, "series", settings)
    .then((value) => {
      settled = true;
      return value;
    });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(settled, false, "a non-binge source must not end the held search early");
  const result = await pending;
  assert.equal(result.selectedStream?.addonName, "AddonA");
});

test("next-episode search falls back to another answered addon when the timeout ends", async () => {
  const methods = await loadMethods(repository(() => ({ status: "success", data: [] })), {
    selectAutoPlayStream,
    orderStreamsByAddonOrder,
    addonRepository: {
      getInstalledAddons: async () => [{ displayName: "AddonA" }, { displayName: "AddonB" }]
    }
  });
  const screen = Object.create(methods);
  const streamsB = [
    {
      addonName: "AddonB",
      name: "B",
      title: "B",
      url: "https://b.test/s01e02.mkv",
      behaviorHints: { filename: "Show.S01E02.mkv" }
    }
  ];
  screen.getPlayableStreamsForVideo = (_videoId, _itemType, options = {}) => {
    options.onChunk?.(streamsB);
    // Keep the search open as if AddonA were still answering.
    return new Promise(() => {});
  };
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "AddonA",
      behaviorHints: { filename: "Show.S01E01.mkv" }
    }),
    getCurrentStreamBingeGroup: () => "",
    getCurrentStreamAddonName: () => "AddonA"
  });
  const settings = {
    autoplayNextEpisode: true,
    streamAutoPlayMode: "MANUAL",
    streamAutoPlaySource: "ALL_SOURCES",
    streamAutoPlayTimeoutSeconds: 1,
    streamAutoPlayPreferBingeGroupForNextEpisode: true
  };
  const result = await screen.resolveNextEpisodeStreamByAutoPlayPolicy(
    NEXT_EPISODE,
    "series",
    settings
  );
  assert.equal(result.selectedStream?.addonName, "AddonB");
});

test("a watched addon outside the search sources does not hold a binge-group pick", async () => {
  const methods = await loadMethods(repository(() => ({ status: "success", data: [] })), {
    selectAutoPlayStream,
    orderStreamsByAddonOrder,
    addonRepository: { getInstalledAddons: async () => [{ displayName: "AddonB" }] }
  });
  const screen = Object.create(methods);
  const streamsB = [
    {
      addonName: "AddonB",
      name: "B",
      title: "B",
      url: "https://b.test/s01e02.mkv",
      behaviorHints: { bingeGroup: "shared" }
    }
  ];
  screen.getPlayableStreamsForVideo = (_videoId, _itemType, options = {}) => {
    options.onChunk?.(streamsB);
    return new Promise(() => {});
  };
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "Current",
      behaviorHints: { filename: "Show.S01E01.mkv", bingeGroup: "shared" }
    }),
    getCurrentStreamBingeGroup: () => "shared",
    getCurrentStreamAddonName: () => "Current"
  });
  const settings = {
    autoplayNextEpisode: true,
    streamAutoPlayMode: "MANUAL",
    streamAutoPlaySource: "ALL_SOURCES",
    streamAutoPlayTimeoutSeconds: 1,
    streamAutoPlayPreferBingeGroupForNextEpisode: true
  };
  const startedAt = Date.now();
  const result = await screen.resolveNextEpisodeStreamByAutoPlayPolicy(
    NEXT_EPISODE,
    "series",
    settings
  );
  assert.equal(result.selectedStream?.addonName, "AddonB");
  assert.ok(Date.now() - startedAt < 500, "the pick must not wait for an addon that is not searched");
});

test("auto-play only prefers the watched addon for the next episode", async () => {
  const methods = await loadMethods(repository(() => ({ status: "success", data: [] })), {
    selectAutoPlayStream,
    orderStreamsByAddonOrder
  });
  const screen = Object.create(methods);
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "AddonA",
      behaviorHints: { filename: "Show.S01E01.mkv" }
    }),
    getCurrentStreamBingeGroup: () => "",
    getCurrentStreamAddonName: () => "AddonA"
  });
  const settings = {
    autoplayNextEpisode: true,
    streamAutoPlayMode: "FIRST_STREAM",
    streamAutoPlaySource: "ALL_SOURCES",
    streamAutoPlayTimeoutSeconds: 10,
    streamAutoPlayPreferBingeGroupForNextEpisode: true
  };
  const streams = [
    { addonName: "AddonB", name: "B", title: "B", url: "https://b.test/s01e05.mkv" },
    { addonName: "AddonA", name: "A", title: "A", url: "https://a.test/s01e05.mkv" }
  ];
  const otherEpisode = await screen.selectNextEpisodeStreamByAutoPlayPolicy(streams, settings, {
    nextEpisode: { videoId: "tt1:1:5", season: 1, episode: 5, hasAired: true },
    installedAddonNames: new Set(["AddonA", "AddonB"])
  });
  assert.equal(otherEpisode.addonName, "AddonB");
  const nextEpisode = await screen.selectNextEpisodeStreamByAutoPlayPolicy(streams, settings, {
    nextEpisode: NEXT_EPISODE,
    installedAddonNames: new Set(["AddonA", "AddonB"])
  });
  assert.equal(nextEpisode.addonName, "AddonA");
});

test("next-episode manual source loading orders the watched addon first", async () => {
  const repo = repository(() => ({
    status: "success",
    data: [
      {
        addonName: "AddonB",
        streams: [{ url: "https://b.test/s01e02.mkv", name: "B", title: "B" }]
      },
      {
        addonName: "AddonA",
        streams: [{ url: "https://a.test/s01e02.mkv", name: "A", title: "A" }]
      }
    ]
  }));
  let preferBingeGroup = true;
  const methods = await loadMethods(repo, {
    selectAutoPlayStream,
    orderStreamsByAddonOrder,
    flattenStreamGroups: (result) =>
      result?.status === "success"
        ? (result.data || []).flatMap((group) =>
            (group.streams || []).map((stream) => ({ ...stream, addonName: group.addonName }))
          )
        : [],
    PlayerSettingsStore: {
      get: () => ({ preloadNextEpisodeSources: true }),
      getSnapshot: () => ({
        preloadNextEpisodeSources: true,
        streamAutoPlayPreferBingeGroupForNextEpisode: preferBingeGroup
      })
    }
  });
  const screen = Object.create(methods);
  Object.assign(screen, {
    params: { itemType: "series", itemId: "tt1" },
    streamCandidatesByVideoId: new Map(),
    streamCandidatesLoadPromises: new Map(),
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getCurrentStreamCandidate: () => ({
      addonName: "AddonA",
      behaviorHints: { filename: "Show.S01E01.mkv" }
    }),
    getCurrentStreamAddonName: () => "AddonA"
  });
  const streams = await screen.getPlayableStreamsForVideo(NEXT_EPISODE.videoId, "series", {
    season: NEXT_EPISODE.season,
    episode: NEXT_EPISODE.episode
  });
  assert.deepEqual(
    streams.map((stream) => stream.addonName),
    ["AddonA", "AddonB"]
  );
  preferBingeGroup = false;
  const disabled = await screen.getPlayableStreamsForVideo(NEXT_EPISODE.videoId, "series", {
    season: NEXT_EPISODE.season,
    episode: NEXT_EPISODE.episode
  });
  assert.deepEqual(
    disabled.map((stream) => stream.addonName),
    ["AddonB", "AddonA"]
  );
});

test("a dismissed next-episode card survives a backward seek, like Android", async () => {
  let position = 1300;
  const methods = await loadMethods(
    repository(() => ({ status: "success", data: [] })),
    {
      PlayerController: { video: { paused: false } },
      PlayerSettingsStore: {
        get: () => ({ autoplayNextEpisode: true }),
        getSnapshot: () => ({ autoplayNextEpisode: true })
      },
      // Outro starts at 1290s of a 1400s episode.
      shouldShowNextEpisodeCardRule: ({ positionSeconds }) => positionSeconds >= 1290,
      Router: { getCurrent: () => "player" }
    }
  );
  const screen = Object.create(methods);
  let launches = 0;
  Object.assign(screen, {
    params: { itemType: "series" },
    hasPresentedPlaybackFrame: true,
    nextEpisodeAutoplayAttemptedKey: "",
    resolveNextEpisodeInfo: () => NEXT_EPISODE,
    getPlaybackDurationSeconds: () => 1400,
    getPlaybackCurrentSeconds: () => position,
    isStartupErrorVisible: () => false,
    renderNextEpisodeCard: () => {},
    setControlsVisible: () => {},
    playNextEpisode: async () => {
      launches += 1;
      screen.nextEpisodeLaunching = true;
    }
  });

  assert.equal(screen.maybeAutoplayNextEpisode(), true);
  assert.equal(launches, 1);
  screen.dismissNextEpisodeCard({ revealControls: true, armExitOnNextBack: true });
  assert.equal(screen.nextEpisodeLaunching, false);

  screen.nextEpisodeCardTriggered = true;
  screen.resetNextEpisodeCardAfterBackwardSeek(1200);
  position = 1200;
  assert.equal(screen.maybeAutoplayNextEpisode(), false);
  position = 1295;
  assert.equal(screen.maybeAutoplayNextEpisode(), false, "rewinding must not re-arm auto-play");
  assert.equal(launches, 1);
  assert.equal(screen.isNextEpisodeCardVisible(), false);

  // A new stream's first frame clears the dismissal, as Android does.
  screen.resetNextEpisodeCardDismissal();
  position = 10;
  assert.equal(screen.maybeAutoplayNextEpisode(), false);
  position = 1295;
  assert.equal(screen.maybeAutoplayNextEpisode(), true);
  assert.equal(launches, 2);
});
