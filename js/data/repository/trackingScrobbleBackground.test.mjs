import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

const { TrackingScrobbleService } = await import("./trackingScrobbleService.js");
const { MediaServerScrobbleService } = await import("../mediaserver/mediaServerScrobbleService.js");
const { TraktScrobbleService } = await import("./traktScrobbleService.js");
const { SimklScrobbleService } = await import("./simklScrobbleService.js");
const { MdbListScrobbleService } = await import("./mdbListScrobbleService.js");
const { AddonPlayerScrobbleService } = await import("./addonEventDispatcher.js");

test("leaving the app paused in the credits stops the trackers once", (t) => {
  const calls = [];
  const services = {
    server: MediaServerScrobbleService,
    trakt: TraktScrobbleService,
    simkl: SimklScrobbleService,
    mdblist: MdbListScrobbleService,
    addon: AddonPlayerScrobbleService
  };
  Object.entries(services).forEach(([name, service]) => {
    t.mock.method(service, "isEnabled", () => name !== "simkl");
    ["start", "pause", "stop", "cancel"].forEach((action) =>
      t.mock.method(service, action, () => calls.push(`${name} ${action}`))
    );
  });
  const taken = () => calls.splice(0);
  const at = (progressPercent) => ({ contentId: "tt1", contentType: "movie", progressPercent });

  TrackingScrobbleService.start(at(10));
  taken();
  TrackingScrobbleService.stopInBackground(at(79.9));
  assert.deepEqual(taken(), [], "below the completion bar it stays a pause");

  TrackingScrobbleService.stopInBackground(at(92));
  assert.deepEqual(taken(), ["trakt stop", "mdblist stop"]);
  // The video element may report its pause only after the app was hidden.
  TrackingScrobbleService.pause(at(92));
  assert.deepEqual(taken(), ["server pause", "addon pause"]);
  TrackingScrobbleService.stopInBackground(at(92));
  assert.deepEqual(taken(), []);
  assert.equal(TrackingScrobbleService.isEnabled(), true);
  TrackingScrobbleService.stop(at(92));
  assert.deepEqual(taken(), ["server stop", "addon stop"], "the exit does not repeat it");

  TrackingScrobbleService.start(at(5));
  taken();
  TrackingScrobbleService.stopInBackground(at(95));
  taken();
  TrackingScrobbleService.start(at(95));
  taken();
  TrackingScrobbleService.stop(at(99));
  assert.deepEqual(taken(), ["server stop", "trakt stop", "mdblist stop", "addon stop"]);
  TrackingScrobbleService.stopInBackground(at(99));
  assert.deepEqual(taken(), [], "nothing after the final stop");
});
