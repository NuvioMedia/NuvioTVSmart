/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";

export function renderPlaybackAudioBody(model) {
  const { t, labelForPlaybackLanguage } = internals;
  return `
          <div class="settings-stack">
            ${this.renderActionRow({
              focusKey: "playback:audioLanguage",
              title: t("audio_preferred_lang"),
              value: labelForPlaybackLanguage(model.player.preferredAudioLanguage)
            })}
            ${this.renderActionRow({
              focusKey: "playback:secondaryAudioLanguage",
              title: t("sub_secondary_lang"),
              value: labelForPlaybackLanguage(model.player.secondaryPreferredAudioLanguage)
            })}
          </div>
        `;
}
