import assert from "node:assert/strict";
import test from "node:test";
import {
  batchTrackDialogRefresh,
  deferTrackDialogRefresh,
  scheduleTrackListRefresh
} from "./trackDialogRefresh.js";

function createScreen() {
  return {
    refreshes: 0,
    playerMountToken: 1,
    isActiveMountToken(token) {
      return token === this.playerMountToken;
    },
    refreshTrackDialogs() {
      if (!deferTrackDialogRefresh(this)) this.refreshes += 1;
    }
  };
}

test("refreshes asked for in a batch run once, after the outermost one", () => {
  const screen = createScreen();
  batchTrackDialogRefresh(screen, () => {
    screen.refreshTrackDialogs();
    batchTrackDialogRefresh(screen, () => screen.refreshTrackDialogs());
    assert.equal(screen.refreshes, 0);
  });
  assert.equal(screen.refreshes, 1);
  batchTrackDialogRefresh(screen, () => {});
  assert.equal(screen.refreshes, 1, "a batch that asked for none does not refresh");
  screen.refreshTrackDialogs();
  assert.equal(screen.refreshes, 2);
});

test("a failed batch still leaves the tracks refreshed", () => {
  const screen = createScreen();
  assert.throws(() =>
    batchTrackDialogRefresh(screen, () => {
      screen.refreshTrackDialogs();
      throw new Error("failed");
    })
  );
  assert.equal(screen.refreshes, 1);
  screen.refreshTrackDialogs();
  assert.equal(screen.refreshes, 2);
});

test("the events of a new track list refresh it once, unless the player was left", async () => {
  const screen = createScreen();
  let refreshes = 0;
  const refresh = () => {
    refreshes += 1;
  };
  for (let i = 0; i < 6; i += 1) scheduleTrackListRefresh(screen, refresh);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(refreshes, 1);
  scheduleTrackListRefresh(screen, refresh);
  screen.playerMountToken = 2;
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(refreshes, 1);
  scheduleTrackListRefresh(screen, refresh);
  screen.activePlaybackUrl = "http://example.test/next.mkv";
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(refreshes, 1, "the tracks of the previous source are not listed for the next");
  screen.activePlaybackUrl = "http://example.test/previous.mkv";
  scheduleTrackListRefresh(screen, refresh);
  screen.activePlaybackUrl = "http://example.test/next.mkv";
  scheduleTrackListRefresh(screen, refresh);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(refreshes, 2, "a pending refresh of the previous source does not swallow the next");
});
