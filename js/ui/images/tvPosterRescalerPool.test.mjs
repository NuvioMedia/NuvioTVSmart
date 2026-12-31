import { test } from "node:test";
import assert from "node:assert/strict";

// The pool has to be driven for real to show these: both defects are about
// what happens between a job being queued and a worker answering, so a mocked
// worker is the only way to hold a job open and inspect the result.
Object.defineProperty(globalThis, "navigator", {
  value: { hardwareConcurrency: 2, deviceMemory: 1 },
  configurable: true
});

const created = [];
const revoked = [];
let nextUrl = 0;
URL.createObjectURL = () => `blob:fake-${(nextUrl += 1)}`;
URL.revokeObjectURL = (url) => revoked.push(url);

class FakeWorker {
  constructor() {
    this.posted = [];
    this.terminated = false;
    created.push(this);
  }
  postMessage(message) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
}
globalThis.Worker = FakeWorker;

const {
  isKnownUnrescalableHomeArtwork,
  rescaleHomeArtwork,
  rescaleHomeLogoBlob,
  releaseHomeArtwork,
  resetHomeArtworkRescaler,
  suspendIdleHomeArtworkWorkers
} = await import("./tvPosterRescaler.js");

function reset() {
  resetHomeArtworkRescaler();
  created.length = 0;
  revoked.length = 0;
}

/** Answer every job the pool has handed out, newest batch included. */
function drain() {
  let answered = 0;
  for (let round = 0; round < 2000; round += 1) {
    const worker = created.find((candidate) => !candidate.terminated && candidate.posted.length);
    if (!worker) {
      return answered;
    }
    const job = worker.posted.shift();
    worker.onmessage({ data: { id: job.id, ok: true, blob: { size: 1 } } });
    answered += 1;
  }
  return answered;
}

const BOX = { width: 220, height: 338, fit: "cover" };

test("two cards sharing one rescale each hold a reference to its url", async () => {
  reset();
  // Both cards ask for the same artwork before the worker answers, so they
  // share one job and one url.
  const first = rescaleHomeArtwork("https://art/shared.jpg", BOX);
  const second = rescaleHomeArtwork("https://art/shared.jpg", BOX);
  drain();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b, "both cards must get the same url");

  // One card scrolls away and hands its reference back. The other is still
  // painting from the url, so it must survive cache pressure.
  releaseHomeArtwork(a);
  for (let index = 0; index < 220; index += 1) {
    const filler = rescaleHomeArtwork(`https://art/filler-${index}.jpg`, BOX);
    drain();
    releaseHomeArtwork(await filler);
  }
  assert.ok(
    !revoked.includes(a),
    "a url a second card is still painting must not be revoked when the cache is trimmed"
  );
});

test("a shared url is reclaimed once every card has released it", async () => {
  reset();
  const first = rescaleHomeArtwork("https://art/both.jpg", BOX);
  const second = rescaleHomeArtwork("https://art/both.jpg", BOX);
  drain();
  const [a, b] = await Promise.all([first, second]);
  releaseHomeArtwork(a);
  releaseHomeArtwork(b);
  for (let index = 0; index < 220; index += 1) {
    const filler = rescaleHomeArtwork(`https://art/spill-${index}.jpg`, BOX);
    drain();
    releaseHomeArtwork(await filler);
  }
  assert.ok(revoked.includes(a), "nothing holds the url any more, so the slot must be reclaimed");
});

test("tearing the pool down settles the jobs a worker is still holding", async () => {
  reset();
  const running = rescaleHomeArtwork("https://art/inflight.jpg", BOX);
  assert.ok(
    created.some((worker) => worker.posted.length),
    "the job must actually be with a worker before teardown"
  );
  resetHomeArtworkRescaler();
  assert.equal(
    await running,
    null,
    "a caller waiting on a dead pool must fall back to the original url"
  );
});

test("tearing the pool down settles queued jobs and every shared waiter", async () => {
  reset();
  // More jobs than workers, so some are still in the queue at teardown.
  const promises = [
    rescaleHomeArtwork("https://art/q1.jpg", BOX),
    rescaleHomeArtwork("https://art/q2.jpg", BOX),
    rescaleHomeArtwork("https://art/q3.jpg", BOX),
    rescaleHomeArtwork("https://art/q4.jpg", BOX),
    rescaleHomeArtwork("https://art/q1.jpg", BOX)
  ];
  resetHomeArtworkRescaler();
  assert.deepEqual(await Promise.all(promises), [null, null, null, null, null]);
});

test("teardown never produces a url from a dead pool", async () => {
  reset();
  const running = rescaleHomeArtwork("https://art/late.jpg", BOX);
  const worker = created.find((candidate) => candidate.posted.length);
  const job = worker.posted.shift();
  resetHomeArtworkRescaler();
  // A reply that was already in flight when the pool went away.
  worker.onmessage({ data: { id: job.id, ok: true, blob: { size: 1 } } });
  assert.equal(await running, null, "artwork from a torn-down pool must never be handed to a card");
});

