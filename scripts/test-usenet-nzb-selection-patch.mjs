import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const patch = require("../services/tizen/runtime/usenet-nzb-selection-patch.cjs");

for (const platform of ["tizen", "webos"]) {
  test(`${platform} NZB runtime selects the requested episode file and keeps idempotence`, async () => {
    const bundle = await readFile(
      new URL(`../services/${platform}/runtime/media-http.cjs`, import.meta.url),
      "utf8"
    );
    const patched = patch(bundle);
    assert.notEqual(patched, bundle);
    assert.ok(patched.includes("/* NUVIO_USENET_NZB_SELECTION */"));
    assert.doesNotThrow(() => new Function(patched));
    assert.equal(patch(patched), patched);

    const marker = patched.indexOf("/* NUVIO_USENET_NZB_SELECTION */");
    const target = patched.indexOf("fileNames=interestingFiles.map", marker);
    let helper = patched.slice(marker, target);
    helper = helper.replace(/return\s*$/, "");
    const pick = new Function("interestingFiles", "req", `${helper}; return interestingFiles;`);
    const files = () => [
      [{ subject: "Show.S01E01.1080p.WEB-DL.mkv" }],
      [{ subject: "Show.S01E02.1080p.WEB-DL.mkv" }],
      [{ subject: "Show.S01E03.1080p.WEB-DL.mkv" }]
    ];
    const labels = (list) => list.map((entry) => entry[0].subject);
    assert.deepEqual(
      labels(pick(files(), { body: { season: 1, episode: 2 } })),
      [
        "Show.S01E02.1080p.WEB-DL.mkv",
        "Show.S01E01.1080p.WEB-DL.mkv",
        "Show.S01E03.1080p.WEB-DL.mkv"
      ]
    );
    assert.deepEqual(
      labels(pick(files(), { body: { fileMustInclude: "s01e03" } })),
      [
        "Show.S01E03.1080p.WEB-DL.mkv",
        "Show.S01E01.1080p.WEB-DL.mkv",
        "Show.S01E02.1080p.WEB-DL.mkv"
      ]
    );
    assert.deepEqual(
      labels(pick(files(), { body: {} })),
      [
        "Show.S01E01.1080p.WEB-DL.mkv",
        "Show.S01E02.1080p.WEB-DL.mkv",
        "Show.S01E03.1080p.WEB-DL.mkv"
      ]
    );
  });
}
