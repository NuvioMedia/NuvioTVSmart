const SCREEN_SAVER_OFF = 0;
const SCREEN_SAVER_ON = 1;
const DEFAULT_REASON = "ambient-mode";

const activeReasons = new Set();
let blocked = false;
let exiting = false;

// On Tizen the app can be closed while Ambient Mode or playback still holds
// the screensaver off. Re-enabling it during teardown covers the exit and the
// launcher with the native black screen (#1375), so an exit drops every reason
// and every later unblock is ignored.
function releaseForExit() {
  exiting = true;
  activeReasons.clear();
  blocked = false;
}

if (typeof globalThis.document?.addEventListener === "function") {
  globalThis.document.addEventListener("nuvio:beforeExitApp", releaseForExit);
}

function applyScreenSaver(state) {
  try {
    const appcommon = globalThis.webapis?.appcommon;
    if (typeof appcommon?.setScreenSaver !== "function") return;
    const states = appcommon.AppCommonScreenSaverState;
    const value =
      state === SCREEN_SAVER_OFF
        ? (states?.SCREEN_SAVER_OFF ?? SCREEN_SAVER_OFF)
        : (states?.SCREEN_SAVER_ON ?? SCREEN_SAVER_ON);
    appcommon.setScreenSaver(value);
  } catch (_) {
    // The Samsung screensaver API is optional and can reject on older runtimes.
  }
}

// Samsung's screensaver covers app content with a black screen. Ambient Mode
// and active playback hold independent reasons so neither can re-enable it
// while the other still needs the display awake.
export const TizenScreenSaver = {
  block(reason = DEFAULT_REASON) {
    if (exiting) return;
    activeReasons.add(String(reason || DEFAULT_REASON));
    if (blocked) return;
    blocked = true;
    applyScreenSaver(SCREEN_SAVER_OFF);
  },

  unblock(reason = DEFAULT_REASON) {
    if (exiting) return;
    activeReasons.delete(String(reason || DEFAULT_REASON));
    if (!blocked || activeReasons.size > 0) return;
    blocked = false;
    applyScreenSaver(SCREEN_SAVER_ON);
  }
};
