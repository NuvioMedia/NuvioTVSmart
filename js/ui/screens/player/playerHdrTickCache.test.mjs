import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(
  new URL("./playerScreenMethods-75-hdr-presentation.js", import.meta.url),
  "utf8"
);

function createHdrContext({
  constrained = false,
  status = { ready: true, isHdr: false, confirmed: false },
  scanCounter = null
} = {}) {
  let currentNow = 20_000;
  const controller = {
    playbackEngine: "tizen-avplay",
    video: { videoWidth: 1920, videoHeight: 1080 },
    hlsInstance: null,
    avplayUrl: "https://cdn.example.invalid/movie.mkv",
    avplayReady: true,
    avplayActive: true,
    isUsingAvPlay: () => true,
    playbackTeardownPendingToken: null
  };
  const context = vm.createContext({
    internals: {
      PlayerController: controller,
      getTvRuntimePerformanceProfile: () => ({ isPerformanceConstrained: constrained })
    },
    playerControlsBrightness: () => 1,
    isUnconfirmedHdrCapableAvPlay: () => false,
    readPlaybackHdrStatus: () => ({ ...status }),
    readStreamMetadataHdrHint: () => false,
    getTvRuntimePerformanceProfile: () => ({ isPerformanceConstrained: constrained }),
    Date: { now: () => currentNow },
    JSON,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Object,
    Math
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.api = createPlayerScreenMethods75();",
    context
  );
  const screen = Object.assign(Object.create(context.api), {
    playerMountToken: 1,
    activePlaybackUrl: "https://cdn.example.invalid/movie.mkv",
    currentStreamIndex: 0,
    manifestMasterUrl: "",
    manifestVariants: [],
    hdrAwaitingStreamStart: false,
    hasPresentedPlaybackFrame: true,
    isStartupErrorVisible: () => false,
    subtitleStyleSettings: {},
    uiRefs: {},
    getCurrentStreamCandidate: () => ({ id: "stream-1" })
  });
  return {
    screen,
    controller,
    context,
    setNow: (value) => {
      currentNow = value;
    }
  };
}

test("cached HDR state does not rebuild source/playback keys on repeated ticks", () => {
  const harness = createHdrContext({ status: { ready: true, isHdr: true, confirmed: true } });
  const { screen, controller, context, setNow } = harness;
  assert.equal(screen.isCurrentPlaybackHdr(), true);
  const sourceKey = screen.hdrPlaybackSourceKey;
  const playbackKey = screen.hdrPlaybackKey;
  const checkedAt = screen.hdrPlaybackCheckedAt;
  let videoWidthReads = 0;
  Object.defineProperty(controller.video, "videoWidth", {
    get: () => {
      videoWidthReads += 1;
      return 1920;
    }
  });
  let jsonCalls = 0;
  const outerJSON = JSON;
  context.JSON = {
    stringify: (...args) => {
      jsonCalls += 1;
      return outerJSON.stringify(...args);
    }
  };
  for (let index = 0; index < 12; index += 1) {
    setNow(20_000 + index * 250);
    assert.equal(screen.isCurrentPlaybackHdr(), true);
  }
  assert.equal(screen.hdrPlaybackSourceKey, sourceKey, "source key stays cached");
  assert.equal(screen.hdrPlaybackKey, playbackKey, "playback key stays cached");
  assert.equal(screen.hdrPlaybackCheckedAt, checkedAt, "confirmed HDR keeps its check timestamp");
  assert.ok(videoWidthReads >= 12, "playback fields are still compared on each tick");
  assert.equal(jsonCalls, 0, "cached ticks allocate no JSON keys");
});

test("manifest variant lookup is cached until the variant list changes", () => {
  let scans = 0;
  const variants = [
    { uri: "https://cdn.example.invalid/variant-a.m3u8" },
    { uri: "https://cdn.example.invalid/variant-b.m3u8" }
  ];
  const tracked = new Proxy(variants, {
    get(target, property, receiver) {
      if (property === "map" || property === Symbol.iterator) scans += 1;
      return Reflect.get(target, property, receiver);
    }
  });
  const { screen } = createHdrContext({ status: { ready: true, isHdr: true, confirmed: true } });
  screen.manifestMasterUrl = "https://cdn.example.invalid/master.m3u8";
  screen.manifestVariants = tracked;
  screen.activePlaybackUrl = "https://cdn.example.invalid/variant-a.m3u8";
  screen.isCurrentPlaybackHdr();
  screen.isCurrentPlaybackHdr();
  const scansAfterFirst = scans;
  for (let index = 0; index < 8; index += 1) {
    screen.isCurrentPlaybackHdr();
  }
  assert.equal(scans, scansAfterFirst, "unchanged variant arrays are not rescanned each tick");
  screen.manifestVariants = [
    { uri: "https://cdn.example.invalid/variant-a.m3u8" },
    { uri: "https://cdn.example.invalid/variant-c.m3u8" }
  ];
  screen.isCurrentPlaybackHdr();
  assert.ok(scans >= scansAfterFirst, "a new variant list still resolves the active variant");
});

test("constrained runtimes widen the HDR recheck cadence after the first second", () => {
  const harness = createHdrContext({ constrained: true });
  const { screen, setNow } = harness;
  assert.equal(screen.isCurrentPlaybackHdr(), false);
  const firstCheckedAt = screen.hdrPlaybackFirstCheckedAt;
  assert.ok(firstCheckedAt > 0);
  // Inside the first second the fast 250ms cadence still retries.
  setNow(firstCheckedAt + 250);
  screen.isCurrentPlaybackHdr();
  assert.equal(screen.hdrPlaybackCheckedAt, firstCheckedAt + 250);
  // Past one second, a check needed for the decoder settle becomes 1s apart.
  setNow(firstCheckedAt + 1250);
  screen.isCurrentPlaybackHdr();
  assert.equal(screen.hdrPlaybackCheckedAt, firstCheckedAt + 1250);
  setNow(firstCheckedAt + 1250 + 400);
  screen.isCurrentPlaybackHdr();
  assert.equal(
    screen.hdrPlaybackCheckedAt,
    firstCheckedAt + 1250,
    "400ms after the last check is still locked out"
  );
  setNow(firstCheckedAt + 1250 + 1000);
  screen.isCurrentPlaybackHdr();
  assert.equal(
    screen.hdrPlaybackCheckedAt,
    firstCheckedAt + 2250,
    "the 1s constrained cadence retries"
  );
  setNow(firstCheckedAt + 2250 + 100);
  screen.isCurrentPlaybackHdr({ recheck: true });
  assert.equal(
    screen.hdrPlaybackCheckedAt,
    firstCheckedAt + 2350,
    "explicit lifecycle rechecks stay immediate"
  );
});

test("non-constrained runtimes keep the 250ms recheck cadence", () => {
  const harness = createHdrContext({ constrained: false });
  const { screen, setNow } = harness;
  assert.equal(screen.isCurrentPlaybackHdr(), false);
  const firstCheckedAt = screen.hdrPlaybackFirstCheckedAt;
  assert.ok(firstCheckedAt > 0);
  setNow(firstCheckedAt + 1250);
  screen.isCurrentPlaybackHdr();
  assert.equal(screen.hdrPlaybackCheckedAt, firstCheckedAt + 1250);
  setNow(firstCheckedAt + 1500);
  screen.isCurrentPlaybackHdr();
  assert.equal(
    screen.hdrPlaybackCheckedAt,
    firstCheckedAt + 1500,
    "normal TVs keep the 250ms cadence"
  );
});
