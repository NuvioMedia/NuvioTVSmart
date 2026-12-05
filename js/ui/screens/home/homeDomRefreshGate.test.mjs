import assert from "node:assert/strict";
import test from "node:test";
import { shouldRefreshHomeDomDerivedSetup } from "./homeDomUpdate.js";

test("unchanged markup with a valid navigation model skips DOM-derived setup", () => {
  assert.equal(
    shouldRefreshHomeDomDerivedSetup({ markupUnchanged: true, navigationModelValid: true }),
    false
  );
});

test("a markup change or an invalidated navigation model refreshes DOM-derived setup", () => {
  assert.equal(
    shouldRefreshHomeDomDerivedSetup({ markupUnchanged: false, navigationModelValid: true }),
    true
  );
  assert.equal(
    shouldRefreshHomeDomDerivedSetup({ markupUnchanged: true, navigationModelValid: false }),
    true
  );
});
