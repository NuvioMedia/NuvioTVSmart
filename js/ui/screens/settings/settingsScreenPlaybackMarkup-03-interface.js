/* eslint-disable no-unused-vars */
import * as internals from "./settingsScreenContext.js";

export function renderPlaybackInterfaceBody(model) {
  const { t } = internals;
  return `
          <div class="settings-stack">
            ${this.renderToggleRow({ focusKey: "playback:loadingOverlay", title: t("playback_loading_overlay"), subtitle: t("playback_loading_overlay_sub"), checked: model.player.loadingOverlayEnabled !== false })}
            ${this.renderToggleRow({ focusKey: "playback:loadingStatus", title: t("playback_show_loading_status", {}, "Detailed loading status"), subtitle: t("playback_show_loading_status_sub", {}, "Show detailed player loading progress"), checked: model.player.showPlayerLoadingStatus !== false })}
            ${this.renderToggleRow({ focusKey: "playback:pauseOverlay", title: t("playback_pause_overlay"), subtitle: t("playback_pause_overlay_sub"), checked: model.player.pauseOverlayEnabled !== false })}
            ${this.renderToggleRow({
              focusKey: "playback:osdClock",
              title: t("playback_osd_clock", {}, "OSD Clock"),
              subtitle: t("playback_show_clock_sub", {}, "Show current time and end time while controls are visible."),
              checked: Boolean(model.player.osdClockEnabled)
            })}
            ${this.renderToggleRow({ focusKey: "playback:parentalGuide", title: t("playback_parental_guide"), subtitle: t("playback_parental_guide_sub"), checked: model.player.parentalGuideEnabled !== false })}
            ${this.renderToggleRow({
              focusKey: "playback:chapters",
              title: t("playback_exo_chapters_title", {}, "Show Chapters"),
              subtitle: t(
                "playback_exo_chapters_sub",
                {},
                "Read the chapters of MKV files to mark them on the progress bar and skip between them."
              ),
              checked: model.player.chaptersEnabled === true
            })}
            ${this.renderToggleRow({
              focusKey: "playback:chapterTitle",
              title: t("playback_chapter_title_title", {}, "Show Chapter Title"),
              subtitle: t("playback_chapter_title_sub", {}, "Show the name of the current chapter above the progress bar."),
              checked: model.player.chapterTitleEnabled !== false,
              disabled: model.player.chaptersEnabled !== true
            })}
          </div>
        `;
}
