import test from "node:test";
import assert from "node:assert/strict";
import { getLatestAppUpdate, parseWebosPackage } from "./appUpdateService.js";
import { hasHomebrewChannel, resolveHomebrewInstaller } from "./homebrewUpdateInstaller.js";

const HASH = "ab".repeat(32);
const update = { webosPackage: { url: "https://github.com/NuvioMedia/x.ipk", sha256: HASH } };
const webos = { isWebOS: () => true };
const appId = "space.nuvio.webos";
const lunaWith = (request, subscribe) => ({ isAvailable: () => true, request, subscribe });
const rooted = async () => ({ root: true });

test("the package needs the exact asset, a checksum and an official URL", () => {
  const asset = {
    name: "NuvioTV-webOS-1.5.4.ipk",
    browser_download_url: "https://github.com/NuvioMedia/NuvioWeb/releases/x.ipk",
    digest: `sha256:${HASH}`
  };
  const parse = (patch, tag = "v1.5.4") =>
    parseWebosPackage({ assets: [{ ...asset, ...patch }] }, tag);
  assert.equal(parse({}).sha256, HASH);
  assert.equal(parse({}, "1.5.4").sha256, HASH);
  assert.equal(parse({ name: "NuvioTV-webOS-v1.5.4.ipk" }).sha256, HASH);
  assert.equal(parse({ digest: null }), null);
  assert.equal(parse({ name: "NuvioTV-webOS-1.5.3.ipk" }), null);
  assert.equal(parse({ browser_download_url: "https://example.com/x.ipk" }), null);
  assert.equal(parseWebosPackage({}, "1.5.4"), null);
});

test("a 1280x720 graphics plane takes only the Full HD package", () => {
  const asset = (name) => ({
    name,
    browser_download_url: `https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.9.0/${name}`,
    digest: `sha256:${HASH}`
  });
  const uhd = asset("NuvioTV-webOS-1.9.0.ipk");
  const fullHd = asset("NuvioTV-webOS-FullHD-1.9.0.ipk");
  const urlFor = (...assets) => parseWebosPackage({ assets }, "1.9.0")?.url;
  assert.equal(urlFor(uhd, fullHd), uhd.browser_download_url);
  globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
  try {
    assert.equal(urlFor(uhd, fullHd), fullHd.browser_download_url);
    assert.equal(urlFor(uhd), undefined);
  } finally {
    delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
  }
});

test("webOS announces a release only once the package for this TV is uploaded", async () => {
  const asset = (name) => ({
    name,
    browser_download_url: `https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.9.0/${name}`,
    digest: `sha256:${HASH}`
  });
  const uhd = asset("NuvioTV-webOS-1.9.0.ipk");
  const fullHd = asset("NuvioTV-webOS-FullHD-1.9.0.ipk");
  const check = (...assets) =>
    getLatestAppUpdate({
      currentVersion: "1.8.2",
      platform: "webos",
      fetchImpl: async () => ({ ok: true, json: async () => ({ tag_name: "1.9.0", assets }) })
    });
  assert.equal(await check(), null);
  assert.equal(await check({ ...uhd, digest: null }), null);
  assert.equal((await check(uhd)).webosPackage.url, uhd.browser_download_url);
  globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720, scale: 2 / 3 };
  try {
    assert.equal(await check(uhd), null);
    assert.equal((await check(uhd, fullHd)).webosPackage.url, fullHd.browser_download_url);
  } finally {
    delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
  }
});

test("every other setup keeps the installer prompt", async () => {
  const never = lunaWith(() => assert.fail("must not call Luna"));
  const resolve = (value, options) =>
    resolveHomebrewInstaller(value, { platform: webos, luna: never, appId, ...options });
  assert.equal(await resolve(update, { platform: { isWebOS: () => false } }), null);
  assert.equal(await resolve(update, { appId: "some.wrapper" }), null);
  assert.equal(await resolve({ webosPackage: null }), null);
  assert.equal(await resolve(update, { luna: { isAvailable: () => false } }), null);
  const missing = lunaWith(async () => {
    throw { returnValue: false, errorText: "Service does not exist" };
  });
  assert.equal(await resolve(update, { luna: missing }), null);
});

test("Homebrew Channel installs with checksum and reports progress", async () => {
  let call;
  let cancelled = false;
  const luna = lunaWith(rooted, (service, options) => {
    call = { service, ...options };
    options.onSuccess({ statusText: "Downloading…", progress: 41.6 });
    options.onSuccess({ statusText: "Installing…" });
    options.onSuccess({ finished: true });
    return { cancel: () => (cancelled = true) };
  });
  const installer = await resolveHomebrewInstaller(update, { platform: webos, luna, appId });
  const seen = [];
  await installer.install((progress) => seen.push(progress));
  assert.equal(call.service, "luna://org.webosbrew.hbchannel.service");
  assert.equal(call.resubscribe, false);
  assert.equal(cancelled, true);
  assert.deepEqual(call.parameters, {
    id: appId,
    ipkUrl: update.webosPackage.url,
    ipkHash: HASH
  });
  assert.deepEqual(seen, [
    { installing: false, percent: 42 },
    { installing: true, percent: null }
  ]);
});

test("root is not required", async () => {
  const luna = lunaWith(async () => ({ root: false }));
  assert.ok(await resolveHomebrewInstaller(update, { platform: webos, luna, appId }));
});

test("a Homebrew service that answers false is not treated as available", async () => {
  const luna = lunaWith(async () => ({ returnValue: false, errorText: "unavailable" }));
  assert.equal(await hasHomebrewChannel({ platform: webos, luna }), false);
  assert.equal(await resolveHomebrewInstaller(update, { platform: webos, luna, appId }), null);
});

test("a failed install rejects and cancels the subscription", async () => {
  let cancelled = false;
  const luna = lunaWith(rooted, (_, options) => {
    options.onFailure({ errorText: "Invalid file checksum" });
    return { cancel: () => (cancelled = true) };
  });
  const installer = await resolveHomebrewInstaller(update, { platform: webos, luna, appId });
  await assert.rejects(installer.install(), /checksum/);
  assert.equal(cancelled, true);
});

test("the packaged resolution wins over viewport measurements during updates", () => {
  const assets = ["", "FullHD-"].map((suffix) => {
    const name = `NuvioTV-webOS-${suffix}1.9.0.ipk`;
    return {
      name,
      browser_download_url: `https://github.com/NuvioMedia/NuvioTVSmart/releases/download/1.9.0/${name}`,
      digest: `sha256:${HASH}`
    };
  });
  try {
    globalThis.__NUVIO_WEBOS_RESOLUTION__ = "1280x720";
    assert.equal(parseWebosPackage({ assets }, "1.9.0").url, assets[1].browser_download_url);
    assert.equal(parseWebosPackage({ assets: [assets[0]] }, "1.9.0"), null);
    globalThis.__NUVIO_WEBOS_RESOLUTION__ = "1920x1080";
    globalThis.__NUVIO_WEBOS_UI_PLANE__ = { width: 1280, height: 720 };
    assert.equal(parseWebosPackage({ assets }, "1.9.0").url, assets[0].browser_download_url);
    assert.equal(parseWebosPackage({ assets: [assets[1]] }, "1.9.0"), null);
  } finally {
    delete globalThis.__NUVIO_WEBOS_RESOLUTION__;
    delete globalThis.__NUVIO_WEBOS_UI_PLANE__;
  }
});
