import { I18n } from "../../i18n/index.js";
import { FocusEngine } from "../navigation/focusEngine.js";
import { focusWithoutScroll } from "../navigation/focusWithoutScroll.js";
import { NuvioDialog } from "./nuvioDialog.js";

const AUTO_DISMISS_MS = 20000;
const AUTO_DISMISS_RING = 2 * Math.PI * 20;

let initialized = false;
let handlers = {};
let host = null;
let toast = null;
let toastTimer = null;
let renderArgs = null;
let bannerFocused = false;
let focusedAction = null;
let lastContentFocus = null;
let notesDialog = null;
let notesOpen = false;
let autoCloseTag = null;
let autoCloseTimer = null;
let autoCloseRemaining = AUTO_DISMISS_MS;
let autoCloseStartedAt = 0;
let autoClosePaused = false;

function t(key, fallback, params = {}) {
  return I18n.t(key, params, { fallback });
}

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
}

function formatShortFileSize(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  const rounded = size >= 10 || unit === 0 ? String(Math.round(size)) : size.toFixed(1);
  return `${rounded} ${units[unit]}`;
}

function isBackKey(event) {
  const code = Number(event?.keyCode || event?.originalKeyCode || 0);
  const key = String(event?.key || event?.keyName || "").toLowerCase();
  return (
    code === 10009 ||
    code === 461 ||
    code === 8 ||
    code === 27 ||
    ["back", "goback", "escape", "esc", "backspace", "xf86back"].includes(key)
  );
}

function isEnterKey(event) {
  const code = Number(event?.keyCode || 0);
  const key = String(event?.key || event?.keyName || "").toLowerCase();
  return code === 13 || code === 23 || ["enter", "ok", "select", "numpadenter"].includes(key);
}

