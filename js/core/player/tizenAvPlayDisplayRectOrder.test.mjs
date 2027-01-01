import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const avPlayerObject = {
  style: {}
};

globalThis.window = {
  innerWidth: 1920,
  innerHeight: 1080,
  webapis: {}
};

globalThis.document = {
  documentElement: {
    clientWidth: 1920,
    clientHeight: 1080
  },
  getElementById: (id) => (id === "avPlayerObject" ? avPlayerObject : null)
};

const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");

function createFakeAvPlay({ state = "PLAYING", throwOnDisplayMethodOnce = false } = {}) {
  const calls = [];
  let remainingDisplayMethodThrows = throwOnDisplayMethodOnce ? 1 : 0;
  return {
    calls,
    state,
    getState() {
      return this.state;
    },
    setDisplayMethod(method) {
      calls.push(["setDisplayMethod", method]);
      if (remainingDisplayMethodThrows > 0) {
        remainingDisplayMethodThrows -= 1;
        throw new Error("TRANSIENT_METHOD_ERROR");
      }
    },
    setDisplayRect(x, y, width, height) {
      calls.push(["setDisplayRect", x, y, width, height]);
    },
    setSilentSubtitle() {},
    setListener() {},
    stop() {},
    close() {}
  };
}

function withTizenController(avplay, run) {
  const origIsTizen = Platform.isTizen;
  const origIsUsingAvPlay = PlayerController.isUsingAvPlay;
  const origGetAvPlay = PlayerController.getAvPlay;
  const origStopTick = PlayerController.stopAvPlayTickTimer;

  Platform.isTizen = () => true;
  PlayerController.isUsingAvPlay = () => true;
  PlayerController.getAvPlay = () => avplay;
  PlayerController.stopAvPlayTickTimer = () => {};
  PlayerController.playRequestToken = 42;
  PlayerController.avplaySeekInFlight = false;
  PlayerController.avplayDisplayRectDeferred = false;
  PlayerController.avplayDisplayRect = null;
  PlayerController.avplayDisplayMethod = "PLAYER_DISPLAY_MODE_FULL_SCREEN";
  PlayerController.appliedAvPlayDisplayMethod = "";
  avPlayerObject.style = {};

  try {
    return run();
  } finally {
    Platform.isTizen = origIsTizen;
    PlayerController.isUsingAvPlay = origIsUsingAvPlay;
    PlayerController.getAvPlay = origGetAvPlay;
    PlayerController.stopAvPlayTickTimer = origStopTick;
  }
}

test("setAvPlayDisplayRect applies setDisplayMethod before setDisplayRect and skips redundant display-method calls across animation frames", () => {
  const avplay = createFakeAvPlay({ state: "PLAYING" });

  withTizenController(avplay, () => {
    // Initial full-screen setup establishes PLAYER_DISPLAY_MODE_LETTER_BOX.
    PlayerController.setAvPlayDisplayRect(
      { x: 0, y: 0, width: 1920, height: 1080 },
      "PLAYER_DISPLAY_MODE_LETTER_BOX"
    );

    assert.deepEqual(avplay.calls, [
      ["setDisplayMethod", "PLAYER_DISPLAY_MODE_LETTER_BOX"],
      ["setDisplayRect", 0, 0, 1920, 1080]
    ]);

    avplay.calls.length = 0;

    // Post-play 420ms shrink animation updates rect across frames with the same display method.
    const frames = [
      { x: 320, y: 8, width: 1590, height: 894 },
      { x: 840, y: 21, width: 1060, height: 596 },
      { x: 1274, y: 32, width: 614, height: 345 }
    ];
    for (const rect of frames) {
      PlayerController.setAvPlayDisplayRect(rect, "PLAYER_DISPLAY_MODE_LETTER_BOX", {
        honorRect: true
      });
    }

    assert.deepEqual(avplay.calls, [
      ["setDisplayRect", 320, 8, 1590, 894],
      ["setDisplayRect", 840, 21, 1060, 596],
      ["setDisplayRect", 1274, 32, 614, 345]
    ]);
    assert.equal(avPlayerObject.style.left, "1274px");
    assert.equal(avPlayerObject.style.top, "32px");
    assert.equal(avPlayerObject.style.width, "614px");
    assert.equal(avPlayerObject.style.height, "345px");
  });
});

