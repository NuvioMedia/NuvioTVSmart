import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const source = strip(
  await readFile(new URL("./playerScreenMethods-34-play-stream-by-url.js", import.meta.url), "utf8")
);

// The restore is decided in the middle of playStreamByUrl; stop right after it.
const STOP = new Error("restore decided");

async function restoreAfterSourceChange({
  paused = false,
  position = 0,
  existing = null,
  activeUrl = "http://example.test/a.mp4"
} = {}) {
  const internals = new Proxy(
    {
      PlayerController: { isLivePlaybackItemType: () => false, video: { paused: true } },
      Environment: { isWebOS: () => true, isTizen: () => false }
    },
    { get: (target, key) => (key in target ? target[key] : () => {}) }
  );
  const api = new Function("internals", `${source}\nreturn createPlayerScreenMethods34();`)(
    internals
  );
  const screen = new Proxy(
    Object.assign(Object.create(api), {
      paused,
      pendingPlaybackRestore: existing,
      activePlaybackUrl: activeUrl,
      isActiveMountToken: () => true,
      streamCandidates: [],
      getPlaybackCurrentSeconds: () => position,
      markPlaybackProgress() {
        throw STOP;
      }
    }),
    { get: (target, key) => (key in target ? target[key] : () => {}) }
  );
  await assert.rejects(
    screen.playStreamByUrl("http://example.test/b.mp4", { preservePlaybackState: true }),
    STOP
  );
  return screen.pendingPlaybackRestore;
}

test("a source change at the very start leaves nothing to restore", async () => {
  assert.equal(await restoreAfterSourceChange(), null);
});

test("a real position and an earlier resume position are still restored", async () => {
  assert.equal((await restoreAfterSourceChange({ position: 60 })).timeSeconds, 60);
  const existing = { timeSeconds: 90 };
  assert.equal(await restoreAfterSourceChange({ existing }), existing);
});

test("another source starts even after a pause, a reload of the same one keeps it", async () => {
  assert.equal(await restoreAfterSourceChange({ paused: true }), null);
  const restore = await restoreAfterSourceChange({
    paused: true,
    activeUrl: "http://example.test/b.mp4"
  });
  assert.equal(restore.paused, true);
});
