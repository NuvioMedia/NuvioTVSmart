import assert from "node:assert/strict";
import { test } from "node:test";
import { isTerminalHlsHttpStatus } from "./hlsNetworkErrorPolicy.js";

// Android PlayerLoadErrorHandlingPolicy treats a permanent HTTP answer as
// terminal; 426 (Upgrade Required) joins the list so hls.js fails fast instead
// of retrying the same HTTP/1.1 request for its whole retry budget.
test("terminal HLS statuses include permanent 4xx responses and 426", () => {
  for (const status of [400, 401, 403, 404, 410, 426]) {
    assert.equal(isTerminalHlsHttpStatus(status), true, `HTTP ${status}`);
  }
  for (const status of [0, 200, 302, 402, 416, 425, 428, 500, 503]) {
    assert.equal(isTerminalHlsHttpStatus(status), false, `HTTP ${status}`);
  }
});
