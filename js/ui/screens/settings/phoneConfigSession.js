import { Platform } from "../../../platform/index.js";
import { PluginServiceClient } from "../../../platform/pluginServiceClient.js";
import { QrCodeGenerator } from "../../../core/qr/qrCodeGenerator.js";
import { I18n } from "../../../i18n/index.js";
import { withRequestTimeout } from "../../../core/network/requestTimeout.js";
import { pageDirAttrs } from "./phonePages/phonePageHelpers.js";

const escape = (value) =>
  String(value || "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );

export function phoneQrMessageHtml({ instruction, qrDataUrl, url, alt = "" }) {
  return `<div class="settings-phone-qr"><p class="settings-phone-qr-instruction">${escape(instruction)}</p><img class="settings-phone-qr-image" src="${escape(qrDataUrl)}" alt="${escape(alt)}" /><p class="settings-phone-qr-url">${escape(url)}</p></div>`;
}

/**
 * Android's QR configuration mode: the TV shows a QR to a page served by its local service; the page's
 * /api calls reach `handle({ method, path, body })` here, which answers `{ status, json }`.
 * Returns once the QR is shown; `onClose` runs when it is dismissed.
 */
export async function openPhoneConfig(
  screen,
  { buildPage, extra = {}, title, instruction, returnFocusKey, handle, onClose, pageQuery = "" }
) {
  const mountToken = screen.settingsMountToken;
  const current = () => screen.isMounted && screen.settingsMountToken === mountToken;
  const fail = (key) => {
    if (!current()) return;
    screen.openOptionDialog({
      title,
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
  let port;
  try {
    const health = await PluginServiceClient.ensureReady({ force: true });
    port = Number(health.port || (Platform.isWebOS() ? 2721 : 2711));
  } catch (_) {
    fail("error_server_ports_unavailable");
    return;
  }
  const control = (action, payload = {}) =>
    withRequestTimeout(async (signal) => {
      const response = await fetch(`http://127.0.0.1:${port}/phone-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, token, ...payload }),
        signal
      });
      if (!response.ok) throw new Error("phone config service");
      return response.json();
    }, 15000);
  const html = buildPage({
    // Without values the page script fills the placeholders itself.
    t: (key, params) => (params ? I18n.t(key, params) : I18n.tTemplate(key)),
    dirAttrs: pageDirAttrs(I18n.getLocale?.()),
    extra
  });
  let session;
  try {
    session = await control("start", { html });
  } catch (_) {
    fail("error_server_ports_unavailable");
    return;
  }
  let closed = false;
  let timer = null;
  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    void control("stop").catch(() => {});
    onClose?.();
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
    fail("error_network_required");
    return;
  }
  const url = `http://${address}:${session.port}/${token}/${pageQuery ? `?${pageQuery}` : ""}`;
  const canvas = document.createElement("canvas");
  await QrCodeGenerator.generate(canvas, url, 420);
  screen.openOptionDialog({
    title,
    messageHtml: phoneQrMessageHtml({
      instruction,
      qrDataUrl: canvas.toDataURL("image/png"),
      url,
      alt: I18n.t("cd_qr_code", {}, "QR code")
    }),
    dialogClassName: "settings-phone-qr-dialog",
    options: [{ id: "close", label: I18n.t("addon_qr_close", {}, "Close") }],
    selectedId: "close",
    returnFocusKey,
    onClose: stop
  });
  await screen.render?.({ refreshModel: false });
  if (!current()) return stop();
  const dialog = screen.optionDialog;
  const poll = async () => {
    if (closed) return;
    if (!current() || screen.optionDialog !== dialog) return stop();
    try {
      const { requests = [] } = await control("read");
      for (const request of requests) {
        let answer;
        try {
          answer = await handle({
            method: request.method,
            path: request.path,
            body: request.body ? JSON.parse(request.body) : null
          });
        } catch (error) {
          answer = { status: 400, json: { error: error?.message || "invalid" } };
        }
        await control("respond", {
          id: request.id,
          status: answer?.status || 200,
          body: JSON.stringify(answer?.json ?? {})
        });
      }
    } catch (_) {
      return stop();
    }
    if (!closed) timer = setTimeout(poll, 500);
  };
  timer = setTimeout(poll, 500);
}
