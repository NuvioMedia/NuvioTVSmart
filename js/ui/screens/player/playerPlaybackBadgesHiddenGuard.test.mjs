import assert from "node:assert/strict";
import test from "node:test";

test("syncPlayerPlaybackBadges skips redundant node.hidden writes across steady-state ticks", async () => {
  const storage = new Map();
  globalThis.localStorage ??= {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };
  const { StreamBadgeSettingsStore } =
    await import("../../../data/local/streamBadgeSettingsStore.js");
  const { syncPlayerPlaybackBadges } = await import("./playerPlaybackBadges.js");

  let hiddenValue = false;
  let hiddenWrites = 0;
  const node = {
    innerHTML: "",
    get hidden() {
      return hiddenValue;
    },
    set hidden(v) {
      hiddenWrites += 1;
      hiddenValue = Boolean(v);
    }
  };
  const screen = {
    uiRefs: { playbackBadges: node },
    controlsVisible: false,
    loadingVisible: false,
    bufferingActive: false
  };
  const controller = { playbackEngine: "avplay" };

  // 1. Controls hidden: writes node.hidden once, then skips subsequent hidden ticks.
  StreamBadgeSettingsStore.set({ showInPlayer: true }, { silentSync: true });
  syncPlayerPlaybackBadges(
    screen,
    controller,
    () => "",
    () => ""
  );
  assert.equal(hiddenValue, true);
  assert.equal(hiddenWrites, 1);

  syncPlayerPlaybackBadges(
    screen,
    controller,
    () => "",
    () => ""
  );
  syncPlayerPlaybackBadges(
    screen,
    controller,
    () => "",
    () => ""
  );
  assert.equal(hiddenWrites, 1);

  // 2. Controls visible, showInPlayer disabled: node.hidden stays true with 0 extra writes.
  StreamBadgeSettingsStore.set({ showInPlayer: false }, { silentSync: true });
  screen.controlsVisible = true;
  syncPlayerPlaybackBadges(
    screen,
    controller,
    () => "",
    () => ""
  );
  assert.equal(hiddenValue, true);
  assert.equal(hiddenWrites, 1);

  // 3. Controls visible, showInPlayer enabled, empty badges HTML: still 0 extra writes.
  StreamBadgeSettingsStore.set({ showInPlayer: true }, { silentSync: true });
  screen.controlsVisible = false;
  syncPlayerPlaybackBadges(
    screen,
    controller,
    () => "",
    () => ""
  );
  screen.controlsVisible = true;
  syncPlayerPlaybackBadges(
    screen,
    controller,
    () => "",
    () => ""
  );
  assert.equal(hiddenValue, true);
  assert.equal(hiddenWrites, 1);

  // 4. Error catch path while already hidden: still 0 extra writes.
  const throwingController = {
    playbackEngine: "html5",
    get video() {
      throw new Error("detached");
    }
  };
  screen.controlsVisible = false;
  syncPlayerPlaybackBadges(
    screen,
    throwingController,
    () => "",
    () => ""
  );
  screen.controlsVisible = true;
  syncPlayerPlaybackBadges(
    screen,
    throwingController,
    () => "",
    () => ""
  );
  assert.equal(hiddenValue, true);
  assert.equal(hiddenWrites, 1);
});
