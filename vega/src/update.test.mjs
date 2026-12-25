import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import {
  getLatestAppUpdateWithRetry,
  hasVegaPackage
} from "../../js/core/update/appUpdateService.js";
import { packageFor, verifiedArchive } from "../update/store.js";

const SHELL = "0123456789abcdef0123456789abcdef";
const DIGEST = "sha256:" + "a".repeat(64);

function releaseAsset(overrides = {}) {
  const name = "NuvioTV-Vega-armv7-1.7.0.vpkg";
  return {
    name,
    browser_download_url:
      "https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.7.0/" + name,
    state: "uploaded",
    digest: "sha256:" + "b".repeat(64),
    size: 123,
    ...overrides
  };
}

function uiRelease({
  tag = "1.7.0",
  shell = SHELL,
  digest = DIGEST,
  size = 123,
  overrides = {},
  assetChanges = {}
} = {}) {
  const name = `NuvioTV-Vega-UI-${tag.replace(/^v/, "")}-${shell}.zip`;
  const asset = {
    name,
    browser_download_url: `https://github.com/NuvioMedia/NuvioTVSmart/releases/download/${tag}/${name}`,
    state: "uploaded",
    digest,
    size,
    ...assetChanges
  };
  return {
    asset,
    release: {
      tag_name: tag,
      draft: false,
      prerelease: false,
      assets: [asset, releaseAsset()],
      ...overrides
    }
  };
}

test("Vega only announces a newer stable release with the official ARMv7 package", async () => {
  const check = (overrides = {}, changes = {}, platform = "vega") =>
    getLatestAppUpdateWithRetry({
      currentVersion: "1.6.5",
      platform,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          tag_name: "1.7.0",
          assets: [releaseAsset(changes)],
          ...overrides
        })
      }),
      maxAttempts: 1
    });
  assert.equal((await check()).tag, "1.7.0");
  assert.equal(await check({ prerelease: true }), null);
  assert.equal(await check({ draft: true }), null);
  assert.equal(await check({ assets: [] }), null);
  assert.equal(await check({}, { digest: null }), null);
  assert.equal(await check({}, { name: releaseAsset().name.replace("armv7", "aarch64") }), null);
  assert.equal(await check({}, { browser_download_url: "https://example.org/x.vpkg" }), null);
  assert.equal((await check({ assets: [] }, {}, "browser")).tag, "1.7.0");
});

test("Vega update check attaches the verified UI package for the installed shell", async (t) => {
  t.after(() => delete globalThis.__NUVIO_VEGA_UPDATE__);
  const { asset, release } = uiRelease();
  assert.equal(hasVegaPackage(release), true);
  globalThis.__NUVIO_VEGA_UPDATE__ = {
    packageFor: (payload) => (payload === release ? asset : null)
  };
  const update = await getLatestAppUpdateWithRetry({
    currentVersion: "1.6.5",
    platform: "vega",
    maxAttempts: 1,
    fetchImpl: async () => ({ ok: true, json: async () => release })
  });
  assert.deepEqual(update.vegaPackage, asset);
  assert.equal(update.assetSizeBytes, 123);

  globalThis.__NUVIO_VEGA_UPDATE__ = { packageFor: () => null };
  const manual = await getLatestAppUpdateWithRetry({
    currentVersion: "1.6.5",
    platform: "vega",
    maxAttempts: 1,
    fetchImpl: async () => ({ ok: true, json: async () => release })
  });
  assert.equal(manual.vegaPackage, null);
  assert.equal(manual.assetSizeBytes, 0);
});

test("Vega UI package selection validates release, shell and checksum metadata", () => {
  const { release } = uiRelease();
  assert.equal(packageFor(release, SHELL).digest, DIGEST);
  assert.equal(packageFor(release, "short"), null);
  assert.equal(packageFor({ ...release, draft: true }, SHELL), null);
  assert.equal(packageFor({ ...release, prerelease: true }, SHELL), null);
  assert.equal(packageFor({ ...release, tag_name: "1.7" }, SHELL), null);
  for (const changes of [
    { name: "NuvioTV-Vega-UI-1.7.0-ffffffffffffffffffffffffffffffff.zip" },
    { browser_download_url: "https://example.org/file.zip" },
    { state: "starter" },
    { digest: "md5:abc" },
    { digest: "sha256:" + "A".repeat(64) },
    { size: 0 },
    { size: 13 * 1024 * 1024 }
  ]) {
    assert.equal(packageFor(uiRelease({ assetChanges: changes }).release, SHELL), null);
  }
});

async function createArchive(manifest, files = {}) {
  const zip = new JSZip();
  if (manifest) zip.file("manifest.json", JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  const digest =
    "sha256:" + Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
  return { bytes: new Uint8Array(bytes), asset: { size: bytes.length, digest, tag: "v1.7.0" } };
}

const archiveFiles = {
  "app.bundle.js": "main",
  "chunks/player.js": "player",
  "chunks/settings.js": "settings",
  "css/bundle.css": "css",
  "res/i18n/en.js": "locale"
};

test("Vega UI archive requires an exact checksum and matching shell manifest", async () => {
  const { bytes, asset } = await createArchive({ shell: SHELL, version: "1.7.0" }, archiveFiles);
  const zip = await verifiedArchive(bytes, asset, SHELL);
  assert.equal(await zip.file("app.bundle.js").async("string"), "main");

  await assert.rejects(
    verifiedArchive(bytes, { ...asset, size: asset.size + 1 }, SHELL),
    /Incomplete Vega update/
  );
  await assert.rejects(
    verifiedArchive(bytes, { ...asset, digest: "sha256:" + "0".repeat(64) }, SHELL),
    /checksum mismatch/
  );
  await assert.rejects(verifiedArchive(bytes, asset, "f".repeat(32)), /Nuvio TV Installer/);

  const wrongVersion = await createArchive({ shell: SHELL, version: "1.7.1" }, archiveFiles);
  await assert.rejects(verifiedArchive(wrongVersion.bytes, wrongVersion.asset, SHELL), /Installer/);

  const incomplete = await createArchive(
    { shell: SHELL, version: "1.7.0" },
    {
      "app.bundle.js": "main"
    }
  );
  await assert.rejects(verifiedArchive(incomplete.bytes, incomplete.asset, SHELL), /Installer/);
  const noManifest = await createArchive(null, archiveFiles);
  await assert.rejects(verifiedArchive(noManifest.bytes, noManifest.asset, SHELL));
});
