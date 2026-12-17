import assert from "node:assert/strict";
import test from "node:test";
import {
  isNuvioAppLink,
  orderStreamsByPreferredAddon,
  selectAutoPlayStream,
  STREAM_AUTO_PLAY_MODE
} from "./streamAutoPlaySelector.js";
import { orderStreamsByAddonOrder } from "./streamOrdering.js";

const options = {
  mode: STREAM_AUTO_PLAY_MODE.FIRST_STREAM,
  source: "ALL_SOURCES",
  installedAddonNames: new Set(["AddonA"]),
  selectedAddons: new Set(),
  selectedPlugins: new Set()
};

test("a nuvio:// stream is auto-selected like Android", () => {
  const link = { addonName: "AddonA", name: "Open details", externalUrl: "nuvio://tmdb/movie/603" };
  assert.equal(isNuvioAppLink(link), true);
  assert.equal(selectAutoPlayStream([link], options), link);
});

test("other external links stay out of auto-play", () => {
  const page = { addonName: "AddonA", name: "Open page", externalUrl: "https://example.com/watch" };
  assert.equal(isNuvioAppLink(page), false);
  assert.equal(selectAutoPlayStream([page], options), null);
});

test("the nuvio link also wins the binge-group lookup", () => {
  const link = {
    addonName: "AddonA",
    name: "Open details",
    externalUrl: "nuvio://tmdb/movie/603",
    behaviorHints: { bingeGroup: "addon|group" }
  };
  assert.equal(
    selectAutoPlayStream([link], {
      ...options,
      preferBingeGroupInSelection: true,
      preferredBingeGroup: "addon|group"
    }),
    link
  );
});

test("the watched addon is ordered before installed order, servers and debrid", () => {
  const streams = [
    { addonName: "Server", url: "https://server.test/a.mkv" },
    { addonName: "AddonA", url: "https://a.test/a.mkv" },
    { addonName: "AddonB", url: "https://b.test/a.mkv" }
  ];
  assert.deepEqual(
    orderStreamsByPreferredAddon(streams, "AddonB").map((stream) => stream.addonName),
    ["AddonB", "Server", "AddonA"]
  );
  assert.deepEqual(
    orderStreamsByPreferredAddon(streams, "Missing").map((stream) => stream.addonName),
    ["Server", "AddonA", "AddonB"]
  );
  const ordered = orderStreamsByAddonOrder(
    [
      { addonName: "AddonA", addonOrderIndex: 2, streamOrigin: { kind: "addon", addonOrderIndex: 2 } },
      { addonName: "AddonB", addonOrderIndex: 4, streamOrigin: { kind: "addon", addonOrderIndex: 4 } },
      { addonName: "DirectDebrid", streamOrigin: { kind: "debrid" } }
    ],
    [],
    {
      isDirectDebrid: (stream) => stream.addonName === "DirectDebrid",
      firstAddonName: "AddonB"
    }
  );
  assert.deepEqual(
    ordered.map((stream) => stream.addonName),
    ["AddonB", "DirectDebrid", "AddonA"]
  );
});

test("auto-play prefers the watched addon within filename, binge and regex selection", () => {
  const streams = [
    {
      addonName: "AddonB",
      name: "1080p",
      url: "https://b.test/show.s01e02.mkv",
      behaviorHints: { filename: "Show.S01E02.mkv" }
    },
    {
      addonName: "AddonA",
      name: "1080p",
      url: "https://a.test/show.s01e02.mkv",
      behaviorHints: { filename: "Show.S01E02.mkv" }
    }
  ];
  const preferred = {
    ...options,
    installedAddonNames: new Set(["AddonA", "AddonB"]),
    preferredAddonName: "AddonA"
  };
  assert.equal(selectAutoPlayStream(streams, preferred).addonName, "AddonA");
  assert.equal(
    selectAutoPlayStream(streams, {
      ...preferred,
      mode: STREAM_AUTO_PLAY_MODE.MANUAL,
      filenameOnlyFallback: true,
      preferredFilename: "Show.S01E02.mkv"
    }).addonName,
    "AddonA"
  );
  assert.equal(
    selectAutoPlayStream(streams, {
      ...preferred,
      mode: STREAM_AUTO_PLAY_MODE.REGEX_MATCH,
      regexPattern: "1080p"
    }).addonName,
    "AddonA"
  );
  assert.equal(
    selectAutoPlayStream(streams, { ...preferred, preferredAddonName: "Missing" }).addonName,
    "AddonB"
  );
});

test("a watched addon's source beats another addon's filename match", () => {
  const streams = [
    {
      addonName: "AddonB",
      name: "1080p",
      url: "https://b.test/show.s01e02.mkv",
      behaviorHints: { filename: "Show.S01E02.mkv" }
    },
    {
      addonName: "AddonA",
      name: "1080p",
      url: "https://a.test/show.s01e02.other.mkv",
      behaviorHints: { filename: "Show.S01E02.OTHER.mkv" }
    }
  ];
  const selected = selectAutoPlayStream(streams, {
    ...options,
    installedAddonNames: new Set(["AddonA", "AddonB"]),
    preferredFilename: "Show.S01E02.mkv",
    filenameOnlyFallback: true,
    preferredAddonName: "AddonA"
  });
  assert.equal(selected?.addonName, "AddonA");
});