test("ultrawide Tizen keeps native 1920x1080 coordinates and maps the AVPlay object across the full CSS viewport", () => {
  const saved = {
    windowWidth: globalThis.window.innerWidth,
    windowHeight: globalThis.window.innerHeight,
    clientWidth: globalThis.document.documentElement.clientWidth,
    clientHeight: globalThis.document.documentElement.clientHeight
  };
  globalThis.window.innerWidth = 2560;
  globalThis.window.innerHeight = 1080;
  globalThis.document.documentElement.clientWidth = 2560;
  globalThis.document.documentElement.clientHeight = 1080;
  try {
    const avplay = createFakeAvPlay({ state: "PLAYING" });
    withTizenController(avplay, () => {
      PlayerController.setAvPlayDisplayRect(
        { x: 0, y: 0, width: 2560, height: 1080 },
        "PLAYER_DISPLAY_MODE_LETTER_BOX"
      );
      assert.deepEqual(avplay.calls, [
        ["setDisplayMethod", "PLAYER_DISPLAY_MODE_LETTER_BOX"],
        ["setDisplayRect", 0, 0, 1920, 1080]
      ]);
      assert.equal(avPlayerObject.style.width, "2560px");
      assert.equal(avPlayerObject.style.height, "1080px");

      avplay.calls.length = 0;
      PlayerController.setAvPlayDisplayRect(
        { x: 1280, y: 32, width: 614, height: 345 },
        "PLAYER_DISPLAY_MODE_FULL_SCREEN",
        { honorRect: true }
      );
      assert.deepEqual(avplay.calls, [
        ["setDisplayMethod", "PLAYER_DISPLAY_MODE_FULL_SCREEN"],
        ["setDisplayRect", 1280, 32, 614, 345]
      ]);
      assert.ok(
        Math.abs(Number.parseFloat(avPlayerObject.style.left) - (1280 * 2560) / 1920) < 0.01
      );
      assert.ok(
        Math.abs(Number.parseFloat(avPlayerObject.style.width) - (614 * 2560) / 1920) < 0.01
      );
      assert.equal(avPlayerObject.style.top, "32px");
      assert.equal(avPlayerObject.style.height, "345px");
    });
  } finally {
    globalThis.window.innerWidth = saved.windowWidth;
    globalThis.window.innerHeight = saved.windowHeight;
    globalThis.document.documentElement.clientWidth = saved.clientWidth;
    globalThis.document.documentElement.clientHeight = saved.clientHeight;
  }
});

test("setAvPlayDisplayRect re-applies setDisplayMethod before setDisplayRect on method change, reapplyTizenAvPlayDisplayRect, teardown, and error retry", () => {
  const avplay = createFakeAvPlay({ state: "PLAYING", throwOnDisplayMethodOnce: true });

  withTizenController(avplay, () => {
    // First call throws inside setDisplayMethod -> must not memoize, must still apply setDisplayRect.
    PlayerController.setAvPlayDisplayRect(
      { x: 1274, y: 32, width: 614, height: 345 },
      "PLAYER_DISPLAY_MODE_LETTER_BOX",
      {
        honorRect: true
      }
    );
    assert.deepEqual(avplay.calls, [
      ["setDisplayMethod", "PLAYER_DISPLAY_MODE_LETTER_BOX"],
      ["setDisplayRect", 1274, 32, 614, 345]
    ]);

    // Second call retries setDisplayMethod BEFORE setDisplayRect because the first call failed.
    avplay.calls.length = 0;
    PlayerController.setAvPlayDisplayRect(
      { x: 1274, y: 32, width: 614, height: 345 },
      "PLAYER_DISPLAY_MODE_LETTER_BOX",
      {
        honorRect: true
      }
    );
    assert.deepEqual(avplay.calls, [
      ["setDisplayMethod", "PLAYER_DISPLAY_MODE_LETTER_BOX"],
      ["setDisplayRect", 1274, 32, 614, 345]
    ]);

    // Switching display method issues setDisplayMethod strictly BEFORE setDisplayRect.
    avplay.calls.length = 0;
    PlayerController.setAvPlayDisplayRect(
      { x: 1274, y: 32, width: 614, height: 345 },
      "PLAYER_DISPLAY_MODE_FULL_SCREEN",
      {
        honorRect: true
      }
    );
    assert.deepEqual(avplay.calls, [
      ["setDisplayMethod", "PLAYER_DISPLAY_MODE_FULL_SCREEN"],
      ["setDisplayRect", 1274, 32, 614, 345]
    ]);

    // reapplyTizenAvPlayDisplayRect forces setDisplayMethod BEFORE setDisplayRect and preserves the mini rect.
    avplay.calls.length = 0;
    PlayerController.reapplyTizenAvPlayDisplayRect();
    assert.deepEqual(avplay.calls, [
      ["setDisplayMethod", "PLAYER_DISPLAY_MODE_FULL_SCREEN"],
      ["setDisplayRect", 1274, 32, 614, 345]
    ]);

    // teardownAvPlay clears the memoized display method for the next native session.
    PlayerController.teardownAvPlay();
    avplay.calls.length = 0;
    PlayerController.setAvPlayDisplayRect(
      { x: 0, y: 0, width: 1920, height: 1080 },
      "PLAYER_DISPLAY_MODE_FULL_SCREEN"
    );
    assert.deepEqual(avplay.calls, [
      ["setDisplayMethod", "PLAYER_DISPLAY_MODE_FULL_SCREEN"],
      ["setDisplayRect", 0, 0, 1920, 1080]
    ]);
  });
});
