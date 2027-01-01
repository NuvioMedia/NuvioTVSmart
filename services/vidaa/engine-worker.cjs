"use strict";
const { engine } = require("./engine.cjs");
const streams = new Map();
const send = (message) => {
  if (process.connected) process.send(message);
};
process.on("disconnect", () => process.exit(0));

process.once("message", ({ hash, profile, upload, trackers, metainfo, fixturePort }) => {
  const connections = [16, 28, 40][profile] || 28;
  const options = {
    dht: false,
    tracker: false,
    virtual: true,
    connections,
    uploads: upload ? 3 : 0,
    handshakeTimeout: 20000,
    timeout: 4000,
    buffer: 8 * 1024 * 1024,
    circularBuffer: { type: "memory", size: 32 * 1024 * 1024 },
    peerSearch: metainfo
      ? null
      : {
          min: 8,
          max: connections,
          sources: [...trackers.map((t) => "tracker:" + t), "dht:" + hash]
        }
  };
  // Test metadata can only enter through the configuration supplied by the Node host.
  if (metainfo) options.torrent = Buffer.from(metainfo);
  engine.on("engine-error", (infoHash, error) =>
    send({ kind: "error", message: String(error?.message || error || "") })
  );
  engine.create(hash, options, (error, source) => {
    if (error) return send({ kind: "error", message: String(error?.message || error || "") });
    if (metainfo && fixturePort) source.connect("127.0.0.1:" + fixturePort);
    const files = source.files.map((file, index) => ({
      index,
      path: file.path || file.name,
      size: file.length
    }));
    send({ kind: "ready", files });
    const timer = setInterval(() => {
      const s = engine.stats(hash, 0);
      if (s)
        send({
          kind: "stats",
          verified: s.downloaded,
          downloadRate: s.downloadSpeed,
          uploadRate: s.uploadSpeed,
          peers: s.peers,
          knownPeers: s.unique,
          seeds: s.seeds
        });
    }, 1000);
    timer.unref();
    process.on("message", ({ kind, id, index, start, end }) => {
      if (kind === "close") {
        streams.get(id)?.destroy();
        streams.delete(id);
        return;
      }
      if (kind === "next") {
        streams.get(id)?.resume();
        return;
      }
      if (kind !== "read") return;
      const input = source.files[index].createReadStream({ start, end });
      streams.set(id, input);
      input.on("data", (chunk) => {
        input.pause();
        send({ kind: "data", id, chunk });
      });
      input.once("error", () => {
        streams.delete(id);
        send({ kind: "failed", id });
      });
      input.once("end", () => {
        streams.delete(id);
        send({ kind: "end", id });
      });
    });
  });
});
