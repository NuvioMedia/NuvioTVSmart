import assert from "node:assert/strict";
import { createRequire } from "node:module";
import os from "node:os";
import test from "node:test";

const require = createRequire(import.meta.url);
const lanAddress = require("../services/lan-address.cjs");
const ipv4 = (address, internal = false) => ({ address, family: "IPv4", internal });

test("the phone page address skips link-local interfaces", (t) => {
  let interfaces = {
    lo: [ipv4("127.0.0.1", true)],
    eth1: [ipv4("169.254.10.20")],
    wlan0: [{ address: "fe80::1", family: "IPv6", internal: false }, ipv4("192.168.1.20")]
  };
  t.mock.method(os, "networkInterfaces", () => interfaces);
  assert.equal(lanAddress(), "192.168.1.20");
  interfaces = { eth1: interfaces.eth1 };
  assert.equal(lanAddress(), "");
});
