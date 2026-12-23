import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";

const storage = new Map();
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => [...storage.keys()][index] ?? null,
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key))
};

const { AuthManager } = await import("../../core/auth/authManager.js");
const { AuthState } = await import("../../core/auth/authState.js");
const { SessionStore } = await import("../../core/storage/sessionStore.js");
const { ServerConfigurationStore } = await import("../local/serverConfigurationStore.js");
const { MembershipCheckoutRepository } = await import("./membershipCheckoutRepository.js");

const originalFetch = globalThis.fetch;
const originalGetActive = ServerConfigurationStore.getActive;
const plain = { url: "https://nuvio.tv/support", reference: null };
const checkout = (letter, reference = "1248") => ({
  code: letter.repeat(43),
  reference,
  expiresIn: 60
});
const settle = async () => {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
};

let requests;
let reply;
let links;
let stop;

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  requests = [];
  links = [];
  reply = () => checkout("a");
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    const body = reply();
    if (body instanceof Error) throw body;
    return { ok: body !== null, json: async () => body };
  };
  AuthManager.refreshSessionIfNeeded = async () => true;
  ServerConfigurationStore.getActive = () => ({ isCustom: false });
  SessionStore.accessToken = "token";
  AuthManager.state = AuthState.AUTHENTICATED;
  stop = null;
});

afterEach(() => {
  stop?.();
  mock.timers.reset();
  globalThis.fetch = originalFetch;
  ServerConfigurationStore.getActive = originalGetActive;
});

const watch = async () => {
  stop = MembershipCheckoutRepository.watchLinks((link) => links.push(link));
  await settle();
};

test("a signed-in account gets its own link, renewed before it expires", async () => {
  await watch();
  assert.equal(requests[0].url, "https://nuvio.tv/api/supporter/tv-checkout");
  assert.equal(requests[0].init.method, "POST");
  assert.equal(requests[0].init.headers.Authorization, "Bearer token");
  assert.deepEqual(links, [
    null,
    { url: `https://nuvio.tv/support/tv#${"a".repeat(43)}`, reference: "1248" }
  ]);
  reply = () => checkout("b", "9001");
  mock.timers.tick(53999);
  assert.equal(requests.length, 1);
  mock.timers.tick(1);
  assert.equal(links.at(-1), null);
  await settle();
  assert.equal(links.at(-1).reference, "9001");
});

test("without a usable checkout the plain support page is shown", async () => {
  for (const body of [
    null,
    new TypeError("Failed to fetch"),
    { ...checkout("a"), code: "short" },
    { ...checkout("a"), reference: "12" },
    { ...checkout("a"), expiresIn: 600 }
  ]) {
    reply = () => body;
    links = [];
    await watch();
    assert.deepEqual(links, [null, plain]);
    stop();
  }
});

test("a signed-out viewer or a custom server never calls the official API", async () => {
  AuthManager.state = AuthState.SIGNED_OUT;
  await watch();
  stop();
  AuthManager.state = AuthState.AUTHENTICATED;
  ServerConfigurationStore.getActive = () => ({ isCustom: true });
  await watch();
  assert.equal(requests.length, 0);
  assert.deepEqual(links, [null, plain, null, plain]);
});

test("loading waits, an account change drops the old link and stopping ends the renewal", async () => {
  AuthManager.state = AuthState.LOADING;
  await watch();
  assert.deepEqual(links, [null]);
  AuthManager.setState(AuthState.AUTHENTICATED);
  await settle();
  assert.equal(links.at(-1).reference, "1248");
  AuthManager.setState(AuthState.SIGNED_OUT);
  await settle();
  assert.deepEqual(links.at(-1), plain);
  AuthManager.setState(AuthState.AUTHENTICATED);
  await settle();
  const count = requests.length;
  stop();
  mock.timers.tick(120000);
  await settle();
  assert.equal(requests.length, count);
});
