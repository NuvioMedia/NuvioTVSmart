import assert from "node:assert/strict";
import { test } from "node:test";
import { PlayerController } from "./playerController.js";

test("hls.js teardown leaves no revoked blob on the video element (#2702)", () => {
  const teardown = (src, hlsInstance) => {
    const calls = [];
    const video = {
      getAttribute: () => src,
      removeAttribute: (name) => calls.push(`remove ${name}`),
      load: () => calls.push("load")
    };
    PlayerController.teardownHlsInstance.call({
      video,
      hlsInstance,
      clearHlsBufferStallWarning() {}
    });
    return calls;
  };
  const hls = { destroy() {} };
  assert.deepEqual(teardown("blob:file:///1", hls), ["remove src", "load"]);
  // hls.js already cleaned up, or the element belongs to another source.
  assert.deepEqual(teardown(null, hls), []);
  assert.deepEqual(teardown("https://example.invalid/a.mp4", hls), []);
  assert.deepEqual(teardown("blob:file:///1", null), []);
});
