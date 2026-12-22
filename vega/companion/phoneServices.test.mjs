import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCompanion } from "../../scripts/vega-companion.mjs";

const { outputFiles } = await buildCompanion({ write: false, format: "esm" });
const { handleCompanionRequest, setNativeBridge } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

// The native side of vega/engine/local: one listener per port, 8122 already taken.
const ports = new Map();
const pending = [];
const answers = new Map();
let closed = 0;
let next = 0;
const operations = {
  listen({ port }) {
    if (port === 8122) return { error: "in use", code: "EADDRINUSE" };
    ports.set(port, `s${port}`);
    return { id: `s${port}` };
  },
  close({ id }) {
    closed += 1;
    ports.delete(Number(id.slice(1)));
    return { closed: true };
  },
  poll: () => ({ requests: pending.splice(0) }),
  respond({ id, status, headers, body }) {
    answers.get(id)({ status, headers, body: Buffer.from(body, "base64") });
    return { sent: true };
  },
  addresses: () => ({
    addresses: [
      { name: "lo", address: "127.0.0.1", family: "IPv4", internal: true },
      { name: "wlan0", address: "192.168.1.20", family: "IPv4", internal: false }
    ]
  }),
  usenet: (options) => ({ url: `http://127.0.0.1:1/t?${options.memoryMiB}` })
};
setNativeBridge((operation, data) => JSON.stringify(operations[operation](JSON.parse(data))));

function phone(port, url, { method = "GET", headers = {}, body = "" } = {}) {
  const id = String((next += 1));
  const bytes = Buffer.from(body);
  return new Promise((resolve) => {
    answers.set(id, resolve);
    pending.push({
      id,
      server: ports.get(port),
      method,
      url,
      headers: { host: `tv:${port}`, "content-length": String(bytes.length), ...headers },
      body: bytes.toString("base64")
    });
  });
}
const service = async (route, payload) => {
  const { status, json } = await handleCompanionRequest("phoneService", { route, payload });
  return { status, ...json };
};
const token = "a".repeat(64);

test("a phone page of the other TVs opens, asks the app and closes on Vega", async () => {
  const html = "<html><head></head><body>page</body></html>";
  const session = await service("/phone-config", { action: "start", token, html });
  assert.deepEqual(
    [session.status, session.port, session.address],
    [200, 8123, "192.168.1.20"],
    "the busy port is skipped"
  );
  const page = await phone(8123, `/${token}/`);
  assert.equal(page.status, 200);
  assert.match(page.body.toString(), /page/);
  assert.match(page.headers["Content-Security-Policy"], /default-src 'none'/);
  assert.equal((await phone(8123, "/guess/")).status, 404);

  const call = phone(8123, `/${token}/api/settings`, { method: "POST", body: '{"a":"è"}' });
  let requests = [];
  while (!requests.length) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    ({ requests } = await service("/phone-config", { action: "read", token }));
  }
  assert.deepEqual(
    [requests[0].method, requests[0].path, requests[0].body],
    ["POST", "/api/settings", '{"a":"è"}']
  );
  const answer = { action: "respond", token, id: requests[0].id, status: 200, body: '{"ok":1}' };
  assert.equal((await service("/phone-config", answer)).returnValue, true);
  assert.equal((await call).body.toString(), '{"ok":1}');

  assert.equal((await service("/phone-config", { action: "stop", token })).returnValue, true);
  assert.equal(closed, 1);
  assert.equal((await service("/phone-config", { action: "read", token })).status, 410);
});

test("a font sent from the phone reaches the app byte for byte", async () => {
  await service("/font-upload", { action: "start", token, labels: {} });
  const font = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.from([...Array(5000).keys()])]);
  const upload = (body, name) =>
    phone(8112, `/${token}/api/font`, { method: "POST", headers: { "x-file-name": name }, body });
  assert.equal((await upload("not a font at all", "x.ttf")).status, 400);
  assert.equal((await upload(font, "Mio%20Font.ttf")).status, 200);
  const state = await service("/font-upload", { action: "read", token, revision: 0 });
  assert.equal(state.name, "Mio Font.ttf");
  assert.deepEqual(Buffer.from(state.data, "base64"), font);
  await service("/font-upload", { action: "stop", token });
});

test("the poster pattern page saves and unknown requests are refused", async () => {
  await service("/poster-config", { action: "start", token, pattern: "", labels: {} });
  const pattern = "https://posters.example/{imdb_id}.jpg";
  const saved = await phone(8092, `/${token}/api/pattern`, {
    method: "POST",
    body: JSON.stringify({ pattern })
  });
  assert.equal(saved.status, 200);
  assert.equal((await service("/poster-config", { action: "read", token })).pattern, pattern);
  await service("/poster-config", { action: "stop", token });
  assert.equal((await service("/poster-config", { action: "respond", token })).status, 400);
  assert.equal((await service("/other", { action: "start" })).status, 404);
});

test("the media service starts with the requested memory", async () => {
  const answer = await handleCompanionRequest("mediaService", { memoryMiB: 96 });
  assert.equal(answer.url, "http://127.0.0.1:1/t?96");
});
