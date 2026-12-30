import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { patchWebOsMediaRuntimeCode } = require("../services/webos/src/serverHost.js");

test("webOS torrents can pass 3.5 MB/s even when the TV saved the old limit", async () => {
  const bundle = await readFile(
    new URL("../services/webos/runtime/media-http.cjs", import.meta.url),
    "utf8"
  );
  const source = patchWebOsMediaRuntimeCode(bundle, "media-http.cjs");
  const start = source.indexOf("enginefs.getDefaults=function(ih){");
  const end = source.indexOf("const rarHttp=", start);
  assert.ok(start >= 0 && end > start);
  const defaultsFor = (totalMb) =>
    new Function(
      "settings",
      "argv",
      "os",
      "defaultTrackers",
      "isPositiveInteger",
      `const enginefs={};${source.slice(start, end)};return enginefs.getDefaults;`
    )(
      { cacheSize: 0, btDownloadSpeedHardLimit: 3670016 },
      {},
      { totalmem: () => totalMb * 1024 * 1024 },
      [],
      (value) => Number.isInteger(value) && value > 0
    )("a".repeat(40));
  assert.equal(defaultsFor(2600).growler.pulse, 12582912);
  assert.equal(defaultsFor(1331).growler.pulse, 3670016);
});
