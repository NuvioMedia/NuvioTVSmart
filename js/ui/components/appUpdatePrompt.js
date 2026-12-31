import { I18n } from "../../i18n/index.js";
import { Platform } from "../../platform/index.js";
import { resolveTizenSelfUpdater } from "../../core/update/tizenSelfUpdate.js";
import { resolveWebosUpdateInstaller } from "../../core/update/webosSelfUpdate.js";
import { NuvioDialog } from "./nuvioDialog.js";

let installInProgress = false;

export async function resolveVidaaUpdateInstaller({
  fetchImpl = globalThis.fetch,
  navigate = (url) => globalThis.location?.assign(url),
  origin = "",
  token = globalThis.__NUVIO_VIDAA_SESSION__
} = {}) {
  if (typeof fetchImpl !== "function") {
    return null;
  }
  const session = String(token || "");
  if (!session) {
    return null;
  }
  try {
    const response = await fetchImpl(`${origin}/update/status`, {
      cache: "no-store",
      headers: { "x-nuvio-session": session }
    });
    if (!response || response.ok === false) {
      return null;
    }
    const body = await response.json();
    if (!body || body.ok !== true) {
      return null;
    }
  } catch {
    return null;
  }
  const page = `${origin}/update.html?from=nuvio`;
  return {
    install() {
      navigate(page);
      return new Promise(() => {});
    }
  };
}

function t(key, fallback) {
  return I18n.t(key, {}, { fallback });
}

