import { mapWithConcurrency } from "../../core/network/mapWithConcurrency.js";
import { PLEX_ACCOUNT_URL, PLEX_CLIENTS_URL, plexMachineId, plexTvRequest } from "./plexClient.js";

export const PLEX_LINK_PAGE = "plex.tv/link";
const PINS_PATH = "/api/v2/pins";
const HOME_USERS_PATH = "/api/v2/home/users";
const MIN_PIN_SECONDS = 60;
const MAX_PROBES = 5;

const failed = () => new Error("servers_error_failed");
const isHttps = (uri) => /^https:/i.test(uri);

export async function startPlexPin() {
  const startedAt = Date.now();
  const reply = await plexTvRequest("POST", PLEX_ACCOUNT_URL, PINS_PATH);
  if (!reply?.id || !reply.code) throw failed();
  return {
    id: reply.id,
    code: reply.code,
    expiresAt: startedAt + Math.max(Number(reply.expiresIn) || 0, MIN_PIN_SECONDS) * 1000
  };
}

// The account token once the code is linked, null while it is not. plex.tv can answer a
// fresh code with 404 for a moment, which also counts as waiting.
export async function checkPlexPin(pin) {
  const reply = await plexTvRequest("GET", PLEX_ACCOUNT_URL, `${PINS_PATH}/${pin.id}`, {
    accepted: [404]
  });
  return reply?.authToken || null;
}

export async function plexAccount(token) {
  const reply = await plexTvRequest("GET", PLEX_ACCOUNT_URL, "/api/v2/user", { token });
  if (!reply?.id) throw failed();
  return { token, id: String(reply.id), uuid: reply.uuid, name: reply.title || reply.username };
}

// A connection as plex.tv lists it, plus the plain address of a home one: many routers refuse
// to resolve the *.plex.direct names of home addresses.
function serverAddresses(connection) {
  const local = Boolean(connection.local);
  const relay = Boolean(connection.relay);
  const addresses = [];
  if (/^https?:\/\//i.test(connection.uri || ""))
    addresses.push({ uri: connection.uri.replace(/\/+$/, ""), local, relay });
  if (local && !relay && connection.address && connection.port) {
    const host = connection.address.includes(":") ? `[${connection.address}]` : connection.address;
    addresses.push({ uri: `http://${host}:${connection.port}`, local, relay });
  }
  return addresses;
}

export async function plexServers(token) {
  const resources = await plexTvRequest("GET", PLEX_CLIENTS_URL, "/api/v2/resources", {
    token,
    query: { includeHttps: 1, includeRelay: 1, includeIPv6: 1 }
  });
  return (Array.isArray(resources) ? resources : [])
    .filter(
      (entry) =>
        String(entry.provides || "")
          .split(",")
          .some((role) => role.trim() === "server") &&
        entry.clientIdentifier &&
        (entry.accessToken || entry.owned)
    )
    .map((entry) => ({
      machineId: entry.clientIdentifier,
      name: entry.name || entry.clientIdentifier.slice(0, 8),
      owned: Boolean(entry.owned),
      token: entry.accessToken || token,
      addresses: (entry.connections || []).flatMap(serverAddresses),
      reach: "offline",
      address: null
    }));
}

const reachOf = (address) => (address.relay ? "relay" : address.local ? "local" : "remote");
export const PLEX_REACH_ORDER = ["local", "remote", "relay", "offline"];

// Keeps the best address that answers as this server: home network, then internet, then Plex
// Relay. Unencrypted addresses are only used on the home network.
export async function reachPlexServer(server, machineId = plexMachineId) {
  const candidates = server.addresses.filter((address) => isHttps(address.uri) || address.local);
  const answers = await mapWithConcurrency(candidates, MAX_PROBES, (address) =>
    machineId(address.uri).catch(() => null)
  );
  const best = candidates
    .filter((_, index) => answers[index] === server.machineId)
    .sort(
      (left, right) =>
        PLEX_REACH_ORDER.indexOf(reachOf(left)) - PLEX_REACH_ORDER.indexOf(reachOf(right)) ||
        Number(isHttps(right.uri)) - Number(isHttps(left.uri))
    )[0];
  return best ? { ...server, reach: reachOf(best), address: best.uri } : server;
}

// The account's Plex Home users; just the account itself when it has no Plex Home.
export async function plexHomeUsers(account) {
  const reply = await plexTvRequest("GET", PLEX_CLIENTS_URL, HOME_USERS_PATH, {
    token: account.token,
    accepted: [400, 404]
  });
  const users = (reply?.users || [])
    .filter((user) => user.uuid)
    .map((user) => ({
      id: String(user.id),
      uuid: user.uuid,
      name: user.title || user.username || "",
      hasPin: Boolean(user.protected),
      admin: Boolean(user.admin),
      restricted: Boolean(user.restricted)
    }));
  return users.length ? users : [{ ...account, hasPin: false, admin: true, restricted: false }];
}

// The user's own account, or null when the PIN is wrong.
export async function switchPlexUser(account, user, pin = "") {
  if (user.uuid === account.uuid && !user.hasPin) return account;
  const reply = await plexTvRequest(
    "POST",
    PLEX_CLIENTS_URL,
    `${HOME_USERS_PATH}/${encodeURIComponent(user.uuid)}/switch`,
    { token: account.token, query: { pin: pin || null }, accepted: [403, 422] }
  );
  if (!reply) return null;
  if (!reply.authToken) throw failed();
  return { token: reply.authToken, id: user.id, uuid: user.uuid, name: user.name };
}

// The server as this Plex Home user sees it, with that user's own token.
export async function plexServerFor(user, owner, server) {
  if (user.uuid === owner.uuid) return server;
  const own = (await plexServers(user.token)).find((entry) => entry.machineId === server.machineId);
  if (!own) throw new Error("servers_error_forbidden");
  return { ...own, reach: server.reach, address: server.address };
}
