import { MediaServerRepository } from "../../../data/mediaserver/mediaServerRepository.js";
import {
  PLEX_LINK_PAGE,
  PLEX_REACH_ORDER,
  checkPlexPin,
  plexAccount,
  plexHomeUsers,
  plexServerFor,
  plexServers,
  reachPlexServer,
  startPlexPin,
  switchPlexUser
} from "../../../data/mediaserver/plexAccount.js";
import { ProfileManager } from "../../../core/profile/profileManager.js";
import { QrCodeGenerator, escapeHtml, renderLoadingIndicator } from "./settingsScreenContext.js";
import { I18n } from "../../../i18n/index.js";

const POLL_MS = 1000;
const POLL_BACKOFF_MAX_MS = 15000;
const CODE_RENEW_FOR_MS = 30 * 60 * 1000;
const t = (key, params = []) => I18n.t(key, params, { fallback: key });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error) =>
  t(error?.message?.startsWith("servers_") ? error.message : "servers_error_failed");
const statusHtml = (text, className = "settings-debrid-auth-loading") =>
  `<div class="${className}">${renderLoadingIndicator({ size: "small" })}<span>${escapeHtml(text)}</span></div>`;
const errorHtml = (text) =>
  text ? `<div class="settings-debrid-auth-error">${escapeHtml(text)}</div>` : "";

function serverDescription(server) {
  const owner = t(server.owned ? "plex_server_owned" : "plex_server_shared");
  const detail = ["relay", "offline"].includes(server.reach) ? "_detail" : "";
  return `${owner} · ${t(`plex_reach_${server.reach}${detail}`)}`;
}

function userTags(user) {
  return [
    user.admin ? t("plex_user_admin") : user.restricted ? t("plex_user_managed") : "",
    user.hasPin ? t("servers_has_pin") : ""
  ]
    .filter(Boolean)
    .join(" · ");
}

