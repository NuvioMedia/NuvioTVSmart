const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { createTorrents } = require("../services/vidaa/torrents.cjs");
const { createService } = require("../services/vidaa/service.cjs");

function pieceRequestPeer(content) {
  function frame(type, body = Buffer.alloc(0)) {
    const header = Buffer.alloc(5);
    header.writeUInt32BE(body.length + 1);
    header[4] = type;
    return Buffer.concat([header, body]);
  }
  return net.createServer((socket) => {
    socket.on("error", () => {});
    let handshake = true,
      data = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (handshake) {
        if (data.length < 68) return;
        socket.write(
          Buffer.concat([
            data.subarray(0, 20),
            Buffer.alloc(8),
            data.subarray(28, 48),
            Buffer.alloc(20, 65)
          ])
        );
        socket.write(frame(5, Buffer.from([128])));
        socket.write(frame(1));
        handshake = false;
        data = data.subarray(68);
      }
      while (data.length >= 4 && data.length >= 4 + data.readUInt32BE(0)) {
        const length = data.readUInt32BE(0);
        const packet = data.subarray(4, length + 4);
        data = data.subarray(length + 4);
        if (packet[0] === 6) {
          const start = packet.readUInt32BE(5);
          const size = packet.readUInt32BE(9);
          socket.write(
            frame(7, Buffer.concat([packet.subarray(1, 9), content.subarray(start, start + size)]))
          );
        }
      }
    });
  });
}
test(
  "VIDAA EngineFS streams a local piece, handles ranges and closes the session without public trackers",
  { timeout: 15000 },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-engine-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const { stageEngine } = await import("./vidaa-engine.mjs");
    await stageEngine(path.resolve(__dirname, "..") + "/", dir);
    const bytes = Buffer.from("Nuvio local media test");
    const digest = (b) => crypto.createHash("sha1").update(b).digest();
    const info = Buffer.concat([
      Buffer.from(
        "d6:lengthi" + bytes.length + "e4:name8:test.mkv12:piece lengthi16384e6:pieces20:"
      ),
      digest(bytes),
      Buffer.from("e")
    ]);
    const metainfo = Buffer.concat([Buffer.from("d4:info"), info, Buffer.from("e")]);
    const infoHash = digest(info).toString("hex");
    const peer = pieceRequestPeer(bytes);
    await new Promise((resolve) => peer.listen(0, "127.0.0.1", resolve));
    t.after(() => {
      peer.close();
    });
    const engine = createTorrents({ directory: dir, metainfo, fixturePort: peer.address().port });
    const server = createService(dir, {
      companion: {
        handle: async (req, res, origin, types, rangeOf) => engine.serve(req, res, types, rangeOf),
        close: engine.stop
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => {
      engine.stop();
      server.close();
      server.closeAllConnections();
    });
    const origin = "http://127.0.0.1:" + server.address().port;
    const { files } = await engine.action("torrentOpen", { infoHash, settings: { upload: false } });
    assert.equal(files[0].size, bytes.length);
    const { url } = engine.action("torrentStream", { infoHash, fileIndex: 0 }, origin);
    const partial = await fetch(url, {
      headers: { Range: "bytes=6-10" },
      signal: AbortSignal.timeout(6000)
    });
    assert.equal(partial.status, 206);
    assert.equal(await partial.text(), "local");
    assert.equal(
      (await fetch(url, { method: "HEAD" })).headers.get("content-length"),
      String(bytes.length)
    );
    assert.equal((await fetch(url, { headers: { Range: "bytes=1000-" } })).status, 416);
    engine.action("torrentStop", { infoHash });
    assert.equal(engine.action("torrentStats", {}).running, false);
    assert.equal((await fetch(url)).status, 404);
  }
);
test(
  "VIDAA torrent engine runs outside the service's small heap limit",
  { timeout: 15000 },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-torrent-heap-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const { stageEngine } = await import("./vidaa-engine.mjs");
    await stageEngine(path.resolve(__dirname, "..") + "/", dir);
    const script = `
    const { createTorrents } = require(process.argv[1]);
    const engine = createTorrents({ directory: process.argv[2] });
    engine.action("torrentOpen", {
      infoHash: "0123456789abcdef0123456789abcdef01234567",
      magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A1337",
      settings: { profile: 1 }
    }).then(() => process.exit(3), () => process.exit(4));
    setTimeout(() => {
      const running = engine.action("torrentStats", {}).running;
      engine.stop();
      process.exit(running ? 0 : 5);
    }, 2000);
  `;
    const code = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--max-old-space-size=9",
          "-e",
          script,
          path.join(__dirname, "../services/vidaa/torrents.cjs"),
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
