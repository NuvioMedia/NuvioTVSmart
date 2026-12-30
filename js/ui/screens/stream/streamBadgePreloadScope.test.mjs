import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relative) => readFile(new URL(relative, import.meta.url), "utf8");
const badgePreloadCall = /preload(?:Stream|MatchedStream)BadgeImages|preloadAddonLogoUrls/;

// Stream badge images only render in the Streams flow. Android TV loads them
// there on demand, so Home startup must not fetch or decode them.
test("Home startup does not preload stream badge images", async () => {
  const appSource = await read("../../../app.js");
  assert.equal(badgePreloadCall.test(appSource), false);
  assert.equal(appSource.includes('from "./ui/screens/stream/streamScreen.js"'), false);
});

test("Detail mount does not preload stream badge images", async () => {
  const mountSource = await read("../detail/metaDetailsScreenMethods-02-mount.js");
  assert.equal(badgePreloadCall.test(mountSource), false);
});

test("the picker's images load with the picker, not behind the loading overlay", async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  const requested = [];
  globalThis.Image = class {
    set src(url) {
      requested.push(url);
    }
  };
  const { createStreamScreenMethods04 } = await import("./streamScreenMethods-04-load-streams.js");
  const { createStreamScreenMethods09 } = await import("./streamScreenMethods-09-render.js");
  const picker = new Error("picker rendered");
  const stream = {
    id: "1",
    addonName: "Addon",
    addonLogo: "/logo.png",
    url: "https://media.test/1.mkv"
  };
  const screen = {
    ...createStreamScreenMethods09(),
    ...createStreamScreenMethods04(),
    streams: [stream],
    addonLogoLookup: {},
    overlay: true,
    container: { innerHTML: "", querySelector: () => null },
    cancelScheduledRender() {},
    shouldRenderStreamLoadingOverlay() {
      return this.overlay;
    },
    renderStreamLoadingOverlay: () => "",
    // First thing the picker reads: the rest of the render is not under test.
    get streamVirtualized() {
      throw picker;
    }
  };
  const { StreamBadgeSettingsStore } =
    await import("../../../data/local/streamBadgeSettingsStore.js");
  StreamBadgeSettingsStore.snapshot = () => ({ showAddonLogo: true, rules: {} });

  screen.warmPickerImages([stream]);
  screen.render();
  assert.deepEqual(requested, [], "a source that plays by itself loads none");

  screen.overlay = false;
  assert.throws(() => screen.render(), picker);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requested.length, 1, "the picker loads what was held back");
  assert.equal(screen.pickerImagesDeferred, false);
});
