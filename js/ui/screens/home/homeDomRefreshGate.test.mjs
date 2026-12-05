import assert from "node:assert/strict";
import test from "node:test";
import { shouldRefreshHomeDomDerivedSetup } from "./homeDomUpdate.js";

test("unchanged markup with a live navigation model skips DOM-derived setup", () => {
  assert.equal(
    shouldRefreshHomeDomDerivedSetup({ markupUnchanged: true, hasNavigationModel: true }),
    false
  );
});

test("a markup change or an invalidated navigation model refreshes DOM-derived setup", () => {
  assert.equal(
    shouldRefreshHomeDomDerivedSetup({ markupUnchanged: false, hasNavigationModel: true }),
    true
  );
  assert.equal(
    shouldRefreshHomeDomDerivedSetup({ markupUnchanged: true, hasNavigationModel: false }),
    true
  );
});
