import assert from "node:assert/strict";
import test from "node:test";
import { orderSourceNames, orderStreamsByAddonOrder } from "./streamOrdering.js";

const streams = [
  { addonName: "AddonA", addonOrderIndex: 2, streamOrigin: { kind: "addon", addonOrderIndex: 2 } },
  { addonName: "Plex", addonOrderIndex: 8, streamOrigin: { kind: "addon", addonOrderIndex: 8 } },
  { addonName: "DirectDebrid", streamOrigin: { kind: "debrid" } },
  { addonName: "Plex", addonOrderIndex: 8, streamOrigin: { kind: "addon", addonOrderIndex: 8 } },
  { addonName: "AddonB", addonOrderIndex: 4, streamOrigin: { kind: "addon", addonOrderIndex: 4 } }
];
const chips = [
  { name: "AddonA", orderIndex: 2 },
  { name: "AddonB", orderIndex: 4 },
  { name: "Plex", orderIndex: 8 }
];
const isDirectDebrid = (stream) => stream.addonName === "DirectDebrid";

test("preferred server sources come before direct debrid and addon order", () => {
  const ordered = orderStreamsByAddonOrder(streams, chips, {
    isDirectDebrid,
    preferredNames: ["Plex"]
  });
  assert.deepEqual(
    ordered.map((stream) => stream.addonName),
    ["Plex", "Plex", "DirectDebrid", "AddonA", "AddonB"]
  );
  assert.deepEqual(
    orderSourceNames(streams, chips, { isDirectDebrid, preferredNames: new Set(["Plex"]) }),
    ["Plex", "DirectDebrid", "AddonA", "AddonB"]
  );
  assert.deepEqual(
    orderStreamsByAddonOrder(streams, chips, { isDirectDebrid }).map((stream) => stream.addonName),
    ["DirectDebrid", "AddonA", "AddonB", "Plex", "Plex"]
  );
});
