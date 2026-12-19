import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { build } from "esbuild";

const events = [];
const stopped = [];
let requests = 0;
globalThis.__engine = {
  start: () => "{}",
  add: () => JSON.stringify({ requestId: (requests += 1) }),
  files: (id) => JSON.stringify({ files: [{ index: 0, path: id }] }),
  prepare: () => JSON.stringify({ requestId: (requests += 1) }),
  stopStream: (id) => stopped.push(id),
  remove: (id) => stopped.push(`removed ${id}`),
  poll: () => (events.length ? JSON.stringify(events.shift()) : "")
};
const { outputFiles } = await build({
  entryPoints: [new URL("torrentEngine.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "engine",
      setup(b) {
        b.onResolve({ filter: /^nuvio-engine-vega$/ }, () => ({ path: "e", namespace: "e" }));
        b.onLoad({ filter: /.*/, namespace: "e" }, () => ({
          contents: "export const NuvioEngine = globalThis.__engine;"
        }));
      }
    }
  ]
});
mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
const { handleTorrentRequest } = await import(
  `data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`
);
const open = (infoHash) => handleTorrentRequest("torrentOpen", { infoHash, settings: {} });
const stream = (infoHash) => handleTorrentRequest("torrentStream", { infoHash, fileIndex: 0 });

test("a newer torrent replaces the pending one and a late stream is stopped", async () => {
  const first = open("a");
  const second = open("b");
  assert.equal((await first).errorCode, "SUPERSEDED");
  // The number belongs to the first request of the same torrent: the hash decides.
  events.push({ type: 2, requestId: 99, torrentId: "b" });
  mock.timers.tick(100);
  assert.equal((await second).files[0].path, "b");

  const late = stream("b");
  const lateRequest = requests;
  const third = open("c");
  assert.equal((await late).errorCode, "SUPERSEDED");
  assert.equal((await stream("b")).errorCode, "SUPERSEDED");
  events.push({ type: 4, requestId: lateRequest, streamId: "late" });
  events.push({ type: 2, requestId: 0, torrentId: "c" });
  mock.timers.tick(100);
  assert.equal((await third).returnValue, true);
  assert.deepEqual(stopped, ["late"]);

  const current = stream("c");
  events.push({ type: 4, requestId: requests, streamId: "current", url: "u" });
  mock.timers.tick(100);
  assert.equal((await current).url, "u");
  await handleTorrentRequest("torrentStop", { infoHash: "b" });
  assert.deepEqual(stopped, ["late"]);
  const failed = open("x");
  await handleTorrentRequest("torrentStop", { infoHash: "x" });
  assert.equal((await failed).errorCode, "SUPERSEDED");
  assert.deepEqual(stopped, ["late"]);
  await handleTorrentRequest("torrentStop", { infoHash: "c" });
  assert.deepEqual(stopped, ["late", "current"]);
});

test("a torrent without peers fails and is removed", async () => {
  const pending = open("d");
  mock.timers.tick(90000);
  assert.equal((await pending).errorCode, "TORRENT_FAILED");
  assert.equal(stopped.at(-1), "removed d");
});
