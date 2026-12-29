import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const renewalModule = require("../services/webos/src/devModeRenewal.js");
const {
  registerDevModeRenewalCommands
} = require("../services/webos/src/devModeRenewalService.js");

const TOKEN = "a".repeat(64);
const DAY = 24 * 60 * 60 * 1000;

function makeHttps(respond) {
  const requests = [];
  return {
    requests,
    request(options, callback) {
      const listeners = {};
      const req = {
        on(event, listener) {
          listeners[event] = listener;
          return req;
        },
        destroy() {},
        end() {
          requests.push(options);
          const outcome = respond(options, requests.length);
          if (outcome.error) {
            if (listeners.error) listeners.error(new Error(outcome.error));
            return;
          }
          const res = new EventEmitter();
          res.statusCode = outcome.statusCode ?? 200;
          res.resume = () => {};
          callback(res);
          if (outcome.body !== undefined) {
            res.emit("data", Buffer.from(outcome.body));
          }
          res.emit("end");
        }
      };
      return req;
    }
  };
}

function tempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-devmode-"));
  return {
    dir,
    tokenPath: path.join(dir, "devmode_enabled"),
    stateFile: path.join(dir, "renewal.json")
  };
}

function readState(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

test("session countdown and token validation match LG's format", () => {
  assert.equal(
    renewalModule.parseRemainingSeconds({ result: "success", errorMsg: "999:58:40" }),
    999 * 3600 + 58 * 60 + 40
  );
  assert.equal(renewalModule.parseRemainingSeconds({ result: "success", errorMsg: "bad" }), null);
  assert.equal(renewalModule.parseRemainingSeconds({ result: "failure" }), null);
  assert.equal(renewalModule.validToken(TOKEN), true);
  assert.equal(renewalModule.validToken(""), false);
  assert.equal(renewalModule.validToken(`${TOKEN} `), false);
  assert.equal(renewalModule.validToken("a/b"), false);
  assert.equal(renewalModule.validToken("a".repeat(4097)), false);
});

test("a healthy session only checks and never stores the token", async () => {
  const paths = tempPaths();
  fs.writeFileSync(paths.tokenPath, TOKEN);
  let now = 1_700_000_000_000;
  const https = makeHttps(() => ({
    body: JSON.stringify({ result: "success", errorMsg: "999:58:40" })
  }));
  const renewal = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https,
    now: () => now
  });
  const result = await renewal.run();
  assert.equal(result.status, "healthy");
  assert.equal(https.requests.length, 1);
  assert.equal(https.requests[0].method, "GET");
  assert.equal(https.requests[0].hostname, "developer.lge.com");
  assert.equal(https.requests[0].rejectUnauthorized, true);
  assert.match(https.requests[0].path, /^\/secure\/CheckDevModeSession\.dev\?sessionToken=/);
  assert.equal(fs.readFileSync(paths.stateFile, "utf8").includes(TOKEN), false);
  assert.equal(readState(paths.stateFile).nextAt, now + DAY);
});

test("a session close to expiry is reset and verified against a rising countdown", async () => {
  const paths = tempPaths();
  fs.writeFileSync(paths.tokenPath, TOKEN);
  const responses = [
    { body: JSON.stringify({ result: "success", errorMsg: "100:00:00" }) },
    { body: JSON.stringify({ result: "success" }) },
    { body: JSON.stringify({ result: "success", errorMsg: "999:00:00" }) }
  ];
  const https = makeHttps(() => responses.shift());
  const renewal = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https,
    now: () => 1_700_000_000_000
  });
  const result = await renewal.run();
  assert.equal(result.status, "renewed");
  assert.equal(https.requests.length, 3);
  assert.match(https.requests[0].path, /Check/);
  assert.match(https.requests[1].path, /Reset/);
  assert.match(https.requests[2].path, /Check/);
  assert.equal(readState(paths.stateFile).status, "renewed");
  assert.equal(readState(paths.stateFile).lastRenewedAt, 1_700_000_000_000);
});

test("a reset that does not increase the countdown retries later and stays unverified", async () => {
  const paths = tempPaths();
  fs.writeFileSync(paths.tokenPath, TOKEN);
  const responses = [
    { body: JSON.stringify({ result: "success", errorMsg: "100:00:00" }) },
    { body: JSON.stringify({ result: "success" }) },
    { body: JSON.stringify({ result: "success", errorMsg: "100:00:10" }) }
  ];
  const https = makeHttps(() => responses.shift());
  const now = 1_700_000_000_000;
  const renewal = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https,
    now: () => now
  });
  const result = await renewal.run();
  assert.equal(result.status, "unverified");
  assert.equal(result.failures, 1);
  assert.equal(result.nextAt, now + 15 * 60 * 1000);
  assert.equal(readState(paths.stateFile).status, "unverified");
});

test("network failures back off, cooldown suppresses duplicate calls, and session changes are respected", async () => {
  const paths = tempPaths();
  fs.writeFileSync(paths.tokenPath, TOKEN);
  let now = 1_700_000_000_000;
  let mode = "network";
  let tokenRewrite = false;
  const https = makeHttps(() => {
    if (mode === "network") return { error: "offline" };
    if (mode === "change") {
      if (!tokenRewrite) {
        tokenRewrite = true;
        fs.writeFileSync(paths.tokenPath, "b".repeat(64));
      }
      return { body: JSON.stringify({ result: "success", errorMsg: "100:00:00" }) };
    }
    return { body: JSON.stringify({ result: "success", errorMsg: "999:00:00" }) };
  });
  const renewal = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https,
    now: () => now
  });

  const failed = await renewal.run();
  assert.equal(failed.status, "retry");
  assert.equal(failed.failures, 1);
  assert.equal(https.requests.length, 1);

  const cooled = await renewal.run();
  assert.equal(cooled.status, "cooldown");
  assert.equal(https.requests.length, 1);

  now = failed.nextAt + 1;
  mode = "change";
  fs.writeFileSync(paths.tokenPath, TOKEN);
  const changed = await renewal.run();
  assert.equal(changed.status, "session-changed");
  assert.equal(https.requests.length, 2);
  assert.equal(
    https.requests.some((request) => request.path.includes("/Reset")),
    false
  );
});

