const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createUsenet } = require("../services/vidaa/usenet.cjs");

const PART = 100000;
const NAME = "Nuvio.Test.2026.mkv";

function listen(server, t) {
  t.after(() => server.close());
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server.address().port))
  );
}
function yenc(content, part, total) {
  const begin = part * PART;
  const chunk = content.subarray(begin, begin + PART);
  const out = [];
  let column = 0;
  for (const byte of chunk) {
    const value = (byte + 42) & 255;
    if (column === 0 && value === 46) out.push(46);
    if ([0, 10, 13, 61].includes(value)) {
      out.push(61, (value + 64) & 255);
      column += 2;
    } else {
      out.push(value);
      column++;
    }
    if (column >= 128) {
      out.push(13, 10);
      column = 0;
    }
  }
  return Buffer.concat([
    Buffer.from(
      `=ybegin part=${part + 1} total=${total} line=128 size=${content.length} name=${NAME}\r\n` +
        `=ypart begin=${begin + 1} end=${begin + chunk.length}\r\n`
    ),
    Buffer.from(out),
    Buffer.from(`\r\n=yend size=${chunk.length} part=${part + 1}\r\n.\r\n`)
  ]);
}
function newsServer(articles) {
  return net.createServer((socket) => {
    socket.on("error", () => {});
    socket.write("200 ready\r\n");
    let buffer = "";
    socket.on("data", (data) => {
      buffer += data.toString("latin1");
      const lines = buffer.split("\r\n");
      buffer = lines.pop();
      for (const line of lines) {
        const [command, argument = ""] = line.trim().split(/\s+/);
        const id = argument.replace(/[<>]/g, "");
        const kind = command.toUpperCase();
        if (kind === "AUTHINFO")
          socket.write(
            argument.toUpperCase() === "USER" ? "381 password\r\n" : "281 authenticated\r\n"
          );
        else if (kind === "GROUP") socket.write("211 1 1 1 " + argument + "\r\n");
        else if (kind === "QUIT") socket.end("205 bye\r\n");
        else if (!articles.has(id)) socket.write("430 missing\r\n");
        else if (kind === "STAT") socket.write(`223 0 <${id}>\r\n`);
        else if (kind === "HEAD") socket.write(`221 0 <${id}>\r\nSubject: test\r\n.\r\n`);
        else if (kind === "ARTICLE") {
          socket.write(`220 0 <${id}>\r\nSubject: test\r\n\r\n`);
          socket.write(articles.get(id));
        } else {
          socket.write(`222 0 <${id}>\r\n`);
          socket.write(articles.get(id));
        }
      }
    });
  });
}
test(
  "VIDAA Usenet plays an NZB through its private local address",
  { timeout: 30000 },
  async (t) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-usenet-"));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const { stageEngine } = await import("./vidaa-engine.mjs");
    await stageEngine(path.resolve(__dirname, "..") + "/", directory);

    const content = Buffer.from(
      Array.from({ length: 450000 }, (_, i) => (i * 31 + (i >> 8)) & 255)
    );
    const total = Math.ceil(content.length / PART);
    const articles = new Map(
      Array.from({ length: total }, (_, i) => [`part${i + 1}@nuvio.test`, yenc(content, i, total)])
    );
    const newsPort = await listen(newsServer(articles), t);
    const nzb =
      '<?xml version="1.0" encoding="UTF-8"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">' +
      `<file poster="a@nuvio.test" date="1798500000" subject="&quot;${NAME}&quot; yEnc (1/${total})">` +
      "<groups><group>alt.binaries.test</group></groups><segments>" +
      [...articles]
        .map(([id, body], i) => `<segment bytes="${body.length}" number="${i + 1}">${id}</segment>`)
        .join("") +
      "</segments></file></nzb>";
    const nzbPort = await listen(
      http.createServer((_req, res) =>
        res.writeHead(200, { "Content-Type": "application/x-nzb" }).end(nzb)
      ),
      t
    );

    const origin = "http://127.0.0.1:8810";
    const usenet = createUsenet({ directory });
    t.after(() => usenet.stop());
    const base = await usenet.start(origin);
    assert.equal(await usenet.start(origin), base);
    assert.equal((await fetch(new URL("/nzb/provider-stats", base))).status, 404);

    const created = await fetch(base + "/nzb/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        servers: [`nntp://user:pass@127.0.0.1:${newsPort}/4`],
        nzbUrl: `http://127.0.0.1:${nzbPort}/test.nzb`
      })
    });
    assert.equal(created.status, 200);
    assert.equal(created.headers.get("access-control-allow-origin"), origin);
    const { key } = await created.json();
    const url = base + "/nzb/stream?key=" + encodeURIComponent(key);
    assert.equal(usenet.owns(new URL(url)), true);
    assert.equal(usenet.owns(new URL("http://127.0.0.1:9009/service")), false);
    const range = await fetch(url, { headers: { Range: "bytes=199990-200009" } });
    assert.equal(range.status, 206);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), content.subarray(199990, 200010));
    const { providers } = await (await fetch(base + "/nzb/provider-live")).json();
    assert.ok(providers[0].articles > 0);
    assert.equal((await (await fetch(base + "/nzb/provider-tune/status")).json()).running, false);
    usenet.stop();
    await assert.rejects(fetch(base + "/nzb/provider-stats"));
  }
);
test(
  "VIDAA Usenet engine runs outside the service's small heap limit",
  { timeout: 20000 },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-usenet-heap-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const { stageEngine } = await import("./vidaa-engine.mjs");
    await stageEngine(path.resolve(__dirname, "..") + "/", dir);
    const script = `
    const { createUsenet } = require(process.argv[1]);
    const usenet = createUsenet({ directory: process.argv[2] });
    usenet.start("http://127.0.0.1:8810").then(
      (url) => {
        const ok = /^http:\\/\\/127\\.0\\.0\\.1:\\d+\\/[0-9a-f]{64}$/.test(url);
        usenet.stop();
        process.exit(ok ? 0 : 3);
      },
      () => process.exit(4)
    );
    setTimeout(() => process.exit(5), 15000);
  `;
    const code = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--max-old-space-size=9",
          "-e",
          script,
          path.join(__dirname, "../services/vidaa/usenet.cjs"),
          dir
        ],
        { stdio: "ignore" }
      );
      child.once("error", reject);
      child.once("exit", resolve);
    });
    assert.equal(code, 0);
  }
);
