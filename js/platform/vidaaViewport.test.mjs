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

function run(platform, viewportSize = null) {
  const viewport = {
    name: "viewport",
    content: "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no",
    setAttribute(name, value) {
      this[name] = value;
    }
  };
  const classes = [];
  const document = {
    querySelector: (selector) => (selector === "meta[name='viewport']" ? viewport : null),
    createElement: () => viewport,
    documentElement: {
      clientWidth: viewportSize?.width,
      clientHeight: viewportSize?.height,
      classList: { add: (name) => classes.push(name) }
    },
    head: { appendChild: () => {} }
  };
  const window = {
    location: { search: "" },
    navigator: { userAgent: "" },
    innerWidth: viewportSize?.width,
    innerHeight: viewportSize?.height
  };
  const context = { __NUVIO_PLATFORM__: platform, document, window, console };
  vm.runInNewContext(script, context);
  return { platform: context.__NUVIO_PLATFORM__, content: viewport.content, classes };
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

test("Tizen ultrawide viewports stay responsive while 16:9 Tizen sets keep the fixed canvas", () => {
  for (const size of [
    { width: 2560, height: 1080 },
    { width: 3440, height: 1440 },
    { width: 3840, height: 1080 }
  ]) {
    const wide = run("tizen", size);
    assert.equal(
      wide.content,
      "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"
    );
    assert.deepEqual(wide.classes, ["tizen-ultrawide"]);
  }
  for (const size of [
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
    { width: 3840, height: 2160 }
  ]) {
    const standard = run("tizen", size);
    assert.match(standard.content, /^width=1920, height=1080,/);
    assert.deepEqual(standard.classes, []);
  }
  const vidaa = run("vidaa", { width: 2560, height: 1080 });
  assert.match(vidaa.content, /^width=1920, height=1080,/);
  assert.deepEqual(vidaa.classes, []);
});
