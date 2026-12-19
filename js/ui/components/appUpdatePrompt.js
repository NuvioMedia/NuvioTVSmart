import { I18n } from "../../i18n/index.js";
import { Platform } from "../../platform/index.js";
import { resolveTizenSelfUpdater } from "../../core/update/tizenSelfUpdate.js";
import { resolveWebosUpdateInstaller } from "../../core/update/webosSelfUpdate.js";
import { NuvioDialog } from "./nuvioDialog.js";

let installInProgress = false;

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
  return Platform.isTizen() ? resolveTizenSelfUpdater(update) : resolveWebosUpdateInstaller(update);
}

function showTizenManualInstallerNote(content, documentRef) {
  if (!Platform.isTizen() || content.querySelector?.(".app-update-manual-note")) {
    return;
  }
  const note = documentRef.createElement("div");
  note.className = "app-update-manual-note";
  note.textContent = t(
    "update_tizen_manual_installer_note",
    "This update requires a manual installation with Nuvio TV Installer: it cannot be installed directly on the TV. Once this version is installed, future ordinary updates will install automatically on the TV."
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

// Shown once after a Tizen TV installed an update by itself.
export function showAppUpdatedNotice(update, { documentRef = globalThis.document } = {}) {
  if (!update || !documentRef?.body) {
    return null;
  }
  const { content, notes } = buildVersionContent(update, documentRef);
  let dialog = null;
  dialog = new NuvioDialog({
    title: t("update_applied_title", "Nuvio TV has been updated"),
    subtitle: update.shellChanged
      ? t(
          "update_applied_installer_note",
          "Update installed. App name, icon or bundled services need Nuvio TV Installer to apply. Automatic updates keep working; reinstall only if you want them."
        )
      : "",
    widthVw: 52.1,
    panelClassName: "app-update-dialog",
    actionsClassName: "app-update-actions",
    content,
    onVerticalNavigate: (direction) => scrollNotes(notes, direction),
    buttons: [{ key: "ok", label: "OK", onAction: () => dialog?.destroy() }],
    onDismiss: () => {
      dialog = null;
    }
  });
  dialog.mount(documentRef.body);
  return dialog;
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
      "update_installer_required",
      "Use Nuvio TV Installer to update the app on your TV."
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
          showTizenManualInstallerNote(content, documentRef);
          return;
        }
        installer = resolved;
        dialog?.setSubtitle(
          Platform.isTizen()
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
          showTizenManualInstallerNote(content, documentRef);
        }
      });
  }

  return dialog;
}
