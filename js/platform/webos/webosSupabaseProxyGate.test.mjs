import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function loadGate() {
  const source = readFileSync(new URL("./webosSupabaseProxy.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\r?\n/gm, "")
    .replace(/^export /gm, "");
  return vm.runInNewContext(`${source}\n;shouldProxySupabaseViaLuna`, {});
}

test("Luna Supabase proxy is kept for webOS older than 5 and unidentified runtimes", () => {
  const gate = loadGate();
  assert.equal(gate({ isLegacyTvRuntime: true, tvYear: 2016 }), true);
  assert.equal(gate({ isLegacyTvRuntime: true, tvYear: 2018 }), true);
  assert.equal(gate({ isLegacyTvRuntime: true, tvYear: 0 }), true);
});

test("webOS 5 (2020, Chromium 68) and newer fetch Supabase directly", () => {
  const gate = loadGate();
  assert.equal(gate({ isLegacyTvRuntime: true, tvYear: 2020 }), false);
  assert.equal(gate({ isLegacyTvRuntime: true, tvYear: 2021 }), false);
  assert.equal(gate({ isLegacyTvRuntime: false, tvYear: 2022 }), false);
});
