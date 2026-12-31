import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const services = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../services");
const patchCharsets = require("../services/tizen/runtime/runtime-charset-patch.cjs");
// The same kind of line in windows-1251 and GBK, as many addons still serve them.
const SUBTITLES = {
  "/ru.srt": [
    "cff0e8e2e5f22c20eae0ea20e4e5ebe03f20c2f1e520f5eef0eef8ee2e",
    "Привет, как дела? Все хорошо."
  ],
  "/zh.srt": ["c4e3bac3a3acd5e2cac7d2bbb8f6b2e2cad4d7d6c4bba1a3", "你好，这是一个测试字幕。"]
};
const BOOT = {
  tizen: `const file=${JSON.stringify(path.join(services, "tizen/runtime/media-http.cjs"))};
const {buildTizenMediaRuntimeSource}=require(${JSON.stringify(path.join(services, "tizen/runtime/tizen-media-runtime-patch.cjs"))});
const Module=require("module");const runtime=new Module(file,module);runtime.filename=file;
runtime._compile(buildTizenMediaRuntimeSource(require("fs").readFileSync(file,"utf8"),file),file);`,
  webos: `require(${JSON.stringify(path.join(services, "webos/src/serverHost.js"))})
.bootLocalRuntime(${JSON.stringify(path.join(services, "webos/runtime/media-http.cjs"))});`
};

const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

function srt(hex) {
  const cues = [];
  for (let index = 1; index < 9; index += 1) {
    cues.push(
      Buffer.from(`${index}\n00:00:0${index},000 --> 00:00:0${index},900\n`),
      Buffer.from(hex, "hex"),
      Buffer.from("\n\n")
    );
  }
  return Buffer.concat(cues);
}

for (const platform of ["tizen", "webos"]) {
  test(`${platform}: the media runtime converts subtitles and reports its cache`, async (t) => {
    const temp = mkdtempSync(path.join(os.tmpdir(), "nuvio-runtime-"));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const origin = http.createServer((req, res) => res.end(srt(SUBTITLES[req.url][0])));
    const originPort = await listen(origin);
    t.after(() => origin.close());
    const probe = net.createServer();
    const port = await listen(probe);
    await new Promise((resolve) => probe.close(resolve));

    const child = spawn(process.execPath, ["-e", BOOT[platform]], {
      env: {
        ...process.env,
        APP_PATH: temp,
        TMPDIR: temp,
        TEMP: temp,
        PORT: String(port),
        NO_CORS: "1",
        NO_HTTPS_SERVER: "1",
        HLS_V2_DISABLED: "1",
        CASTING_DISABLED: "1",
        LOCAL_ADDON_DISABLED: "1"
      }
    });
    t.after(() => child.kill("SIGKILL"));
    const base = await new Promise((resolve, reject) => {
      let output = "";
      const read = (chunk) => {
        output += chunk;
        const started = /EngineFS server started at (http:\/\/[^\s]+)/.exec(output);
        if (started) resolve(started[1]);
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("exit", () => reject(new Error(output.slice(-2000))));
    });

    for (const [file, [, expected]] of Object.entries(SUBTITLES)) {
      const source = encodeURIComponent(`http://127.0.0.1:${originPort}${file}`);
      const response = await fetch(`${base}/subtitles.vtt?from=${source}`);
      assert.equal(response.status, 200, file);
      assert.ok((await response.text()).includes(expected), file);
    }

    const torrent = path.join(temp, "a".repeat(40));
    mkdirSync(torrent);
    writeFileSync(path.join(torrent, "0"), "12345");
    const status = await (await fetch(`${base}/nuvio-cache/status`)).json();
    assert.equal(status.usedBytes, 5);
    const cleared = await (await fetch(`${base}/nuvio-cache/clear`)).json();
    assert.deepEqual(cleared, { cleared: true, reclaimedBytes: 5 });
  });
}

test("the charset fix leaves healthy and restored files alone", () => {
  for (const code of ['x="plain"', 'x="€ 你好 \u00a0"']) assert.equal(patchCharsets(code), code);
  assert.equal(patchCharsets('x="ä½\u00a0å¥½ â‚¬"'), 'x="你好 €"');
  assert.equal(patchCharsets('x="ä½ å¥½"'), 'x="你好"');
});
