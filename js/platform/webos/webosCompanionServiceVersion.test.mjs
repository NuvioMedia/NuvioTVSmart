import assert from "node:assert/strict";
import test from "node:test";
import { supportsWebOsCompanionService } from "./webosCompanionService.js";

test("the webOS companion service requires the Node 8 runtime", () => {
  assert.equal(supportsWebOsCompanionService(3), false);
  assert.equal(supportsWebOsCompanionService(4), false);
  assert.equal(supportsWebOsCompanionService(5), true);
  assert.equal(supportsWebOsCompanionService(6), true);
});
