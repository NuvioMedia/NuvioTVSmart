import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const watchServiceRefresh = require("../services/tizen/service-refresh-watch.cjs");

function waitFor(predicate, timeoutMs = 1500) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error("timeout"));
      setTimeout(tick, 20);
    };
    tick();
  });
}

test("the Tizen service watcher exits when its packaged service files change", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-watch-files-"));
  try {
    const file = path.join(root, "enginefs-service.cjs");
    fs.writeFileSync(file, "old");
    let exited = 0;
    const watcher = watchServiceRefresh({
      dir: root,
      intervalMs: 20,
      tizen: null,
      exit: () => {
        exited += 1;
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    fs.writeFileSync(file, "new");
    await waitFor(() => exited > 0);
    watcher.stop();
    assert.equal(exited, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the Tizen service watcher exits when the self-update service pointer changes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-watch-pointer-"));
  const privateDir = path.join(root, "private");
  const serviceDir = path.join(root, "service");
  fs.mkdirSync(privateDir);
  fs.mkdirSync(serviceDir);
  fs.writeFileSync(path.join(serviceDir, "enginefs-service.cjs"), "code");
  try {
    let exited = 0;
    const watcher = watchServiceRefresh({
      dir: serviceDir,
      intervalMs: 20,
      tizen: {
        filesystem: {
          toURI: () => `file://${privateDir}`
        }
      },
      exit: () => {
        exited += 1;
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    fs.writeFileSync(
      path.join(privateDir, "nuvio-services-1.6.1.json"),
      JSON.stringify({ version: "1.6.2", digest: "abc" })
    );
    await waitFor(() => exited > 0);
    watcher.stop();
    assert.equal(exited, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the Tizen service watcher follows the pointer in the folder given by the loader", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nuvio-watch-private-"));
  try {
    fs.writeFileSync(path.join(root, "nuvio-services-1.6.1.json"), "{}");
    const watcher = watchServiceRefresh({
      dir: path.join(root, "service"),
      tizen: { filesystem: {} },
      privateUri: `file://${root}`
    });
    watcher.stop();
    assert.match(watcher.fingerprint(), /nuvio-services-1\.6\.1\.json/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