test("an unsupported fit is refused before any worker is started", async () => {
  reset();
  assert.equal(
    await rescaleHomeArtwork("https://art/x.jpg", { width: 220, height: 338, fit: "contain" }),
    null
  );
  assert.equal(created.length, 0, "nothing should spin up for artwork that cannot be rescaled");
});

/** Answer every waiting job with the same outcome. */
function drainFailed(result) {
  for (let round = 0; round < 2000; round += 1) {
    const worker = created.find((candidate) => !candidate.terminated && candidate.posted.length);
    if (!worker) return;
    const job = worker.posted.shift();
    worker.onmessage({ data: { id: job.id, ...result } });
  }
}

function postedJobs() {
  return created.reduce((total, worker) => total + worker.posted.length, 0);
}

test("a source that cannot be rescaled is not fetched again this session", async () => {
  reset();
  const box = { width: 220, height: 338, fit: "cover" };
  const first = rescaleHomeArtwork("https://art/not-jpeg.webp", box);
  drainFailed({ ok: false, reason: "not jpeg" });
  assert.equal(await first, null);
  assert.equal(postedJobs(), 0);

  assert.equal(await rescaleHomeArtwork("https://art/not-jpeg.webp", box), null);
  assert.equal(postedJobs(), 0, "the known non-JPEG source must not spin up another job");
});

test("a transient failure is still retried", async () => {
  reset();
  const box = { width: 220, height: 338, fit: "cover" };
  for (const reason of ["http 500", "http 404", "timeout"]) {
    reset();
    const first = rescaleHomeArtwork("https://art/flaky.jpg", box);
    drainFailed({ ok: false, reason });
    assert.equal(await first, null);

    const second = rescaleHomeArtwork("https://art/flaky.jpg", box);
    assert.ok(postedJobs() > 0, `${reason} must not be treated as permanent`);
    drain();
    assert.equal(typeof (await second), "string");
  }
});

test("entering playback stops the idle workers and keeps painted urls", async () => {
  reset();
  const painted = rescaleHomeArtwork("https://art/painted.jpg", BOX);
  drain();
  const paintedUrl = await painted;
  const dropped = rescaleHomeArtwork("https://art/dropped.jpg", BOX);
  drain();
  const droppedUrl = await dropped;
  releaseHomeArtwork(droppedUrl);

  suspendIdleHomeArtworkWorkers();
  assert.ok(created.length > 0, "the pool must have started workers first");
  assert.ok(
    created.every((worker) => worker.terminated),
    "no idle thread may stay parked next to the video decoder"
  );
  assert.ok(
    !revoked.includes(paintedUrl),
    "the url a retained Home card is still painting must survive"
  );
  assert.deepEqual(revoked, [droppedUrl], "only the url nothing paints is reclaimed");

  assert.equal(
    await rescaleHomeArtwork("https://art/painted.jpg", BOX),
    paintedUrl,
    "a cached url is still served without a worker"
  );
  assert.equal(
    created.filter((worker) => !worker.terminated).length,
    0,
    "serving cached artwork must not restart a worker"
  );
});

test("a rescale after playback starts brings the workers back on its own", async () => {
  reset();
  const first = rescaleHomeArtwork("https://art/first.jpg", BOX);
  drain();
  await first;
  suspendIdleHomeArtworkWorkers();
  const started = created.length;

  const next = rescaleHomeArtwork("https://art/next.jpg", BOX);
  assert.ok(created.length > started, "a new rescale respawns a worker");
  drain();
  assert.equal(typeof (await next), "string");
});

test("a badge finishing after playback starts does not leave the workers running", async () => {
  reset();
  const first = rescaleHomeArtwork("https://art/before-playback.jpg", BOX);
  drain();
  await first;
  suspendIdleHomeArtworkWorkers();

  const badge = rescaleHomeLogoBlob("https://art/badge.png", { width: 184, height: 144 });
  drain();
  assert.deepEqual(await badge, { size: 1 });
  assert.equal(created.filter((worker) => !worker.terminated).length, 0);
});

test("a job already running finishes before its worker is stopped", async () => {
  reset();
  const running = rescaleHomeArtwork("https://art/late.jpg", BOX);
  const worker = created.find((candidate) => candidate.posted.length);
  assert.ok(worker, "the job must be with a worker");
  suspendIdleHomeArtworkWorkers();
  assert.equal(worker.terminated, false, "a worker holding a job is not cut off");

  const job = worker.posted.shift();
  worker.onmessage({ data: { id: job.id, ok: true, blob: { size: 1 } } });
  assert.equal(typeof (await running), "string", "the card gets its rescaled artwork");
  assert.equal(worker.terminated, true, "the pool stops once the job is done");
});

