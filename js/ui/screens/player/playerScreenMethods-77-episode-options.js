import { NuvioDialog } from "../../components/nuvioDialog.js";
import { episodeOptionsOverlay } from "../../components/episodeOptionsOverlay.js";
import * as internals from "./playerScreenContext.js";

// Matches Compose's default long-click timeout used by the Android episode rows.
const EPISODE_LONG_PRESS_DELAY_MS = 500;

export function createPlayerScreenMethods77() {
  const { t } = internals;

  return {
    scheduleEpisodePanelLongPress() {
      this.clearEpisodePanelLongPressTimer();
      this.episodePanelLongPressTriggered = false;
      this.episodePanelLongPressTimer = setTimeout(() => {
        this.episodePanelLongPressTimer = null;
        this.triggerEpisodePanelLongPress();
      }, EPISODE_LONG_PRESS_DELAY_MS);
    },

    clearEpisodePanelLongPressTimer() {
      if (this.episodePanelLongPressTimer) {
        clearTimeout(this.episodePanelLongPressTimer);
        this.episodePanelLongPressTimer = null;
      }
    },

    triggerEpisodePanelLongPress() {
      if (this.episodePanelLongPressTriggered) {
        return;
      }
      this.episodePanelLongPressTriggered = true;
      this.episodePanelPendingSelect = false;
      this.clearEpisodePanelLongPressTimer();
      this.openEpisodeOptionsDialog();
    },

    // Android EpisodeOptionsOverlay without the watched actions. Left/Right browse the
    // season; the panel keeps its focused episode until one is played.
    openEpisodeOptionsDialog(index = this.episodePanelIndex, { reopened = false } = {}) {
      const episode = this.episodes?.[index];
      if (!episode?.id || (this.episodeOptionsDialogVisible && !reopened)) {
        return false;
      }
      this.closeEpisodeOptionsDialog();
      this.stopEpisodeDescriptionScroll?.();
      const play = (options) => {
        this.closeEpisodeOptionsDialog();
        this.episodePanelIndex = index;
        void this.playEpisodeFromPanel(null, options);
      };
      this.episodeOptionsDialogVisible = true;
      this.episodeOptionsDialog = new NuvioDialog({
        ...episodeOptionsOverlay(episode, {
          title: String(episode.title || "").trim() || t("episodes_episode", {}, "Episode"),
          watched: this.isEpisodePanelWatched(episode)
        }),
        suppressEnterUntilKeyUp: !reopened,
        onOverlayHorizontal: (step) => {
          const entries = this.getEpisodePanelEntries();
          const next = entries[entries.findIndex((entry) => entry.index === index) + step];
          if (next) this.openEpisodeOptionsDialog(next.index, { reopened: true });
        },
        buttons: this.isEpisodePanelCurrentEpisode(episode)
          ? [{ label: t("sources_playing", {}, "Playing"), key: "playing", disabled: true }]
          : [
              { label: t("episodes_play", {}, "Play"), key: "play", onAction: () => play() },
              {
                label: t("play_manually", {}, "Play manually"),
                key: "playManually",
                onAction: () => play({ manualSelection: true })
              }
            ],
        onDismiss: () => {
          this.closeEpisodeOptionsDialog();
          this.renderEpisodePanel();
        }
      }).mount(document.body);
      return true;
    },

    closeEpisodeOptionsDialog() {
      const dialog = this.episodeOptionsDialog;
      this.episodeOptionsDialog = null;
      this.episodeOptionsDialogVisible = false;
      dialog?.destroy?.();
    }
  };
}