// A code at plex.tv/link, then one of the account's servers, then a Plex Home user when there
// are several (Android PlexSignInFlow).
export function openPlexSignIn(returnFocusKey) {
  const attempt = (this.plexSignInAttempt = (this.plexSignInAttempt || 0) + 1);
  const mount = this.settingsMountToken;
  const pid = String(ProfileManager.getActiveProfileId());
  const current = () =>
    this.isMounted &&
    this.settingsMountToken === mount &&
    this.plexSignInAttempt === attempt &&
    String(ProfileManager.getActiveProfileId()) === pid;
  const redraw = () => this.render({ refreshModel: false });
  const cancel = { id: "cancel", label: t("action_cancel") };
  let owner = null;
  let users = [];
  let servers = [];
  let busy = false;

  // onPick returns nothing: every step opens the next dialog itself.
  const show = (dialog, onPick = () => {}) => {
    this.openOptionDialog({
      dialogClassName: "settings-debrid-auth-dialog",
      returnFocusKey,
      ...dialog,
      options: dialog.options || [cancel],
      onClose: () => {
        if (current()) this.plexSignInAttempt += 1;
      },
      onSelect: async (option) => {
        if (option.id === "cancel") return true;
        if (!busy) await onPick(option.id);
        return false;
      }
    });
    return redraw();
  };

  const showFailure = (error) =>
    show(
      {
        title: t("servers_sign_in_title", ["Plex"]),
        messageHtml: errorHtml(errorText(error)),
        options: [{ id: "retry", label: t("action_retry") }, cancel],
        optionColumns: 2
      },
      () => openPlexSignIn.call(this, returnFocusKey)
    );

  const showCode = (pin) =>
    show({
      title: t("servers_sign_in_title", ["Plex"]),
      messageHtml: `<div class="settings-debrid-auth-body">
        <p class="settings-debrid-auth-copy">${escapeHtml(t("plex_code_instructions", [PLEX_LINK_PAGE]))}</p>
        <canvas class="settings-debrid-auth-qr" data-plex-qr aria-label="${escapeHtml(t("cd_qr_code"))}"></canvas>
        <div class="settings-debrid-auth-code">${escapeHtml(pin.code)}</div>
        <div class="settings-debrid-auth-url">${PLEX_LINK_PAGE}</div>
        ${statusHtml(t("plex_code_waiting"), "settings-debrid-auth-status")}
      </div>`,
      onRender: (slot) => {
        const canvas = slot.querySelector("[data-plex-qr]");
        if (!canvas) return;
        try {
          QrCodeGenerator.generate(canvas, `https://${PLEX_LINK_PAGE}?pin=${pin.code}`, 420);
        } catch (_) {
          canvas.remove(); // The address and code remain usable.
        }
      }
    });

  const awaitLink = async (pin) => {
    let delay = POLL_MS;
    while (Date.now() < pin.expiresAt) {
      await wait(delay);
      if (!current()) return null;
      if (globalThis.document?.hidden) continue;
      try {
        const token = await checkPlexPin(pin);
        if (token) return token;
        delay = POLL_MS;
      } catch (_) {
        delay = Math.min(delay * 2, POLL_BACKOFF_MAX_MS);
      }
    }
    return null;
  };

  const showServers = (error = "") =>
    show(
      {
        title: t("plex_servers_title"),
        messageHtml: `<p class="settings-debrid-auth-copy">${escapeHtml(t("plex_servers_subtitle", [owner.name]))}</p>${
          servers.length ? "" : errorHtml(t("plex_servers_none"))
        }${errorHtml(error)}`,
        dialogClassName: "",
        optionRenderer: "single-choice",
        options: [
          ...servers.map((server) => ({
            id: server.machineId,
            label: server.name,
            description: serverDescription(server)
          })),
          cancel
        ]
      },
      (id) => pickServer(servers.find((server) => server.machineId === id))
    );

  const showUsers = (server, error = "") =>
    show(
      {
        title: t("plex_users_title"),
        messageHtml: `<p class="settings-debrid-auth-copy">${escapeHtml(t("plex_users_subtitle", [server.name]))}</p>${errorHtml(error)}`,
        dialogClassName: "",
        optionRenderer: "single-choice",
        options: [
          ...users.map((user) => ({
            id: user.uuid,
            label: user.name,
            description: userTags(user)
          })),
          { id: "back", label: t("action_back") }
        ]
      },
      (id) => {
        if (id === "back") return showServers();
        const user = users.find((entry) => entry.uuid === id);
        return user.hasPin ? showPin(server, user) : finish(server, user);
      }
    );

  const back = (server, error) =>
    users.length > 1 ? showUsers(server, error) : showServers(error);

  const showPin = (server, user) => {
    this.openTextDialog({
      title: t("servers_pin_title", [user.name]),
      secret: true,
      placeholder: t("servers_pin_hint"),
      saveLabel: t("servers_connect"),
      clearLabel: t("action_back"),
      returnFocusKey,
      onClear: async () => {
        if (!busy) await back(server);
        return false;
      },
      onSubmit: async (value) => {
        const pin = value.replace(/\D/g, "").slice(0, 4);
        if (pin && !busy) await finish(server, user, pin);
        return false;
      }
    });
    return redraw();
  };

  const finish = async (server, user, pin) => {
    busy = true;
    const pinDialog = this.textDialog;
    try {
      const account = await switchPlexUser(owner, user, pin);
      if (!current() || this.textDialog !== pinDialog) return;
      if (!account) {
        busy = false;
        if (!pinDialog) return void (await back(server, t("servers_pin_wrong")));
        pinDialog.draft = "";
        pinDialog.statusMessage = t("servers_pin_wrong");
        await redraw();
        return;
      }
      await show({
        title: t("servers_sign_in_title", ["Plex"]),
        messageHtml: statusHtml(t("servers_signing_in"))
      });
      const connection = await MediaServerRepository.connectPlex(
        await plexServerFor(account, owner, server),
        account,
        current
      );
      if (!current()) return;
      this.closeOptionDialog();
      this.mediaServersView = connection.id;
      await this.render();
    } catch (error) {
      if (!current()) return;
      busy = false;
      await back(server, errorText(error));
    }
  };

  const pickServer = (server) => {
    if (server.reach === "offline") return;
    if (users.length > 1) return showUsers(server);
    return users[0].hasPin ? showPin(server, users[0]) : finish(server, users[0]);
  };

  const run = async () => {
    try {
      await show({
        title: t("servers_sign_in_title", ["Plex"]),
        messageHtml: statusHtml(t("servers_code_starting"))
      });
      // Codes last a few minutes, so new ones keep coming for a while when nobody links one.
      let token = null;
      const startedAt = Date.now();
      while (!token && Date.now() - startedAt < CODE_RENEW_FOR_MS) {
        const pin = await startPlexPin();
        if (!current()) return;
        await showCode(pin);
        token = await awaitLink(pin);
        if (!current()) return;
      }
      if (!token) {
        await show(
          {
            title: t("servers_sign_in_title", ["Plex"]),
            messageHtml: errorHtml(t("servers_code_expired")),
            options: [{ id: "retry", label: t("servers_new_code") }, cancel],
            optionColumns: 2
          },
          () => openPlexSignIn.call(this, returnFocusKey)
        );
        return;
      }
      await show({
        title: t("plex_servers_title"),
        messageHtml: statusHtml(t("plex_servers_finding"))
      });
      owner = await plexAccount(token);
      const [homeUsers, reached] = await Promise.all([
        plexHomeUsers(owner),
        plexServers(token).then((list) =>
          Promise.all(list.map((server) => reachPlexServer(server)))
        )
      ]);
      if (!current()) return;
      users = homeUsers;
      servers = reached.sort(
        (left, right) =>
          PLEX_REACH_ORDER.indexOf(left.reach) - PLEX_REACH_ORDER.indexOf(right.reach) ||
          Number(right.owned) - Number(left.owned) ||
          left.name.localeCompare(right.name)
      );
      if (servers.length === 1 && servers[0].reach !== "offline") await pickServer(servers[0]);
      else await showServers();
    } catch (error) {
      if (current()) await showFailure(error);
    }
  };
  void run();
}