function ensureHost() {
  if (host) return host;
  host = document.createElement("div");
  host.id = "app-update-banner-host";
  host.className = "app-update-banner-host";
  host.style.display = "none";
  host.addEventListener("click", (event) => {
    const button = event.target?.closest?.("[data-banner-action]");
    if (!button || button.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const action = button.dataset.bannerAction;
    if (action === "notes") {
      openReleaseNotes();
    } else if (action === "primary") {
      const state = renderArgs?.state;
      if (!state || state.isDownloading) return;
      if (state.downloaded) handlers.onInstall?.();
      else handlers.onDownload?.();
    } else if (action === "close") {
      handlers.onDismiss?.();
    }
  });
  document.body.appendChild(host);
  return host;
}

function activeScreenContainer() {
  const screens = Array.from(document.querySelectorAll?.(".screen") || []);
  return (
    screens.find((screen) => {
      const display = globalThis.getComputedStyle?.(screen)?.display;
      return display && display !== "none";
    }) || null
  );
}

function currentUpdate() {
  if (!renderArgs) return null;
  return renderArgs.state.update || renderArgs.installedUpdate || null;
}

function isInstalledView() {
  return Boolean(renderArgs && !renderArgs.state.update && renderArgs.installedUpdate);
}

function visibleBanner() {
  return Boolean(host && host.classList.contains("is-visible"));
}

function bannerButtons() {
  if (!host) return [];
  return Array.from(host.querySelectorAll("[data-banner-action]")).filter(
    (button) => !button.disabled && button.getClientRects().length > 0
  );
}

function focusedButton() {
  if (!host || !focusedAction) return null;
  return host.querySelector(`[data-banner-action="${focusedAction}"]`);
}

function applyBannerFocus(action) {
  if (!host) return;
  host.querySelectorAll("[data-banner-action]").forEach((button) => {
    button.classList.toggle("focused", button.dataset.bannerAction === action && !button.disabled);
  });
  focusedAction = action;
}

function chooseInitialAction(fromNode) {
  const buttons = bannerButtons();
  if (!buttons.length) return null;
  if (fromNode?.getBoundingClientRect) {
    const rect = fromNode.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    let nearest = null;
    buttons.forEach((button) => {
      const buttonRect = button.getBoundingClientRect();
      const distance = Math.abs(buttonRect.left + buttonRect.width / 2 - center);
      if (!nearest || distance < nearest.distance)
        nearest = { action: button.dataset.bannerAction, distance };
    });
    if (nearest) return nearest.action;
  }
  return buttons[0].dataset.bannerAction;
}

function enterBannerFocus(fromNode) {
  if (!visibleBanner()) return false;
  const buttons = bannerButtons();
  if (!buttons.length) return false;
  const currentScreen = activeScreenContainer();
  lastContentFocus =
    fromNode ||
    currentScreen?.querySelector?.(".focused") ||
    document.querySelector(".screen .focused") ||
    document.activeElement;
  if (lastContentFocus?.classList) {
    lastContentFocus.classList.remove("focused");
  }
  bannerFocused = true;
  applyBannerFocus(chooseInitialAction(lastContentFocus));
  syncAutoDismiss();
  return true;
}

function exitBannerFocus({ restore = true } = {}) {
  if (!bannerFocused) return;
  bannerFocused = false;
  if (host) {
    host
      .querySelectorAll("[data-banner-action]")
      .forEach((button) => button.classList.remove("focused"));
  }
  const node = lastContentFocus;
  lastContentFocus = null;
  if (restore && node?.isConnected) {
    node.classList.add("focused");
    focusWithoutScroll(node);
  } else if (restore) {
    const fallback =
      activeScreenContainer()?.querySelector?.(".focusable:not(.is-disabled)") ||
      document.querySelector(".screen .focusable:not(.is-disabled)");
    if (fallback) {
      fallback.classList.add("focused");
      focusWithoutScroll(fallback);
    }
  }
  syncAutoDismiss();
}

function moveBannerFocus(direction) {
  const buttons = bannerButtons();
  if (!buttons.length) return;
  const actions = buttons.map((button) => button.dataset.bannerAction);
  const index = actions.indexOf(focusedAction);
  const next = Math.max(0, Math.min(actions.length - 1, (index < 0 ? 0 : index) + direction));
  applyBannerFocus(actions[next]);
}

const overlayHandler = {
  isAvailable() {
    return visibleBanner();
  },
  isFocused() {
    return bannerFocused && visibleBanner();
  },
  consumeBackRequest() {
    if (!notesDialog) return false;
    notesDialog._dismiss("back");
    return true;
  },
  focusFromContent(node) {
    return enterBannerFocus(node);
  },
  handleKeyDown(event) {
    if (isBackKey(event) || Number(event?.keyCode || 0) === 40) {
      exitBannerFocus();
      return true;
    }
    const code = Number(event?.keyCode || 0);
    if (code === 37) {
      moveBannerFocus(-1);
      return true;
    }
    if (code === 39) {
      moveBannerFocus(1);
      return true;
    }
    if (code === 38) return true;
    if (isEnterKey(event)) {
      const button = focusedButton();
      if (button && !button.disabled) button.click();
      return true;
    }
    return true;
  }
};

function updateBannerHeight() {
  if (!host) return;
  if (!visibleBanner()) {
    document.documentElement.style.removeProperty("--app-update-banner-height");
    return;
  }
  const height = Math.max(0, Math.round(host.getBoundingClientRect().height));
  document.documentElement.style.setProperty("--app-update-banner-height", `${height}px`);
}

function renderBannerMarkup(state, update, installed) {
  const progress =
    state.isDownloading && state.downloadProgress != null
      ? Math.max(0, Math.min(1, Number(state.downloadProgress) || 0))
      : 0;
  const size = !installed
    ? Number(
        update?.assetSizeBytes || update?.tizenPackage?.size || update?.webosPackage?.size || 0
      )
    : 0;
  const title = [String(update?.tag || ""), formatShortFileSize(size)].filter(Boolean).join(" • ");
  const installing = state.isInstalling === true;
  const directInstall = state.installMode === "install";
  let subtitle = "";
  let subtitleClass = "";
  if (installed) {
    subtitle = t(
      "update_installed_automatically",
      "Updated automatically while the device was idle"
    );
  } else if (state.errorMessage) {
    subtitle = state.errorMessage;
    subtitleClass = " is-error";
  } else if (state.isDownloading && state.downloadProgress != null) {
    subtitle = t("update_downloading_progress", "Downloading %1$d%%", [Math.round(progress * 100)]);
  } else if (state.isDownloading) {
    subtitle = installing
      ? t("update_installing_ellipsis", "Installing…")
      : t("update_preparing_download", "Preparing download");
  } else if (state.downloaded) {
    subtitle = t("update_download_complete", "Download complete. Ready to install.");
  } else {
    subtitle = t("update_available", "Update available");
  }
  const primaryLabel = state.isDownloading
    ? installing
      ? t("update_installing_ellipsis", "Installing…")
      : t("update_downloading_ellipsis", "Downloading…")
    : state.downloaded
      ? t("update_install", "Install")
      : state.errorMessage
        ? t("action_retry", "Retry")
        : directInstall
          ? t("update_install", "Install")
          : t("update_download", "Download");
  const hasNotes = Boolean(String(update?.notes || "").trim());
  const leadIcon = installed
    ? `<span class="app-update-installed-check"><span class="material-icons" aria-hidden="true">check</span></span>`
    : `<span class="material-icons app-update-banner-leading-icon" aria-hidden="true">cloud_download</span>`;
  const progressMarkup = `<div class="app-update-banner-progress" style="width:${(progress * 100).toFixed(1)}%"></div>`;
  const info = `
    <button type="button" class="app-update-icon-button${hasNotes ? "" : " is-disabled"}" data-banner-action="notes" ${hasNotes ? "" : "disabled"} aria-label="${escapeHtml(t("update_release_notes", "Release notes"))}">
      <span class="material-icons" aria-hidden="true">info</span>
    </button>`;
  const primary =
    installed || state.installerRequired
      ? ""
      : `<button type="button" class="app-update-banner-action${state.isDownloading ? " is-disabled" : ""}" data-banner-action="primary" ${state.isDownloading ? "disabled" : ""}>${escapeHtml(primaryLabel)}</button>`;
  let close = "";
  if (!state.isDownloading) {
    const closeButton = `
      <button type="button" class="app-update-icon-button" data-banner-action="close" aria-label="${escapeHtml(t("update_close", "Close"))}">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>`;
    close = installed
      ? `<span class="app-update-auto-close"><svg class="app-update-auto-close-ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20"></circle></svg>${closeButton}</span>`
      : closeButton;
  }
  return `
    <div class="app-update-banner">
      ${progressMarkup}
      <div class="app-update-banner-row">
        ${leadIcon}
        <div class="app-update-banner-copy">
          <div class="app-update-banner-title">${escapeHtml(title)}</div>
          <div class="app-update-banner-subtitle${subtitleClass}">${escapeHtml(subtitle)}</div>
        </div>
        ${info}
        ${primary}
        ${close}
      </div>
    </div>`;
}

function updateRing() {
  if (!host) return;
  const circle = host.querySelector(".app-update-auto-close-ring circle");
  if (!circle) return;
  const elapsed = AUTO_DISMISS_MS - autoCloseRemaining;
  const remainingFraction = Math.max(0, Math.min(1, 1 - elapsed / AUTO_DISMISS_MS));
  circle.style.strokeDasharray = String(AUTO_DISMISS_RING);
  circle.style.strokeDashoffset = String(AUTO_DISMISS_RING * (1 - remainingFraction));
}

function stopAutoDismiss() {
  if (autoCloseTimer) window.clearInterval(autoCloseTimer);
  autoCloseTimer = null;
  autoClosePaused = false;
}

function syncAutoDismiss() {
  const installed = isInstalledView();
  const update = currentUpdate();
  if (!installed || !visibleBanner() || !update) {
    stopAutoDismiss();
    return;
  }
  if (autoCloseTag !== update.tag) {
    autoCloseTag = update.tag;
    autoCloseRemaining = AUTO_DISMISS_MS;
  }
  const paused = bannerFocused || notesOpen || document.hidden;
  if (paused) {
    if (!autoClosePaused && autoCloseTimer) {
      const elapsed = Date.now() - autoCloseStartedAt;
      autoCloseRemaining = Math.max(0, autoCloseRemaining - elapsed);
    }
    if (autoCloseTimer) window.clearInterval(autoCloseTimer);
    autoCloseTimer = null;
    autoClosePaused = true;
    return;
  }
  if (autoCloseTimer) return;
  autoClosePaused = false;
  autoCloseStartedAt = Date.now();
  autoCloseTimer = window.setInterval(() => {
    const elapsed = Date.now() - autoCloseStartedAt;
    const remaining = Math.max(0, autoCloseRemaining - elapsed);
    const circle = host?.querySelector(".app-update-auto-close-ring circle");
    if (circle) {
      const fraction = remaining / AUTO_DISMISS_MS;
      circle.style.strokeDasharray = String(AUTO_DISMISS_RING);
      circle.style.strokeDashoffset = String(AUTO_DISMISS_RING * (1 - fraction));
    }
    if (remaining <= 0) {
      stopAutoDismiss();
      autoCloseRemaining = AUTO_DISMISS_MS;
      autoCloseTag = null;
      handlers.onDismiss?.();
    }
  }, 100);
  updateRing();
}

export function initUpdateBanner(callbacks = {}) {
  handlers = callbacks || {};
  if (initialized) return;
  initialized = true;
  ensureHost();
  FocusEngine.setOverlayHandler?.(overlayHandler);
}

export function renderUpdateBanner(args) {
  if (!initialized) ensureHost();
  renderArgs = args;
  const state = args?.state || {};
  const installed = !state.update && Boolean(args?.installedUpdate);
  const update = state.update || args?.installedUpdate || null;
  const show = Boolean(state.showBanner && update) && !args?.isPlayerRoute;
  if (!show) {
    if (bannerFocused) exitBannerFocus({ restore: true });
    if (host) {
      host.classList.remove("is-visible");
      host.style.display = "none";
      host.innerHTML = "";
    }
    document.body.classList.remove("has-app-update-banner");
    updateBannerHeight();
    stopAutoDismiss();
    autoCloseTag = null;
    return;
  }
  const wasFocused = bannerFocused;
  const previousAction = focusedAction;
  if (!installed) {
    autoCloseTag = null;
    autoCloseRemaining = AUTO_DISMISS_MS;
  }
  host = ensureHost();
  host.innerHTML = renderBannerMarkup(state, update, installed);
  host.style.display = "block";
  host.classList.add("is-visible");
  document.body.classList.add("has-app-update-banner");
  updateBannerHeight();
  if (wasFocused) {
    const buttons = bannerButtons();
    const keep = buttons.find((button) => button.dataset.bannerAction === previousAction);
    applyBannerFocus(
      keep ? keep.dataset.bannerAction : buttons[0]?.dataset.bannerAction || previousAction || null
    );
  }
  syncAutoDismiss();
}

function appendInlineMarkdown(parent, raw) {
  const text = String(raw || "");
  const pattern =
    /!\[([^\]]*)\]\([^)]+\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_|`([^`]+)`/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) {
      parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    }
    if (match[1] !== undefined) {
      parent.appendChild(document.createTextNode(match[1]));
    } else if (match[2] !== undefined) {
      const link = document.createElement("span");
      link.className = "app-update-notes-link";
      link.textContent = match[2];
      parent.appendChild(link);
    } else if (match[4] !== undefined || match[5] !== undefined) {
      const strong = document.createElement("strong");
      strong.textContent = match[4] ?? match[5];
      parent.appendChild(strong);
    } else if (match[6] !== undefined || match[7] !== undefined) {
      const em = document.createElement("em");
      em.textContent = match[6] ?? match[7];
      parent.appendChild(em);
    } else if (match[8] !== undefined) {
      const code = document.createElement("code");
      code.textContent = match[8];
      parent.appendChild(code);
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) {
    parent.appendChild(document.createTextNode(text.slice(last)));
  }
}

function buildReleaseNotesMarkup(notes) {
  const container = document.createElement("div");
  container.className = "app-update-notes-markdown";
  const source = String(notes || "");
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let rendered = 0;
  let list = null;
  let quoteBlock = null;
  const closeList = () => {
    list = null;
    quoteBlock = null;
  };
  lines.forEach((rawLine) => {
    const line = String(rawLine || "");
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      return;
    }
    const heading = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      closeList();
      const element = document.createElement(`h${Math.min(3, heading[1].length)}`);
      element.className = `app-update-notes-heading is-h${Math.min(3, heading[1].length)}`;
      appendInlineMarkdown(element, heading[2]);
      container.appendChild(element);
      rendered += 1;
      return;
    }
    const quote = trimmed.match(/^>\s?(.*)$/);
    if (quote) {
      // Consecutive "> " lines form one quote block with a side bar, like Android's Markdown.
      list = null;
      if (!quoteBlock) {
        quoteBlock = document.createElement("div");
        quoteBlock.className = "app-update-notes-quote";
        container.appendChild(quoteBlock);
      } else if (quote[1].trim()) {
        quoteBlock.appendChild(document.createTextNode(" "));
      }
      appendInlineMarkdown(quoteBlock, quote[1].trim());
      rendered += 1;
      return;
    }
    quoteBlock = null;
    const bullet = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bullet) {
      if (!list) {
        list = document.createElement("div");
        list.className = "app-update-notes-list";
        container.appendChild(list);
      }
      const item = document.createElement("div");
      item.className = "app-update-notes-bullet";
      appendInlineMarkdown(item, bullet[1]);
      list.appendChild(item);
      rendered += 1;
      return;
    }
    closeList();
    const paragraph = document.createElement("p");
    paragraph.className = "app-update-notes-paragraph";
    appendInlineMarkdown(paragraph, trimmed);
    container.appendChild(paragraph);
    rendered += 1;
  });
  if (rendered === 0) {
    const fallback = document.createElement("p");
    fallback.className = "app-update-notes-paragraph";
    fallback.textContent = t("update_no_release_notes", "No release notes were provided.");
    container.appendChild(fallback);
  }
  return container;
}

function openReleaseNotes() {
  const update = currentUpdate();
  if (!update || !String(update.notes || "").trim() || notesDialog) return;
  notesOpen = true;
  syncAutoDismiss();
  const scrollBox = document.createElement("div");
  scrollBox.className = "app-update-notes-scroll";
  scrollBox.tabIndex = -1;
  const content = buildReleaseNotesMarkup(update.notes);
  const thumb = document.createElement("div");
  thumb.className = "app-update-notes-thumb";
  scrollBox.appendChild(content);
  scrollBox.appendChild(thumb);
  const updateThumb = () => {
    const maxScroll = scrollBox.scrollHeight - scrollBox.clientHeight;
    if (maxScroll <= 0) {
      thumb.style.display = "none";
      return;
    }
    thumb.style.display = "block";
    const thumbHeight = Math.round(
      Math.max(
        64,
        (scrollBox.clientHeight / (maxScroll + scrollBox.clientHeight)) * scrollBox.clientHeight
      )
    );
    thumb.style.height = `${thumbHeight}px`;
    thumb.style.top = `${Math.round((scrollBox.scrollTop / maxScroll) * (scrollBox.clientHeight - thumbHeight))}px`;
  };
  const scrollStep = (direction) => {
    const maxScroll = scrollBox.scrollHeight - scrollBox.clientHeight;
    const next = Math.max(0, Math.min(maxScroll, scrollBox.scrollTop + direction * 160));
    scrollBox.scrollTop = next;
    updateThumb();
    return true;
  };
  scrollBox.addEventListener("scroll", updateThumb);
  scrollBox.addEventListener("focus", () => {
    scrollBox.classList.add("is-focused");
  });
  scrollBox.addEventListener("blur", () => {
    scrollBox.classList.remove("is-focused");
  });
  notesDialog = new NuvioDialog({
    title: t("update_release_notes", "Release notes"),
    subtitle: update.title || update.tag || "",
    // Android asks for 680dp, but the platform default dialog width caps it at
    // 878px on a 1080p TV (measured on Android TV), so match what it shows.
    widthVw: 45.73,
    panelClassName: "app-update-notes-dialog",
    content: scrollBox,
    onVerticalNavigate: scrollStep,
    onDismiss: () => {
      notesDialog = null;
      notesOpen = false;
      if (bannerFocused && visibleBanner()) {
        applyBannerFocus(focusedAction || bannerButtons()[0]?.dataset.bannerAction || null);
      }
      syncAutoDismiss();
    }
  });
  notesDialog.mount(document.body);
  const focusBox = () => {
    if (!scrollBox.isConnected) return;
    scrollBox.focus();
    updateThumb();
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(focusBox));
  } else {
    setTimeout(focusBox, 0);
  }
}

export function showUpdateToast(message) {
  if (!message) return;
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "app-update-toast";
    toast.className = "app-update-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }
  toast.textContent = String(message);
  toast.classList.add("is-visible");
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast?.classList.remove("is-visible");
    toastTimer = null;
  }, 3000);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => syncAutoDismiss());
}
