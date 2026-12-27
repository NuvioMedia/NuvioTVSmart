import assert from "node:assert/strict";
import test from "node:test";
import { createMetaDetailsScreenMethods01 } from "./metaDetailsScreenMethods-01-get-route-state-key.js";
import { createMetaDetailsScreenMethods02 } from "./metaDetailsScreenMethods-02-mount.js";
import { createMetaDetailsScreenMethods05 } from "./metaDetailsScreenMethods-05-resolve-initial-selected-season.js";
import { createMetaDetailsScreenMethods21 } from "./metaDetailsScreenMethods-21-consume-back-request.js";

test("Back while the metadata is loading leaves the page and keeps no content from the previous title", async (t) => {
  const container = {
    innerHTML: "",
    style: {},
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const savedDocument = globalThis.document;
  t.after(() => (globalThis.document = savedDocument));
  globalThis.document = { getElementById: () => container };
  const screen = {
    ...createMetaDetailsScreenMethods01(),
    ...createMetaDetailsScreenMethods02(),
    ...createMetaDetailsScreenMethods05(),
    ...createMetaDetailsScreenMethods21(),
    meta: { id: "tt1", name: "Title A" },
    stopTrailerPlayback() {},
    cancelTraktCommentsRequest() {},
    bindTrailerProxyMessaging() {},
    captureDetailFocus: () => null,
    loadDetail: () => new Promise(() => {})
  };

  await screen.mount({ itemId: "tt2", itemType: "movie" });

  // The route is already in the browser history here, so Back must reach the router.
  assert.equal(screen.consumeBackRequest(), false);
  assert.equal(screen.captureRouteState().meta, null);
});
