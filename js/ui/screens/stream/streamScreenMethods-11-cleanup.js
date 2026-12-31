import { PlayerController } from "../../../core/player/playerController.js";
import * as internals from "./streamScreen.js";

export function createStreamScreenMethods11() {
  const { ScreenUtils, streamRepository } = internals;

  return {
    cleanup() {
      this.unbindStreamParty();
      this.streamLoadAbortController?.abort?.();
      this.streamLoadAbortController = null;
      streamRepository.setLocalPluginSearchPaused(true);
      this.cancelAutoPlaySelectionWait();
      this.cancelAutoPlayHardTimeout();
      this.p2pConsentDialog?.destroy?.();
      this.p2pConsentDialog = null;
      this.pendingP2pPlay = null;
      this.cancelSimklRewatchPrompt?.();
      this.simklRewatchPromptDialog = null;
      this.loadToken = (this.loadToken || 0) + 1;
      this.playResolveToken = Number(this.playResolveToken || 0) + 1;
      this.nativePlayerRequestToken = Number(this.nativePlayerRequestToken || 0) + 1;
      this.cancelScheduledRender();
      this.stopStreamVirtualization();
      if (this.errorChipTimer) {
        clearTimeout(this.errorChipTimer);
        this.errorChipTimer = null;
      }
      if (this.streamToastTimer) {
        clearTimeout(this.streamToastTimer);
        this.streamToastTimer = null;
      }
      if (this.releaseImageProxyReadyListener) {
        this.releaseImageProxyReadyListener();
        this.releaseImageProxyReadyListener = null;
      }
      // The player screen takes over the keep-alive as soon as it opens.
      PlayerController.stopWebOsServiceKeepAlive();
      this.renderedMarkup = null;
      this.renderedStreamListStable = false;
      this.renderedStableList = null;
      this.renderedStreamListStreams = null;
      this.renderedStreamFocusStreams = null;
      this.renderedStreamListSourceChips = null;
      this.boundStreamListNode = null;
      this.streamFocusDomCache = null;
      this.focusedElement = null;
      this.streamLastNavigationRepeatAt = 0;
      ScreenUtils.hide(this.container);
    }
  };
}
