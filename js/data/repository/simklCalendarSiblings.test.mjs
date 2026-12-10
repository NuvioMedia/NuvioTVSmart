import assert from "node:assert/strict";
import test from "node:test";
import { buildSimklSiblings, isSimklDroppedForContent } from "./simklSyncService.js";

const entry = (status, ids, mediaType = "anime") => ({
  status,
  mediaType,
  show: { title: "Show", ids }
});

test("simkl entries sharing an alias form one sibling group", () => {
  const siblings = buildSimklSiblings({
    entries: [
      entry("watching", { mal: 1, kitsu: 10, simkl: 100 }),
      entry("watching", { mal: 2, kitsu: 11, simkl: 101 })
    ]
  });
  assert.deepEqual(siblings["kitsu:10"], ["mal:1", "simkl:100"]);
  assert.deepEqual(siblings["mal:2"], ["kitsu:11", "simkl:101"]);
});

test("merged entries share the whole alias group", () => {
  const siblings = buildSimklSiblings({
    entries: [
      entry("watching", { mal: 1, kitsu: 10 }),
      entry("watching", { kitsu: 10, simkl: 100 })
    ]
  });
  assert.deepEqual(siblings["kitsu:10"].sort(), ["mal:1", "simkl:100"]);
  assert.deepEqual(siblings["simkl:100"].sort(), ["kitsu:10", "mal:1"]);
});

test("on hold and dropped are opt-outs for the calendar", () => {
  const snapshot = {
    entries: [
      entry("hold", { mal: 1, kitsu: 10 }),
      entry("dropped", { mal: 2, kitsu: 11 }),
      entry("watching", { mal: 3, kitsu: 12 })
    ]
  };
  assert.equal(isSimklDroppedForContent(snapshot, "kitsu:10"), true);
  assert.equal(isSimklDroppedForContent(snapshot, "mal:2"), true);
  assert.equal(isSimklDroppedForContent(snapshot, "kitsu:12"), false);
  assert.equal(isSimklDroppedForContent(snapshot, ""), false);
});