function normalizeReleaseNoteLine(rawLine) {
  return String(rawLine || "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|__|\*|_|~~|`)/g, "")
    .trim();
}

export function buildReleaseNotesContent(notes, documentRef = globalThis.document) {
  const container = documentRef.createElement("div");
  container.className = "app-update-notes";
  container.setAttribute("tabindex", "-1");

  const lines = String(notes || "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  let renderedLineCount = 0;

  lines.forEach((rawLine) => {
    const trimmed = String(rawLine || "").trim();
    if (!trimmed) {
      return;
    }

    let className = "app-update-notes-paragraph";
    let content = trimmed;
    if (/^#{1,3}\s+/.test(trimmed)) {
      className = "app-update-notes-heading";
      content = trimmed.replace(/^#{1,3}\s+/, "");
    } else if (/^[-*+]\s+/.test(trimmed)) {
      className = "app-update-notes-bullet";
      content = trimmed.replace(/^[-*+]\s+/, "");
    }

    const line = documentRef.createElement("div");
    line.className = className;
    line.textContent = normalizeReleaseNoteLine(content);
    container.appendChild(line);
    renderedLineCount += 1;
  });

  if (renderedLineCount === 0) {
    const fallback = documentRef.createElement("div");
    fallback.className = "app-update-notes-paragraph";
    fallback.textContent = t(
      "update_release_notes_unavailable",
      "No release description is available."
    );
    container.appendChild(fallback);
  }

  return container;
}

function resolveUpdateInstaller(update) {
  if (Platform.getName() === "vega") return Promise.resolve(null);
  if (Platform.isVidaa()) return resolveVidaaUpdateInstaller();
  return Platform.isTizen() ? resolveTizenSelfUpdater(update) : resolveWebosUpdateInstaller(update);
}

function showManualInstallerNote(content, documentRef) {
  if (
    (!Platform.isTizen() && !Platform.isVidaa()) ||
    content.querySelector?.(".app-update-manual-note")
  ) {
    return;
  }
  const note = documentRef.createElement("div");
  note.className = "app-update-manual-note";
  note.textContent = t(
    Platform.isVidaa()
      ? "update_vidaa_manual_installer_note"
      : "update_tizen_manual_installer_note",
    Platform.isVidaa()
      ? "VIDAA updates are installed with Nuvio TV Installer on the same network. Install the new package over the current version, then restart the TV so the local service loads it. App data and settings are kept."
      : "This update requires a manual installation with Nuvio TV Installer: it cannot be installed directly on the TV. Once this version is installed, future ordinary updates will install automatically on the TV."
  );
  content.appendChild(note);
}

function buildVersionContent(update, documentRef) {
  const content = documentRef.createElement("div");
  content.className = "app-update-content";

  const version = documentRef.createElement("div");
  version.className = "app-update-version";
  version.textContent = /^[vV]/.test(update.tag) ? update.tag : `v${update.tag}`;
  content.appendChild(version);

  const notesLabel = documentRef.createElement("div");
  notesLabel.className = "app-update-notes-label";
  notesLabel.textContent = t("update_release_notes", "What's new");
  content.appendChild(notesLabel);

  const notes = buildReleaseNotesContent(update.notes, documentRef);
  content.appendChild(notes);
  return { content, notes };
}

function scrollNotes(notes, direction) {
  const previous = notes.scrollTop;
  notes.scrollTop += direction * Math.max(120, Math.round(notes.clientHeight * 0.7));
  return notes.scrollTop !== previous;
}

export function showAppUpdatePrompt(
  update,
  { documentRef = globalThis.document, onClose, resolveInstaller = resolveUpdateInstaller } = {}
) {
  if (!update || !documentRef?.body) {
    return null;
  }

  const { content, notes } = buildVersionContent(update, documentRef);

  const error = documentRef.createElement("div");
  error.className = "nuvio-dialog-error";

  let installer = null;
  let dialog = null;
  let closed = false;
  const notifyClosed = () => {
    if (closed) {
      return;
    }
    closed = true;
    if (typeof onClose === "function") {
      onClose();
    }
  };
  const close = () => {
    const activeDialog = dialog;
    dialog = null;
    notifyClosed();
    activeDialog?.destroy();
  };

  const install = async () => {
    if (installInProgress || !installer) {
      return;
    }
    installInProgress = true;
    error.parentNode?.removeChild(error);
    const setLabel = (text) => dialog?.setButtonLabel("install", text);
    const downloading = t("update_downloading_ellipsis", "Downloading…");
    setLabel(downloading);
    try {
      // webOS closes the app and Tizen reloads it, so this usually never resolves.
      await installer.install(({ installing, percent }) => {
        if (installing) {
          setLabel(t("update_installing_ellipsis", "Installing…"));
        } else {
          setLabel(percent === null ? downloading : `${downloading} ${percent}%`);
        }
      });
      close();
    } catch (failure) {
      console.warn("Update install failed", failure);
      error.textContent = t(
        "update_homebrew_failed",
        "The update could not be installed. Try again, or use Nuvio TV Installer."
      );
      content.appendChild(error);
      setLabel(t("action_retry", "Retry"));
    } finally {
      installInProgress = false;
    }
  };

  dialog = new NuvioDialog({
    title: t("update_title", "App Update"),
    subtitle: t(
      Platform.isVidaa() ? "update_vidaa_installer_required" : "update_installer_required",
      Platform.isVidaa()
        ? "Use Nuvio TV Installer to update the app, then restart the TV."
        : "Use Nuvio TV Installer to update the app on your TV."
    ),
    widthVw: 52.1,
    panelClassName: "app-update-dialog",
    actionsClassName: "app-update-actions",
    content,
    onVerticalNavigate: (direction) => scrollNotes(notes, direction),
    buttons: [
      {
        key: "ok",
        label: "OK",
        onAction: close
      }
    ],
    onDismiss: () => {
      dialog = null;
      notifyClosed();
    }
  });
  dialog.mount(documentRef.body);

  // Probe Homebrew Channel after the prompt is already visible, then upgrade it.
  if (!installInProgress) {
    resolveInstaller(update)
      .then((resolved) => {
        if (closed) {
          return;
        }
        if (!resolved) {
          showManualInstallerNote(content, documentRef);
          return;
        }
        installer = resolved;
        dialog?.setSubtitle(
          Platform.isVidaa()
            ? t(
                "update_vidaa_direct_available",
                "Install this update directly on the TV. It downloads from GitHub and reloads the service in place; restart the TV if the reload fails."
              )
            : Platform.isTizen()
              ? t(
                  "update_tizen_self_available",
                  "Install this update directly on the TV. The app restarts when it is done."
                )
              : t(
                  "update_homebrew_available",
                  "Install this update through Homebrew Channel. The app closes when it is done."
                )
        );
        dialog?.setButtons(
          [
            { key: "install", label: t("update_install", "Install"), onAction: install },
            { key: "close", label: t("update_close", "Close"), onAction: close }
          ],
          { actionsClassName: "app-update-actions app-update-actions-install" }
        );
      })
      .catch(() => {
        if (!closed) {
          showManualInstallerNote(content, documentRef);
        }
      });
  }

  return dialog;
}
