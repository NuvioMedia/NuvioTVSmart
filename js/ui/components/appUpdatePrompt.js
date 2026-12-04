import { I18n } from "../../i18n/index.js";
import { resolveHomebrewInstaller } from "../../core/update/homebrewUpdateInstaller.js";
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

export function showAppUpdatePrompt(
  update,
  { documentRef = globalThis.document, onClose, resolveInstaller = resolveHomebrewInstaller } = {}
) {
  if (!update || !documentRef?.body) {
    return null;
  }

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
      // webOS closes the app while replacing it, so this usually never resolves.
      await installer.install(({ installing, percent }) => {
        if (installing) {
          setLabel(t("update_installing_ellipsis", "Installing…"));
        } else {
          setLabel(percent === null ? downloading : `${downloading} ${percent}%`);
        }
      });
      close();
    } catch (failure) {
      console.warn("Homebrew Channel update failed", failure);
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
    onVerticalNavigate(direction) {
      const previous = notes.scrollTop;
      notes.scrollTop += direction * Math.max(120, Math.round(notes.clientHeight * 0.7));
      return notes.scrollTop !== previous;
    },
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
        if (!resolved || closed) {
          return;
        }
        installer = resolved;
        dialog?.setSubtitle(
          t(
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
      .catch(() => {});
  }

  return dialog;
}
