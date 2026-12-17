// #1984: Tizen 5.0/5.5 run the local services on Node 4.4.3, whose built-in
// roots reject current CAs (ISRG Root X1), so embedded subtitle reads failed
// with "unable to get local issuer certificate". On legacy Node the media and
// subtitle readers must verify HTTPS against the bundled plugin-ca.pem roots;
// newer runtimes must keep their default store.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const https = require("https");
const http = require("http");

const legacyTrustedCa = require("../services/tizen/runtime/legacy-trusted-ca.cjs");
const bitmapSubtitles = require("../services/webos/src/bitmapSubtitles.js");
const tx3gParser = require("../services/tizen/runtime/tx3g-subtitle-parser.cjs");
const patchEngineFsTracksReader = require("../services/tizen/runtime/enginefs-tracks-reader-patch.cjs");

const realVersions = process.versions;

function withNodeVersion(version, run) {
  Object.defineProperty(process, "versions", {
    value: { ...realVersions, node: version },
    configurable: true
  });
  legacyTrustedCa._test.reset();
  return Promise.resolve()
    .then(run)
    .finally(() => {
      Object.defineProperty(process, "versions", { value: realVersions, configurable: true });
      legacyTrustedCa._test.reset();
    });
}

// Capture the options a reader passes to http(s).request and fail the request
// immediately, so no network access is needed.
async function captureRequestOptions(run) {
  const captured = [];
  const originals = { https: https.request, http: http.request };
  const fake = (options) => {
    captured.push(options);
    const listeners = {};
    const req = {
      on(event, listener) {
        listeners[event] = listener;
        return req;
      },
      setTimeout() {
        return req;
      },
      end() {
        setImmediate(() => listeners.error && listeners.error(new Error("captured")));
      },
      abort() {},
      destroy() {}
    };
    return req;
  };
  https.request = fake;
  http.request = fake;
  try {
    await run().catch(() => {});
  } finally {
    https.request = originals.https;
    http.request = originals.http;
  }
  return captured;
}

const bundledRoots = legacyTrustedCa._test.readCaList(
  path.join(rootDir, "services", "plugin-ca.pem")
);

test("legacy-trusted-ca reads the bundled Mozilla roots next to the plugin service", () => {
  assert.equal(
    legacyTrustedCa._test.defaultPemPath(),
    path.join(rootDir, "services", "plugin-ca.pem")
  );
  assert.ok(
    Array.isArray(bundledRoots) && bundledRoots.length > 100,
    "plugin-ca.pem should hold the Mozilla roots"
  );
  assert.ok(bundledRoots.every((pem) => pem.startsWith("-----BEGIN CERTIFICATE-----")));
  assert.equal(legacyTrustedCa._test.readCaList(path.join(rootDir, "missing.pem")), null);
});

test("legacy-trusted-ca is a no-op on Node 6+ and returns the roots on Node 4", async () => {
  assert.equal(legacyTrustedCa(), null);
  await withNodeVersion("6.0.0", () => assert.equal(legacyTrustedCa(), null));
  await withNodeVersion("4.4.3", () => {
    assert.deepEqual(legacyTrustedCa(), bundledRoots);
    assert.deepEqual(bitmapSubtitles._test.legacyTrustedCa(), bundledRoots);
  });
});

test("embedded subtitle range reads pass the bundled roots for HTTPS on Node 4 only", async () => {
  const read = (url) => () => bitmapSubtitles.matroska.requestRange(url, 0, 15, 16);

  const modern = await captureRequestOptions(read("https://example.test/video.mkv"));
  assert.equal(modern.length, 1);
  assert.equal(modern[0].ca, undefined);

  await withNodeVersion("4.4.3", async () => {
    const secure = await captureRequestOptions(read("https://example.test/video.mkv"));
    assert.equal(secure.length, 1);
    assert.deepEqual(secure[0].ca, bundledRoots);
    assert.notEqual(secure[0].rejectUnauthorized, false);

    const plain = await captureRequestOptions(read("http://example.test/video.mkv"));
    assert.equal(plain.length, 1);
    assert.equal(plain[0].ca, undefined);
  });
});

test("tx3g range reads pass the bundled roots for HTTPS on Node 4 only", async () => {
  const read = (url) => () =>
    tx3gParser.extractTx3gWindow({ url, trackId: 1, startSeconds: 0, endSeconds: 10 });

  const modern = await captureRequestOptions(read("https://example.test/video.mp4"));
  assert.ok(modern.length >= 1);
  assert.equal(modern[0].ca, undefined);

  await withNodeVersion("4.4.3", async () => {
    const secure = await captureRequestOptions(read("https://example.test/video.mp4"));
    assert.ok(secure.length >= 1);
    assert.deepEqual(secure[0].ca, bundledRoots);
    assert.notEqual(secure[0].rejectUnauthorized, false);

    const plain = await captureRequestOptions(read("http://example.test/video.mp4"));
    assert.ok(plain.length >= 1);
    assert.equal(plain[0].ca, undefined);
  });
});

test("EngineFS tracks reader patch adds the legacy roots to the vendored range reader", () => {
  const fixture =
    'var a=h(i.url.split("//"),1)[0],u={range:"bytes=".concat(e[0],"-").concat(e[1])};' +
    '("http:"===a?A:U).get(i.url,{headers:u},n).on("error",t)';
  const patchedFixture = patchEngineFsTracksReader(fixture, { legacyTrustedCa: true });
  assert.ok(
    patchedFixture.includes(
      '("http:"===a?A:U).get(i.url,{headers:u,ca:require("./legacy-trusted-ca.cjs")()||void 0},n)'
    )
  );

  const runtimeSource = readFileSync(
    path.join(rootDir, "services", "tizen", "runtime", "media-http.cjs"),
    "utf8"
  );
  const patchedRuntime = patchEngineFsTracksReader(runtimeSource, { legacyTrustedCa: true });
  assert.equal(patchedRuntime.split('require("./legacy-trusted-ca.cjs")').length - 1, 1);
  assert.equal(
    patchEngineFsTracksReader(patchedRuntime, { legacyTrustedCa: true }),
    patchedRuntime
  );
});

test("the shared tracks reader patch keeps the Tizen CA helper off webOS", () => {
  // webOS runs the same bundle on Node 8 (#1993). Injecting the Tizen-only
  // require there made /tracks throw and answer [] because the webOS package
  // does not ship legacy-trusted-ca.cjs.
  const webOsRuntime = readFileSync(
    path.join(rootDir, "services", "webos", "runtime", "media-http.cjs"),
    "utf8"
  );
  const patched = patchEngineFsTracksReader(webOsRuntime);
  assert.ok(patched.includes("NUVIO_TRACKS_READER_FIXES"), "the shared fixes still apply");
  assert.equal(patched.includes("legacy-trusted-ca"), false);

  const tizenPatchBuilder = readFileSync(
    path.join(rootDir, "services", "tizen", "runtime", "tizen-media-runtime-patch.cjs"),
    "utf8"
  );
  assert.match(
    tizenPatchBuilder,
    /enginefs-tracks-reader-patch\.cjs"\)\(source, \{\s*legacyTrustedCa: true\s*\}\)/
  );
});
