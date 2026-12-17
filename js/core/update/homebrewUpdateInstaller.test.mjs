import test from "node:test";
import assert from "node:assert/strict";
import { parseWebosPackage } from "./appUpdateService.js";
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
