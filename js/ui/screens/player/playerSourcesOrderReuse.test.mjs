import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};
const { createPlayerScreenMethods62 } =
  await import("./playerScreenMethods-62-render-audio-control-item.js");
const { createPlayerScreenMethods63 } =
  await import("./playerScreenMethods-63-get-source-request-key.js");
const { createPlayerScreenMethods64 } =
  await import("./playerScreenMethods-64-move-sources-focus.js");

// The order reads addonOrderIndex on every stream, so the reads reveal each new sort.
function createStream(url, addonName, order, reads) {
  return {
    url,
    addonName,
    get addonOrderIndex() {
      reads.count += 1;
      return order;
    }
  };
}

function createScreen(streamCandidates) {
  const node = {
    classList: { add() {}, remove() {}, contains: () => false }
  };
  return Object.assign(
    {},
    createPlayerScreenMethods62(),
    createPlayerScreenMethods63(),
    createPlayerScreenMethods64(),
    {
      streamCandidates,
      currentStreamIndex: 0,
      sourceFilter: "all",
      sourcesFocus: { zone: "list", index: 0 },
      sourcesPanelVisible: true,
      uiRefs: { sourcesPanel: { querySelector: () => node, querySelectorAll: () => [] } },
      canPlayWithoutAudio: () => false
    }
  );
}

test("moving through Sources reuses the order until the candidates change", async () => {
  const reads = { count: 0 };
  const screen = createScreen([
    createStream("b1", "B", 1, reads),
    createStream("a1", "A", 0, reads),
    createStream("b2", "B", 1, reads)
  ]);
  const urls = () => screen.getFilteredSources().map((stream) => stream.url);

  assert.deepEqual(urls(), ["a1", "b1", "b2"]);
  reads.count = 0;
  await screen.handleSourcesPanelKey({ keyCode: 40 });
  await screen.handleSourcesPanelKey({ keyCode: 40 });
  await screen.handleSourcesPanelKey({ keyCode: 38 });
  assert.equal(screen.sourcesFocus.index, 1);
  assert.equal(reads.count, 0, "the list was already ordered");

  screen.sourceFilter = "B";
  assert.deepEqual(urls(), ["b1", "b2"], "filters still apply to the reused order");
  screen.sourceFilter = "all";

  screen.streamCandidates = [...screen.streamCandidates, createStream("a2", "A", 0, reads)];
  assert.deepEqual(urls(), ["a1", "a2", "b1", "b2"], "new results are ordered again");

  let played = null;
  screen.playStreamCandidate = async (stream) => {
    played = stream.url;
  };
  await screen.handleSourcesPanelKey({ keyCode: 13 });
  assert.equal(played, "a2", "OK plays the source at the focused position");
});
