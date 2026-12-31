const { test } = require("node:test");
const assert = require("node:assert/strict");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createSubtitleWorker } = require("../services/vidaa/subtitle-worker-client.cjs");

test("VIDAA subtitle extractor reports a missing worker", async () => {
  const worker = createSubtitleWorker({
    workerPath: path.join(os.tmpdir(), "nuvio-missing-subtitle-worker-" + process.pid + ".cjs")
  });
  assert.equal(worker.available, false);
  await assert.rejects(
    worker.request("embeddedSubtitleTimeline", { url: "https://media.example/a.mkv" }),
    (error) => error.code === "SUBTITLE_WORKER_UNAVAILABLE"
  );
});

test("VIDAA subtitle extractor crash stays isolated and is reported", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-subtitle-worker-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const crash = path.join(dir, "crash.cjs");
  await fsp.writeFile(
    crash,
    'process.stderr.write("boom https://secret.example/a?token=1\\n"); process.exit(7);\n'
  );
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });
  const worker = createSubtitleWorker({ workerPath: crash });
  t.after(() => worker.stop());
  assert.equal(worker.available, true);
  await assert.rejects(
    worker.request("embeddedSubtitleTimeline", { url: "https://media.example/a.mkv" }),
    (error) =>
      error.code === "SUBTITLE_WORKER_EXITED" &&
      /exit 7/.test(error.message) &&
      /<url>/.test(error.message) &&
      !/secret\.example/.test(error.message)
  );
  assert.equal(worker.status().failures, 1);
  assert.equal(worker.status().running, false);
  // The parent test process keeps running; a second request respawns the worker.
  await assert.rejects(
    worker.request("embeddedSubtitleTimeline", { url: "https://media.example/a.mkv" }),
    (error) => error.code === "SUBTITLE_WORKER_EXITED"
  );
  assert.equal(worker.status().failures, 2);
  worker.stop();
});