test("hero logo jobs use the shared pool off the main thread and deduplicate in flight", async () => {
  reset();
  const logoUrl = "https://art/hero-logo.png";
  const fakeBlob = { size: 42, type: "image/webp" };
  const first = rescaleHomeLogoBlob(logoUrl, { width: 440, height: 200, timeoutMs: 1500 });
  const second = rescaleHomeLogoBlob(logoUrl, { width: 440, height: 200, timeoutMs: 1500 });

  const worker = created.find((candidate) => candidate.posted.length);
  assert.ok(worker, "logo job must dispatch to a pool worker");
  assert.equal(worker.posted.length, 1, "duplicate in-flight logo requests share one worker job");
  const message = worker.posted.shift();
  assert.deepEqual(message, {
    id: message.id,
    url: logoUrl,
    width: 440,
    height: 200,
    fit: "contain",
    kind: "logo",
    timeoutMs: 1500
  });

  worker.onmessage({ data: { id: message.id, ok: true, blob: fakeBlob } });
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, fakeBlob);
  assert.equal(b, fakeBlob);
});

test("deterministic hero logo failures return null and skip repeated worker dispatches", async () => {
  reset();
  const logoUrl = "https://art/small-logo.png";
  const first = rescaleHomeLogoBlob(logoUrl, { width: 440, height: 200 });
  const worker = created.find((candidate) => candidate.posted.length);
  const message = worker.posted.shift();
  worker.onmessage({ data: { id: message.id, ok: false, reason: "logo already small" } });
  assert.equal(await first, null);

  const second = await rescaleHomeLogoBlob(logoUrl, { width: 440, height: 200 });
  assert.equal(second, null);
  assert.equal(
    created.reduce((total, candidate) => total + candidate.posted.length, 0),
    0,
    "negative-cached logo must not dispatch again"
  );
});

test("resetHomeArtworkRescaler settles pending hero logo jobs to null", async () => {
  reset();
  const pending = rescaleHomeLogoBlob("https://art/pending-logo.png", { width: 440, height: 200 });
  resetHomeArtworkRescaler();
  assert.equal(await pending, null);
});

test("url-level failures mark artwork unrescalable across any box size until reset", async () => {
  reset();
  const animatedUrl = "https://art/animated.webp";
  const first = rescaleHomeArtwork(animatedUrl, BOX);
  const worker = created.find((candidate) => candidate.posted.length);
  const job = worker.posted.shift();
  worker.onmessage({ data: { id: job.id, ok: false, reason: "animated webp" } });
  assert.equal(await first, null);
  assert.equal(isKnownUnrescalableHomeArtwork(animatedUrl), true);

  const otherSize = await rescaleHomeArtwork(animatedUrl, { width: 440, height: 676, fit: "fill" });
  assert.equal(otherSize, null);
  assert.equal(
    created.reduce((total, candidate) => total + candidate.posted.length, 0),
    0,
    "known animated webp must not queue a second worker job for another size"
  );

  resetHomeArtworkRescaler();
  assert.equal(isKnownUnrescalableHomeArtwork(animatedUrl), false);
});

test("already small failure stays dimension-scoped and does not mark url unrescalable", async () => {
  reset();
  const smallUrl = "https://art/already-small.jpg";
  const first = rescaleHomeArtwork(smallUrl, BOX);
  const worker = created.find((candidate) => candidate.posted.length);
  const job = worker.posted.shift();
  worker.onmessage({ data: { id: job.id, ok: false, reason: "already small" } });
  assert.equal(await first, null);
  assert.equal(isKnownUnrescalableHomeArtwork(smallUrl), false);
});

test("poster worker jobs carry a bounded fetch timeout", () => {
  reset();
  rescaleHomeArtwork("https://art/slow-poster.jpg", BOX);
  const worker = created.find((candidate) => candidate.posted.length);
  assert.ok(worker, "the poster job must reach a worker");
  const message = worker.posted[0];
  assert.equal(message.timeoutMs, 8000);
  reset();
});

test("a host that times out stops holding the workers other hosts need", async () => {
  reset();
  const stalled = [1, 2, 3, 4].map((n) => rescaleHomeArtwork(`https://slow.art/${n}.jpg`, BOX));
  const healthy = rescaleHomeArtwork("https://fast.art/1.jpg", { ...BOX, priority: 3 });
  const worker = created.find((candidate) => candidate.posted.length);
  const running = worker.posted.splice(0);
  assert.equal(running.length, 2);
  worker.onmessage({ data: { id: running[0].id, ok: false, reason: "fetch timeout" } });
  assert.deepEqual(
    worker.posted.map((message) => message.url),
    ["https://fast.art/1.jpg"],
    "the healthy host must get the freed slot"
  );
  assert.equal(await rescaleHomeArtwork("https://slow.art/5.jpg", BOX), null);
  worker.onmessage({ data: { id: running[1].id, ok: false, reason: "fetch timeout" } });
  assert.deepEqual(await Promise.all(stalled), [null, null, null, null]);
  drain();
  assert.match(await healthy, /^blob:/);
  reset();
});
