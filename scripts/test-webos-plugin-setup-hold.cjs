const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("the webOS plugin service stays up while a phone setup page is polled (#2212)", () => {
  const server = Object.assign(new EventEmitter(), { listening: true });
  const activities = [];
  const completed = [];
  let refuse = true;
  let timer = null;
  function Service() {
    this.register = () => {};
    this.activityManager = {
      create(name, callback) {
        activities.push(name);
        callback(refuse ? { returnValue: false } : { activityId: activities.length });
      },
      complete: (activity) => completed.push(activity.activityId)
    };
  }
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../services/webos/plugin/src/index.js"), "utf8"),
    {
      require: (name) =>
        name === "webos-service" ? Service : { createPluginHttpServer: () => server },
      console,
      setTimeout: (callback) => (timer = callback),
      clearTimeout: () => (timer = null)
    }
  );
  const poll = (url) => server.emit("request", { url });

  poll("/fetch");
  assert.equal(activities.length, 0, "plugin requests keep the normal lifetime");
  poll("/poster-config");
  refuse = false;
  poll("/phone-config");
  poll("/font-upload");
  poll("/poster-config");
  assert.equal(activities.length, 2, "one retry after a refusal, then a single activity");
  assert.deepEqual(completed, []);
  timer();
  assert.deepEqual(completed, [2], "released once polling stops");
  poll("/poster-config");
  assert.equal(activities.length, 3, "a new session holds the service again");
});
