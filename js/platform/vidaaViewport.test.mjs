import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { test } from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const script = /<script>\s*(\(function configureTizenLaunch\(\)[\s\S]*?)<\/script>/.exec(html)?.[1];
assert.ok(script, "launch viewport script missing");

function run(platform) {
  const viewport = {
    name: "viewport",
    content: "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no",
    setAttribute(name, value) {
      this[name] = value;
    }
  };
  const document = {
    querySelector: (selector) => (selector === "meta[name='viewport']" ? viewport : null),
    createElement: () => viewport,
    head: { appendChild: () => {} }
  };
  const window = { location: { search: "" }, navigator: { userAgent: "" } };
  const context = { __NUVIO_PLATFORM__: platform, document, window, console };
  vm.runInNewContext(script, context);
  return { platform: context.__NUVIO_PLATFORM__, content: viewport.content };
}

test("VIDAA launch uses the 1920x1080 TV canvas like Tizen", () => {
  const vidaa = run("vidaa");
  assert.equal(vidaa.platform, "vidaa");
  assert.match(vidaa.content, /^width=1920, height=1080,/);
  const tizen = run("tizen");
  assert.equal(tizen.platform, "tizen");
  assert.match(tizen.content, /^width=1920, height=1080,/);
  const browser = run(undefined);
  assert.equal(browser.platform, undefined);
  assert.equal(
    browser.content,
    "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"
  );
});
