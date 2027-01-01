import assert from "node:assert/strict";
import test from "node:test";
import * as cheerio from "cheerio";

// A 2025 Samsung TV with one artwork worker, which runs two jobs at a time.
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    userAgent: "Mozilla/5.0 (SMART-TV; Linux; Tizen 9.0) Chrome/120.0",
    language: "en",
    hardwareConcurrency: 2,
    deviceMemory: 4
  }
});
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.HTMLElement = class HTMLElement {};
globalThis.HTMLImageElement = class HTMLImageElement {};
globalThis.HTMLCanvasElement = class HTMLCanvasElement {
  toBlob() {}
};
const classList = { add() {}, remove() {}, contains: () => false, toggle: () => false };
globalThis.document = {
  documentElement: { dir: "ltr", dataset: {}, style: { setProperty() {} }, classList },
  body: { classList },
  getElementById: () => null,
  createElement: () => ({}),
  head: { appendChild() {} },
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = { addEventListener() {}, removeEventListener() {}, navigator, tizen: {} };
globalThis.tizen = window.tizen;
globalThis.getComputedStyle = () => ({ columnGap: "0px" });
globalThis.OffscreenCanvas = class OffscreenCanvas {};
globalThis.createImageBitmap = async () => assert.fail("the page must not decode a badge");
const pageLoads = [];
globalThis.Image = class Image {
  set src(url) {
    pageLoads.push(url);
  }
};
let objectUrls = 0;
URL.createObjectURL = () => `blob:${(objectUrls += 1)}`;
URL.revokeObjectURL = () => {};

const frames = [];
globalThis.requestAnimationFrame = (callback) => frames.push(callback);
const nextFrame = () => frames.splice(0).forEach((callback) => callback());

const workers = [];
globalThis.Worker = class Worker {
  jobs = [];
  constructor() {
    workers.push(this);
  }
  postMessage(job) {
    this.jobs.push(job);
  }
  terminate() {
    this.terminated = true;
  }
};
const runningJobs = () =>
  workers.filter((worker) => !worker.terminated).flatMap((worker) => worker.jobs);
const runningBadges = () => runningJobs().map((job) => job.url.match(/([^/]+)\.png$/)[1]);

const { Router, StreamBadgeSettingsStore } = await import("./streamScreen.js");
const { Platform } = await import("../../../platform/index.js");
const { getTvRuntimePerformanceProfile } =
  await import("../../../platform/tvRuntimePerformance.js");
const { resetAddonLogoCache, usesWorkerBadgePreviews } =
  await import("../../../core/media/addonLogoCache.js");
const { releaseBadgeImages } = await import("../../../core/media/cachedBadgeImages.js");
const { resetHomeArtworkRescaler, suspendIdleHomeArtworkWorkers } =
  await import("../../images/tvPosterRescaler.js");
const { createStreamScreenMethods01 } =
  await import("./streamScreenMethods-01-cancel-scheduled-render.js");
const { createStreamScreenMethods04 } = await import("./streamScreenMethods-04-load-streams.js");
const { createStreamScreenMethods09 } = await import("./streamScreenMethods-09-render.js");
const { createStreamScreenMethods11 } = await import("./streamScreenMethods-11-cleanup.js");
const { startStreamBadgeMarquee } = await import("./streamBadgeMarquee.js");
const { renderImageBadgeChip } =
  await import("./streamScreenHelpers-03-render-image-badge-chip.js");

Router.getCurrent = () => "stream";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Answer the oldest running job, which lets the worker take the next one. */
async function answer(result = { ok: true, blob: { size: 1 } }) {
  const worker = workers.find((candidate) => !candidate.terminated && candidate.jobs.length);
  worker.onmessage({ data: { id: worker.jobs.shift().id, ...result } });
  await flush();
}

async function answerAll(result) {
  const order = [];
  while (runningJobs().length) {
    order.push(runningBadges()[0]);
    await answer(result);
  }
  return order;
}

class FakeImage {
  isConnected = true;
  complete = true;
  constructor(attributes) {
    this.attributes = { ...attributes };
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  hasAttribute(name) {
    return name in this.attributes;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  get src() {
    return this.attributes.src;
  }
  set src(url) {
    this.attributes.src = url;
    this.complete = false;
  }
}

const isPending = (image) => image.hasAttribute("data-cached-badge-image");

function createCard(index) {
  let images = [];
  const animated = [];
  const chip = () => ({
    animate: () => animated.push(chip) && { cancel() {} },
    getBoundingClientRect: () => ({ left: 0, right: 400 }),
    cloneNode: () => ({ ...chip(), style: {}, setAttribute() {}, remove() {} })
  });
  const row = {
    hidden: false,
    contains: (node) => images.includes(node),
    closest: () => row,
    querySelectorAll: () => [placeholder]
  };
  const placeholder = {
    dataset: { streamBadgeRow: String(index), badgesHydrated: "false" },
    classList,
    children: [],
    writes: 0,
    scrollWidth: 400,
    clientWidth: 200,
    closest: () => row,
    appendChild() {},
    set innerHTML(html) {
      this.writes += 1;
      images.forEach((image) => (image.isConnected = false));
      const $ = cheerio.load(html);
      images = $("img")
        .toArray()
        .map((node) => new FakeImage(node.attribs));
      this.children = images.map(chip);
    },
    querySelectorAll: (selector) =>
      selector === "img" ? images : images.filter((image) => isPending(image))
  };
  return { row, placeholder, animated, images: () => images };
}

function openScreen({
  rows = 5,
  focus = 0,
  badges = (index) => [`row${index}`],
  runFrame = true
} = {}) {
  const streams = Array.from({ length: rows }, (_, index) => ({ name: `source-${index}-` }));
  const filters = streams.flatMap((stream, index) =>
    badges(index).map((name) => ({
      name,
      pattern: stream.name,
      imageURL: name.includes("/") ? name : `https://img.test/${name}.png`
    }))
  );
  const settings = { rules: { imports: [{ sourceUrl: "pack", isActive: true, filters }] } };
  StreamBadgeSettingsStore.snapshot = () => settings;
  const cards = streams.map((_, index) => createCard(index));
  const images = () => cards.flatMap((card) => card.images());
  const listeners = {};
  const list = {
    addEventListener: (type, listener) => (listeners[type] = listener)
  };
  const container = {
    style: {},
    childNodes: [list],
    replaceChildren: () => images().forEach((image) => (image.isConnected = false)),
    querySelector: () => list,
    querySelectorAll: (selector) => {
      if (selector === "[data-lazy-stream-badges]") return cards.map((card) => card.placeholder);
      return selector.startsWith("img[") ? images().filter(isPending) : [];
    }
  };
  const screen = Object.assign(
    createStreamScreenMethods01(),
    createStreamScreenMethods04(),
    createStreamScreenMethods09(),
    createStreamScreenMethods11(),
    {
      container,
      streams,
      addonLogoLookup: {},
      focusState: { zone: "card", row: focus },
      getFilteredStreams: () => streams,
      shouldRenderStreamLoadingOverlay: () => false,
      unbindStreamParty() {},
      cancelAutoPlaySelectionWait() {},
      cancelAutoPlayHardTimeout() {}
    }
  );
  const moveFocus = (row) => {
    screen.focusState.row = row;
    screen.hydrateVisibleStreamBadges();
  };
  screen.hydrateVisibleStreamBadges();
  screen.bindAddonLogoFallbacks();
  if (runFrame) nextFrame();
  return { screen, cards, images, listeners, moveFocus };
}

test.beforeEach(() => {
  releaseBadgeImages();
  resetAddonLogoCache();
  resetHomeArtworkRescaler();
  nextFrame();
  workers.length = 0;
  pageLoads.length = 0;
});

test("cards show at once and their badges arrive as scaled copies", async () => {
  const { screen, cards, images } = openScreen({ rows: 3, badges: () => ["4k"] });
  assert.equal(images().length, 3);
  assert.ok(images().every((image) => image.src.startsWith("data:image/gif") && isPending(image)));
  assert.deepEqual(runningBadges(), ["4k"], "one job serves every card");

  const urlsBefore = objectUrls;
  await answer();
  assert.equal(objectUrls, urlsBefore + 1);
  assert.deepEqual(new Set(images().map((image) => image.src)), new Set([`blob:${objectUrls}`]));
  assert.ok(!images().some(isPending));
  assert.deepEqual(pageLoads, [], "the page never loads the original");

  const beforeRefresh = images();
  screen.hydrateVisibleStreamBadges({ refresh: true });
  assert.deepEqual(
    cards.map((card) => card.placeholder.writes),
    [1, 1, 1],
    "a late source keeps badges that arrived since the last render"
  );
  assert.deepEqual(images(), beforeRefresh);

  const next = openScreen({ rows: 1, badges: () => ["4k"] });
  assert.equal(next.images()[0].src, `blob:${objectUrls}`, "a later card shows it directly");
  assert.ok(!next.images().some(isPending));
});

test("the workers start in the next frame, unless the screen or card is gone by then", async () => {
  openScreen({ rows: 2, runFrame: false }).screen.cleanup();
  nextFrame();
  assert.deepEqual(runningJobs(), [], "nobody waits for these any more");

  const { images } = openScreen({ rows: 2, runFrame: false });
  await flush();
  assert.deepEqual(runningJobs(), []);
  images()[0].isConnected = false;
  nextFrame();
  assert.deepEqual(runningBadges(), ["row1"]);
  await answerAll();
  assert.match(images()[1].src, /^blob:/);
});

test("focus moves within one frame ask once, focused card first then nearest", async () => {
  const { moveFocus } = openScreen({
    rows: 20,
    badges: (index) => [`row${index}-a`, `row${index}-b`],
    runFrame: false
  });
  for (const row of [1, 2, 9]) moveFocus(row);
  assert.equal(frames.length, 1);
  nextFrame();
  assert.deepEqual(runningBadges(), ["row9-a", "row9-b"]);
  const order = await answerAll();
  assert.equal(order.length, 32);
  const distances = order.map((name) => Math.abs(Number(name.match(/^row(\d+)-/)[1]) - 9));
  assert.deepEqual(
    distances,
    distances.slice().sort((left, right) => left - right)
  );
});

test("the answer for an earlier visit does not decide for the next one", async () => {
  const failure = { ok: false, reason: "http 500" };
  for (const earlier of [failure, undefined]) {
    openScreen({ rows: 1 }).screen.cleanup();
    const { screen, images } = openScreen({ rows: 1, runFrame: false });
    await answer(earlier);
    assert.ok(images().every(isPending), "this visit has not asked yet");
    nextFrame();
    if (earlier) await answer();
    await flush();
    assert.match(images()[0].src, /^blob:/);
    assert.deepEqual(runningJobs(), [], "a badge that arrived meanwhile is not scaled again");
    screen.cleanup();
    resetAddonLogoCache();
  }
});

test("moving the focus onto a waiting card moves its badges ahead", async () => {
  const { cards, moveFocus } = openScreen({ rows: 6 });
  assert.deepEqual(runningBadges(), ["row0"]);
  moveFocus(5);
  nextFrame();
  assert.deepEqual(runningBadges(), ["row0", "row5"]);
  assert.equal(cards[5].placeholder.writes, 1, "the card keeps its badge nodes");
});

test("leaving the screen skips the queued badges and the next visit asks again", async () => {
  const { screen, images } = openScreen({ rows: 5 });
  await answer();
  screen.cleanup();
  suspendIdleHomeArtworkWorkers();
  const shown = images().map((image) => image.src);

  assert.deepEqual(await answerAll(), ["row1"], "only the running job finishes");
  assert.ok(
    workers.every((worker) => worker.terminated),
    "playback gets the workers' memory"
  );
  assert.deepEqual(
    images().map((image) => image.src),
    shown,
    "nothing falls back to the original"
  );

  const reopened = openScreen({ rows: 5 });
  assert.deepEqual(reopened.images().map(isPending), [false, false, true, true, true]);
  assert.deepEqual(await answerAll(), ["row2", "row3", "row4"]);
  assert.ok(reopened.images().every((image) => image.src.startsWith("blob:")));
  assert.deepEqual(pageLoads, []);
});

test("a screen reopened while its badges are queued keeps them", async () => {
  openScreen({ rows: 4 }).screen.cleanup();
  const reopened = openScreen({ rows: 4 });
  assert.equal((await answerAll()).length, 4);
  assert.ok(reopened.images().every((image) => image.src.startsWith("blob:")));
});

test("a stalled host falls back to the originals until the next list", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const first = openScreen({ rows: 4 });
  assert.equal(runningJobs()[0].timeoutMs, 5000);
  assert.equal(runningJobs()[0].resizeQuality, "low");
  const originals = [0, 1, 2, 3].map((index) => `https://img.test/row${index}.png`);

  const timedOut = await answerAll({ ok: false, reason: "fetch timeout" });
  assert.deepEqual(timedOut, ["row0"], "the queued badges do not wait for that host");
  assert.deepEqual(
    first.images().map((image) => image.src),
    originals
  );
  first.screen.hydrateVisibleStreamBadges({ refresh: true });
  assert.equal(first.cards[0].placeholder.writes, 1);
  assert.deepEqual(pageLoads, [], "the original is not decoded twice");

  first.screen.cleanup();
  now += 61_000;
  const recovered = openScreen({ rows: 4 });
  await answerAll();
  assert.ok(recovered.images().every((image) => image.src.startsWith("blob:")));
});

test("an image whose row was replaced never loads, while another card keeps the job", async () => {
  for (const result of [{ ok: false, reason: "http 500" }, undefined]) {
    const { screen, images } = openScreen({ rows: 2, badges: () => ["4k"] });
    const [replaced, shown] = images();
    replaced.isConnected = false;
    await answer(result);
    assert.match(replaced.src, /^data:image\/gif/);
    assert.ok(!isPending(shown));
    screen.cleanup();
  }
});

test("a badge skipped with its card is asked for again by the card that replaces it", async () => {
  const { screen, cards, images } = openScreen({ rows: 2 });
  images()[1].isConnected = false;
  await answer();
  assert.deepEqual(runningBadges(), [], "the queued badge was skipped");

  cards[1].placeholder.dataset.badgesHydrated = "false";
  screen.hydrateVisibleStreamBadges();
  nextFrame();
  assert.deepEqual(await answerAll(), ["row1"]);
  assert.match(images()[1].src, /^blob:/);
});

test("a badge that cannot be scaled shows its original without another job", async () => {
  const first = openScreen({ rows: 1 });
  await answer({ ok: false, reason: "logo already small" });
  assert.equal(first.images()[0].src, "https://img.test/row0.png");
  first.screen.cleanup();

  const second = openScreen({ rows: 1 });
  await flush();
  assert.equal(second.images()[0].src, "https://img.test/row0.png");
  assert.deepEqual(runningJobs(), []);
});

test("the marquee starts once, after the last badge of the focused card loaded", async () => {
  const { screen, cards, listeners } = openScreen({
    rows: 2,
    badges: (index) => [`${index}a`, `${index}b`]
  });
  const [card, other] = cards;
  screen.requestStreamVirtualSync = () => {};
  screen.focusedElement = card.row;
  screen.bindListScrollState();
  startStreamBadgeMarquee(card.row);
  assert.equal(card.animated.length, 0, "blank placeholders do not move");

  await answerAll();
  const load = (image, type = "load") => {
    image.complete = true;
    listeners[type]({ target: image });
  };
  load(other.images()[0]);
  load(card.images()[0]);
  assert.equal(card.animated.length, 0, "one badge still has no size");
  load(card.images()[1], "error");
  assert.equal(card.animated.length, 4, "two badges and their clones");
  load(card.images()[1]);
  assert.equal(card.animated.length, 4);
  assert.equal(other.animated.length, 0);
});

test("the picker warms add-on logos but leaves the badges to the cards", async () => {
  const { screen } = openScreen({ rows: 0 });
  const settings = {
    showAddonLogo: true,
    rules: {
      imports: [
        {
          sourceUrl: "pack",
          isActive: true,
          filters: [{ name: "4k", pattern: "4K", imageURL: "https://img.test/4k.png" }]
        }
      ]
    }
  };
  const streams = [{ name: "4K", addonName: "Demo", addonLogo: "https://img.test/logo.png" }];
  screen.warmPickerImages(streams, settings);
  await flush();
  assert.deepEqual(
    runningJobs().map(({ url, timeoutMs, resizeQuality }) => [url, timeoutMs, resizeQuality]),
    [["https://img.test/logo.png", 8000, "medium"]]
  );
});

test("images the worker cannot scale and other TVs keep their direct badges", (t) => {
  const source = (imageURL) => {
    const image = cheerio.load(renderImageBadgeChip({ imageURL }))("img");
    return [image.attr("src"), image.attr("data-cached-badge-image"), image.attr("loading")];
  };
  for (const url of ["https://img.test/a.svg", "https://img.test/a.gif?x=1", "assets/a.png"]) {
    assert.deepEqual(source(url), [url, undefined, undefined]);
  }

  const png = "https://img.test/direct.png";
  t.after(() => {
    navigator.deviceMemory = 4;
    getTvRuntimePerformanceProfile({ forceRefresh: true });
  });
  navigator.deviceMemory = 1;
  getTvRuntimePerformanceProfile({ forceRefresh: true });
  assert.equal(usesWorkerBadgePreviews(), false);
  assert.deepEqual(source(png), [png, undefined, "lazy"]);

  t.mock.method(Platform, "isTizen", () => false);
  t.mock.method(Platform, "isWebOS", () => true);
  assert.deepEqual(source(png), [undefined, png, "lazy"]);
  assert.deepEqual(runningJobs(), []);
});
