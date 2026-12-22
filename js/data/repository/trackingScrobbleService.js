import { MediaServerScrobbleService } from "../mediaserver/mediaServerScrobbleService.js";
import { TraktScrobbleService } from "./traktScrobbleService.js";
import { SimklScrobbleService } from "./simklScrobbleService.js";

import { MdbListScrobbleService } from "./mdbListScrobbleService.js";
import { AddonPlayerScrobbleService } from "./addonEventDispatcher.js";

const COMPLETION_BAR_PERCENT = 80;
const trackers = [TraktScrobbleService, SimklScrobbleService, MdbListScrobbleService];
const providers = [
  MediaServerScrobbleService,
  ...trackers,
  // Stremio add-ons that declare the "player" resource (Android AddonEventDispatcher).
  AddonPlayerScrobbleService
];

let stopped = false;
// The trackers already heard the completed stop, until playback starts again.
let completedInBackground = false;

function enabledProviders() {
  return providers.filter(
    (provider) => provider.isEnabled() && !(completedInBackground && trackers.includes(provider))
  );
}

export const TrackingScrobbleService = {
  isEnabled() {
    return providers.some((provider) => provider.isEnabled());
  },

  start(context) {
    stopped = false;
    completedInBackground = false;
    enabledProviders().forEach((provider) => provider.start(context));
  },

  pause(context) {
    enabledProviders().forEach((provider) => provider.pause(context));
  },

  stop(context) {
    if (stopped) return;
    stopped = true;
    enabledProviders().forEach((provider) => provider.stop(context));
  },

  /**
   * Android emitBackgroundStopScrobble: the app left the foreground at or past the completion bar.
   * A title paused in its credits would otherwise stay a pause and never count as watched.
   */
  stopInBackground(context) {
    if (stopped || completedInBackground) return;
    if (!(Number(context?.progressPercent) >= COMPLETION_BAR_PERCENT)) return;
    trackers.forEach((provider) => {
      if (provider.isEnabled()) provider.stop(context);
    });
    completedInBackground = true;
  },

  seeked(getContext) {
    if (AddonPlayerScrobbleService.isEnabled()) AddonPlayerScrobbleService.seeked(getContext);
  },

  cancel() {
    stopped = true;
    completedInBackground = false;
    providers.forEach((provider) => provider.cancel());
  }
};
