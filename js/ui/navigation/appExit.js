import { Platform } from "../../platform/index.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { I18n } from "../../i18n/index.js";

const CONFIRM_WINDOW_MS = 2000;
let confirmUntil = 0;
let toastTimer = null;

// The app-wide toast style the watch party toasts use (Android Toast).
function showExitHint() {
  if (typeof document === "undefined") return;
  let toast = document.getElementById("appExitToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "appExitToast";
    toast.className = "party-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }
  toast.textContent = I18n.t("confirm_exit_toast");
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), CONFIRM_WINDOW_MS);
}

/** Android MainActivity.handleExitApp: with "Confirm Exit" on, Back must be pressed twice within 2 s. */
export function requestAppExit() {
  if (!ProfileManager.isConfirmExitEnabled() || Date.now() < confirmUntil) {
    confirmUntil = 0;
    Platform.exitApp();
    return true;
  }
  confirmUntil = Date.now() + CONFIRM_WINDOW_MS;
  showExitHint();
  return false;
}