test("missing, directory and expired sessions never call LG", async () => {
  const paths = tempPaths();
  const https = makeHttps(() => assert.fail("no request expected"));
  const renewal = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https
  });
  assert.equal((await renewal.run()).status, "unavailable");
  fs.mkdirSync(paths.tokenPath);
  assert.equal((await renewal.run()).status, "rooted");
  fs.rmdirSync(paths.tokenPath);
  fs.writeFileSync(paths.tokenPath, TOKEN);
  const expiredHttps = makeHttps(() => ({
    body: JSON.stringify({ result: "success", errorMsg: "0:00:00" })
  }));
  const expired = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https: expiredHttps,
    now: () => 1_700_000_000_000
  });
  const result = await expired.run();
  assert.equal(result.status, "expired");
  assert.equal(expiredHttps.requests.length, 1);
  assert.equal(https.requests.length, 0);
});

test("the service schedules and cancels its hourly activity and responds without the token", async () => {
  const handlers = {};
  const calls = [];
  const completed = [];
  const service = {
    register(name, handler) {
      handlers[name] = handler;
    },
    call(uri, payload, callback) {
      calls.push({ uri, payload });
      setImmediate(() => callback({ payload: { returnValue: true } }));
      return { cancel() {} };
    },
    activityManager: {
      complete(activity, options, callback) {
        completed.push({ activity, options });
        callback();
      }
    }
  };
  let enabled = true;
  const renewal = {
    isEnabled: () => enabled,
    run: async () => ({ status: "healthy", checkedAt: 10, nextAt: 20 }),
    setEnabled: (value) => {
      enabled = value;
    }
  };
  registerDevModeRenewalCommands(service, { renewal, appId: "space.nuvio.webos" });

  const responses = [];
  const answered = async (count) => {
    for (let tries = 0; responses.length < count && tries < 400; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  handlers.devModeRenewalConfigure({
    payload: { enabled: true },
    respond: (payload) => responses.push(payload)
  });
  await answered(1);
  assert.equal(calls[0].uri, "luna://com.palm.activitymanager/create");
  assert.equal(calls[0].payload.activity.name, "space.nuvio.webos.service.devmode-renewal");
  assert.equal(calls[0].payload.activity.type.persist, true);
  assert.equal(calls[0].payload.activity.schedule.interval, "1h");
  assert.equal(
    calls[0].payload.activity.callback.method,
    "luna://space.nuvio.webos.service/devModeRenewalTick"
  );
  assert.deepEqual(responses[0], { returnValue: true, enabled: true });

  handlers.devModeRenewalTick({
    activity: { id: 1 },
    respond: (payload) => responses.push(payload)
  });
  await answered(2);
  assert.equal(completed[0].options.restart, true);
  assert.equal(responses[1].returnValue, true);
  assert.equal(responses[1].status, "healthy");
  assert.equal(JSON.stringify(responses[1]).includes(TOKEN), false);

  handlers.devModeRenewalConfigure({
    payload: { enabled: false },
    respond: (payload) => responses.push(payload)
  });
  await answered(3);
  assert.equal(calls[1].uri, "luna://com.palm.activitymanager/cancel");
  assert.equal(calls[1].payload.activityName, "space.nuvio.webos.service.devmode-renewal");
  assert.deepEqual(responses[2], { returnValue: true, enabled: false });

  handlers.devModeRenewalConfigure({
    payload: { enabled: true },
    ls2Message: { applicationID: () => "other.app" },
    respond: (payload) => responses.push(payload)
  });
  assert.equal(responses[3].errorText, "caller-not-authorized");
});

test("an app launch checks inside the daily cooldown but never renews twice within 12 hours", async () => {
  const paths = tempPaths();
  fs.writeFileSync(paths.tokenPath, TOKEN);
  let now = 1_700_000_000_000;
  let remaining = "900:00:00";
  const https = makeHttps((options) => {
    if (/Reset/.test(options.path)) {
      remaining = "999:00:00";
      return { body: JSON.stringify({ result: "success" }) };
    }
    return { body: JSON.stringify({ result: "success", errorMsg: remaining }) };
  });
  const renewal = renewalModule.createRenewal({
    tokenPath: paths.tokenPath,
    stateFile: paths.stateFile,
    caList: [],
    https,
    now: () => now
  });
  // 900 h is under the 40-day window: renewed at once.
  assert.equal((await renewal.run(true)).status, "renewed");
  now += 2 * 60 * 60 * 1000;
  assert.equal((await renewal.run(true)).status, "cooldown");
  now += 11 * 60 * 60 * 1000;
  assert.equal((await renewal.run(true)).status, "healthy");
  assert.equal(readState(paths.stateFile).lastRenewedAt, 1_700_000_000_000);
  assert.equal((await renewal.run(false)).status, "cooldown");
});

test("a rejected activity leaves launch-time session checks enabled", async () => {
  let enabled = false;
  const commands = registerDevModeRenewalCommands(
    { register() {} },
    {
      renewal: {
        setEnabled(value) {
          enabled = value;
        },
        run() {
          return { status: enabled ? "healthy" : "disabled" };
        }
      },
      scheduleActivity: async () => ({ returnValue: false })
    }
  );
  assert.equal((await commands.configure(true)).returnValue, false);
  assert.equal((await commands.runOnce(true)).status, "healthy");
});
