import assert from "node:assert/strict";
import test from "node:test";
import {
  isNuvioAppLink,
  selectAutoPlayStream,
  STREAM_AUTO_PLAY_MODE
} from "./streamAutoPlaySelector.js";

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
