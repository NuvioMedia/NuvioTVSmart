import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import {
  TIZEN_BASE_SCREEN_RESOLUTION_METADATA,
  TIZEN_STANDARD_VIEWPORT,
  TIZEN_ULTRAWIDE_VIEWPORT,
  buildTizenViewportBootScript,
  isTizenUltrawideViewport,
  upsertTizenBaseScreenResolutionMetadata
} from "./tizenViewport.js";

test("only 21:9 and wider Tizen panels are treated as ultrawide", () => {
  assert.equal(isTizenUltrawideViewport(1920, 1080), false);
  assert.equal(isTizenUltrawideViewport(1280, 720), false);
  assert.equal(isTizenUltrawideViewport(3840, 2160), false);
  assert.equal(isTizenUltrawideViewport(2560, 1080), true);
  assert.equal(isTizenUltrawideViewport(3440, 1440), true);
  assert.equal(isTizenUltrawideViewport(3840, 1080), true);
  assert.equal(isTizenUltrawideViewport(0, 1080), false);
});

test("the packaged boot script keeps device-width on ultrawide and restores 1920x1080 elsewhere", () => {
  const script = buildTizenViewportBootScript()
    .replace(/^\s*<script>\s*/, "")
    .replace(/\s*<\/script>\s*$/, "");
  const run = ({ width, height }) => {
    const classes = [];
    const viewport = {
      content: TIZEN_ULTRAWIDE_VIEWPORT,
      setAttribute(name, value) {
        this[name] = value;
      }
    };
    const context = {
      window: { innerWidth: width, innerHeight: height, screen: { width, height } },
      document: {
        documentElement: {
          clientWidth: width,
          clientHeight: height,
          classList: { add: (name) => classes.push(name) }
        },
        querySelector: (selector) => (selector === "meta[name='viewport']" ? viewport : null)
      }
    };
    vm.runInNewContext(script, context);
    return { content: viewport.content, classes };
  };
  assert.deepEqual(run({ width: 2560, height: 1080 }), {
    content: TIZEN_ULTRAWIDE_VIEWPORT,
    classes: ["tizen-ultrawide"]
  });
  assert.deepEqual(run({ width: 3840, height: 1080 }), {
    content: TIZEN_ULTRAWIDE_VIEWPORT,
    classes: ["tizen-ultrawide"]
  });
  assert.deepEqual(run({ width: 1920, height: 1080 }), {
    content: TIZEN_STANDARD_VIEWPORT,
    classes: []
  });
  assert.deepEqual(run({ width: 1280, height: 720 }), {
    content: TIZEN_STANDARD_VIEWPORT,
    classes: []
  });
});

test("wrapper metadata upsert adds or replaces the extensive base screen resolution", () => {
  assert.equal(TIZEN_BASE_SCREEN_RESOLUTION_METADATA.includes('value="extensive"'), true);
  const config = '<widget xmlns:tizen="http://tizen.org/ns/widgets"><name>Nuvio</name></widget>';
  const updated = upsertTizenBaseScreenResolutionMetadata(config);
  assert.equal(
    updated,
    `<widget xmlns:tizen="http://tizen.org/ns/widgets">\n    ${TIZEN_BASE_SCREEN_RESOLUTION_METADATA}<name>Nuvio</name></widget>`
  );
  assert.equal(upsertTizenBaseScreenResolutionMetadata(updated), updated);
  const outdated = updated.replace('value="extensive"', 'value="fullscreen"');
  assert.equal(upsertTizenBaseScreenResolutionMetadata(outdated), updated);
});
