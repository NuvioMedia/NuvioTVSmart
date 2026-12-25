import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { createExternalMemoryCheck } = createRequire(import.meta.url)(
  "../services/webos/src/externalMemoryGuard.js"
);
const MB = 1024 * 1024;

test("the guard collects only after buffers grow past what the last collection left", () => {
  let external = 5 * MB;
  let collections = 0;
  const check = createExternalMemoryCheck(
    () => {
      collections += 1;
      external = 47 * MB;
    },
    () => external
  );
  external = 16 * MB;
  assert.equal(check(), false);
  external = 60 * MB;
  assert.equal(check(), true);
  // The live ring stays at 47 MB: it must not trigger a collection every tick.
  assert.equal(check(), false);
  external = 58 * MB;
  assert.equal(check(), false);
  external = 59 * MB;
  assert.equal(check(), true);
  assert.equal(collections, 2);
  // Memory released elsewhere lowers the reference.
  external = 3 * MB;
  assert.equal(check(), false);
  external = 15 * MB;
  assert.equal(check(), true);
});
