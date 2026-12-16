import { Platform } from "../../../platform/index.js";
import { PluginServiceClient } from "../../../platform/pluginServiceClient.js";
import { QrCodeGenerator } from "../../../core/qr/qrCodeGenerator.js";
import { SubtitleFontStore } from "../../../core/player/subtitleFonts.js";
import { I18n } from "../../../i18n/index.js";
import { withRequestTimeout } from "../../../core/network/requestTimeout.js";

const escape = (value) =>
  String(value || "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );

function base64ToBytes(value) {
  const binary = atob(String(value || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Android SubtitleFontsViewModel.startImport: a QR to a phone upload page on the TV's local service.
 * The imported font becomes the subtitle font and the QR closes a second later.
 */
export async function openSubtitleFontPhoneImport(screen, { returnFocusKey, onImported }) {
  const mountToken = screen.settingsMountToken;
  const current = () => screen.isMounted && screen.settingsMountToken === mountToken;
  const showError = (key) => {
    if (!current()) return;
    screen.openOptionDialog({
      title: I18n.t("sub_font_import"),
      message: I18n.t(key),
      options: [{ id: "close", label: I18n.t("action_back") }],
      selectedId: "close",
      returnFocusKey
    });
    void screen.render?.({ refreshModel: false });
  };
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  let health;
  try {
    health = await PluginServiceClient.ensureReady();
  } catch (_) {
    if (current()) showError("error_server_ports_unavailable");
    return;
  }
  if (!current()) return;
  const port = Number(health.port || (Platform.isWebOS() ? 2721 : 2711));
  const control = (action, extra = {}) =>
    withRequestTimeout(async (signal) => {
      const response = await fetch(`http://127.0.0.1:${port}/font-upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, token, ...extra }),
        signal
      });
      if (!response.ok) throw new Error("font upload service");
      return response.json();
    }, 20000);
  const labels = {
    title: I18n.t("web_subtitle_font_title"),
    subtitle: I18n.t("web_subtitle_font_subtitle"),
    choose: I18n.t("web_subtitle_font_choose"),
    uploading: I18n.t("web_subtitle_font_uploading"),
    added: I18n.t("web_subtitle_font_added"),
    error: I18n.t("web_subtitle_font_error"),
    connectionError: I18n.t("web_subtitle_font_connection_error")
  };
  let session;
  try {
    session = await control("start", { labels });
  } catch (_) {
    if (current()) showError("error_server_ports_unavailable");
    return;
  }
  let timer = null;
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    void control("stop").catch(() => {});
  };
  let address = session.address;
  if (!address && Platform.isTizen()) {
    try {
      address = globalThis.webapis?.network?.getIp?.();
    } catch (_) {
      /* No usable local address. */
    }
  }
  if (!current() || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address || "") || /^127\./.test(address)) {
    stop();
    if (current()) showError("error_network_required");
    return;
  }
  const url = `http://${address}:${session.port}/${token}/`;
  const canvas = document.createElement("canvas");
  await QrCodeGenerator.generate(canvas, url, 420);
  screen.openOptionDialog({
    title: I18n.t("sub_font_import"),
    messageHtml: `<p>${escape(I18n.t("sub_font_import_qr"))}</p><img class="settings-trakt-qr" src="${escape(canvas.toDataURL("image/png"))}" alt="" /><p>${escape(url)}</p>`,
    options: [{ id: "close", label: I18n.t("action_back") }],
    selectedId: "close",
    returnFocusKey,
    onClose: stop
  });
  await screen.render?.({ refreshModel: false });
  if (!current()) return stop();
  const dialog = screen.optionDialog;
  let revision = 0;
  const poll = async () => {
    if (closed) return;
    if (!current() || screen.optionDialog !== dialog) {
      stop();
      return;
    }
    try {
      const state = await control("read", { revision });
      if (closed || !current()) return stop();
      if (state.revision > revision) {
        revision = state.revision;
        if (state.data) {
          const font = await SubtitleFontStore.get().importFont(
            state.name,
            base64ToBytes(state.data)
          );
          onImported(font);
          // Android IMPORT_CLOSE_DELAY_MS.
          timer = setTimeout(() => {
            stop();
            if (current() && screen.optionDialog === dialog) {
              screen.closeOptionDialog();
              void screen.render({ refreshModel: false });
            }
          }, 1000);
          return;
        }
      }
    } catch (_) {
      // A failed import leaves the QR open, like Android, so another file can be sent.
    }
    if (!closed) timer = setTimeout(poll, 1000);
  };
  timer = setTimeout(poll, 1000);
}
