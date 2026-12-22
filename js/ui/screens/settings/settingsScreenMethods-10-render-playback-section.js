import { registerPlaybackActionsPart01 } from "./settingsScreenPlaybackActions-01.js";
import { registerPlaybackActionsPart02 } from "./settingsScreenPlaybackActions-02.js";
import { renderPlaybackSectionMarkup } from "./settingsScreenPlaybackMarkup-06-section.js";

export function createSettingsScreenMethods10() {
  return {
    renderPlaybackSection(model) {
      this.ensureExpandedState("playback");
      registerPlaybackActionsPart01.call(this, model);
      // Essential mode returns its own, shorter page.
      const essentialMarkup = registerPlaybackActionsPart02.call(this, model);
      if (essentialMarkup) {
        return essentialMarkup;
      }
      return renderPlaybackSectionMarkup.call(this, model);
    }
  };
}
