import assert from "node:assert/strict";
import dns from "node:dns";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import parser from "../services/tizen/runtime/embedded-text-subtitle-parser.cjs";
import createSource from "../services/tizen/runtime/mkv-source.cjs";
import { handler, range } from "../services/tizen/runtime/mkv-stream.cjs";

const { matroska } = parser;
const url = "https://media.example.org/stream.mkv";
const trackNumbers = Array.from({ length: 46 }, (_, i) => i + 12);

// Use fixed-width element sizes and seek offsets so the index can be written last.
function bytes(n, width = Math.max(1, Math.ceil(Math.log2(n + 1) / 8))) {
  const b = Buffer.alloc(width);
  b.writeUIntBE(n, 0, width);
  return b;
}
function tag(id, ...parts) {
  const payload = Buffer.concat(
    parts.map((p) => (typeof p === "number" ? bytes(p) : Buffer.from(p)))
  );
  return Buffer.concat([bytes(id), bytes(0x200000 + payload.length, 3), payload]);
}

function fixture(fault = "") {
  const seek = (pos) =>
    tag(0x114d9b74, tag(0x4dbb, tag(0x53ab, 0x1c53bb6b), tag(0x53ac, bytes(pos, 4))));
  const info = tag(0x1549a966, tag(0x2ad7b1, 1000000));
  const audio = Array.from({ length: 10 }, (_, i) => i + 2);
  const track = (n, type, codec) =>
    tag(
      0xae,
      tag(0xd7, n),
      tag(0x73c5, n),
      tag(0x83, type),
      tag(0x86, codec),
      ...(fault === "compressed" && n === 12 ? [tag(0x6d80)] : [])
    );
  const textCodec = fault === "bitmap" ? "S_HDMV/PGS" : "S_TEXT/UTF8";
  const tracks = tag(
    0x1654ae6b,
    track(1, 1, "V_MPEGH/ISO/HEVC"),
    ...audio.map((n) => track(n, 2, "A_EAC3")),
    ...trackNumbers.map((n) => track(fault === "duplicate" && n === 12 ? 2 : n, 17, textCodec))
  );
  const offsets = [];
  const cues = [];
  const payloads = [];
  let pos = seek(0).length + info.length + tracks.length;
  const clusters = [0, 1, 2, 3].map((i) => {
    const time = i * (fault === "sparse" ? 30000 : 2000);
    offsets.push(pos);
    const timestamp = tag(0xe7, time);
    let relative = timestamp.length;
    function index(n) {
      if (fault === "unindexed" && n === 12) return;
      const offset = fault === "offset" && n === 1 ? 0 : pos;
      const target = [tag(0xf7, n), tag(0xf1, offset), tag(0xf0, relative), tag(0xb2, 1800)];
      cues.push(tag(0xbb, tag(0xb3, time), tag(0xb7, ...target)));
    }
    index(1);
    const frames = Buffer.concat(
      [1, ...audio].map((n) =>
        tag(0xa3, [128 + n, 0, 0, 128], Buffer.alloc(n === 1 ? 70000 : 16, n + i))
      )
    );
    payloads.push(frames);
    relative += frames.length;
    const active = fault === "sparse" ? trackNumbers.slice(i * 12, i * 12 + 12) : trackNumbers;
    const blocks = active.map((n) => {
      index(n);
      const group = tag(0xa0, tag(0xa1, [128 + n, 0, 0, 0], "Subtitle " + n), tag(0x9b, 1800));
      relative += group.length;
      return group;
    });
    const cluster = tag(0x1f43b675, timestamp, frames, ...blocks);
    pos += cluster.length;
    return cluster;
  });
  const title = (n) =>
    tag(0x7373, tag(0x63c0, tag(0x63c5, n)), tag(0x67c8, tag(0x4487, "Title " + n)));
  const tail = [tag(0x1c53bb6b, ...cues), tag(0x1254c367, title(12), title(2))];
  const segment = tag(0x18538067, seek(pos), info, tracks, ...clusters, ...tail);
  const file = Buffer.concat([tag(0x1a45dfa3), segment]);
  const { segmentDataStart } = matroska.parseHeader(file, file.length);
  return { file, payloads, starts: offsets.map((offset) => offset + segmentDataStart) };
}

const sample = fixture();
function reader(file, beforeRead = () => {}) {
  return {
    ...matroska,
    async requestRange(source, start, end, limit, redirects, context) {
      assert.equal(source, url);
      assert.equal(context.strictMkvRange, true);
      assert.equal(redirects, 0);
      assert.equal(limit, end - start + 1);
      await beforeRead(start, context);
      const buffer = Buffer.from(file.subarray(start, end + 1));
      return { statusCode: 206, buffer, totalSize: file.length };
    }
  };
}

async function listen(t, callback) {
  const server = createServer(callback);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return "http://127.0.0.1:" + server.address().port;
}

async function serve(t, upstream) {
  const service = handler(upstream);
  t.after(() => service.close());
  const base = await listen(t, (req, res) => service.handle(req, res, { pathname: req.url }));
  const request = (path, options) => fetch(base + path, options);
  const open = (source = url, headers = {}, signal) =>
    request("/mkv/open", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ url: source, trackNumbers }),
      signal
    });
  return { open, request };
}

test("the stream keeps audio, video and seek offsets without the embedded text", async (t) => {
  const { file, payloads, starts } = sample;
  const { open, request } = await serve(t, reader(file));
  const session = await open(url, { origin: "null" });
  assert.equal(session.status, 200);
  const payload = await session.json();
  assert.deepEqual(Object.keys(payload), ["path"]);
  const { path } = payload;
  assert.match(path, /^\/mkv\/[a-f0-9]{36}$/);
  const stream = path + "/stream.mkv";
  const head = await request(stream, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), String(file.length));
  const response = await request(stream);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const output = Buffer.from(await response.arrayBuffer());
  assert.equal(output.length, file.length);
  const header = matroska.parseHeader(file, file.length);
  const filtered = matroska.parseHeader(output, output.length);
  assert.deepEqual(
    filtered.tracks,
    header.tracks.filter((track) => track.type !== 17)
  );
  assert.equal(filtered.cuesOffset, header.cuesOffset);
  assert.deepEqual(
    matroska.parseCues(output.subarray(header.cuesOffset), 1000000, null),
    matroska.parseCues(file.subarray(header.cuesOffset), 1000000, 1)
  );
  assert.ok(!output.includes("Subtitle ") && !output.includes("Title 12"));
  assert.ok(output.includes("Title 2"));
  for (const frames of payloads) {
    const start = file.indexOf(frames);
    assert.ok(start >= 0 && output.subarray(start, start + frames.length).equals(frames));
  }
  const read = (range) => request(stream, { headers: { range } });
  for (const start of [starts[3] - 30, starts[1] - 10, header.cuesOffset - 5]) {
    const span = `${start}-${start + 100}`;
    const part = await read("bytes=" + span);
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes ${span}/${file.length}`);
    assert.ok(Buffer.from(await part.arrayBuffer()).equals(output.subarray(start, start + 101)));
  }
  assert.equal((await read(`bytes=${file.length}-`)).status, 416);
  assert.equal((await request(path + "/alive")).status, 200);
  // A session left open by a closed app gives way to the next playback.
  const next = await (await open()).json();
  assert.equal((await request(stream)).status, 404);
  assert.equal((await request(next.path + "/stop", { method: "POST" })).status, 200);
  assert.equal((await request(next.path + "/stream.mkv")).status, 404);
});

test("rejects foreign origins, oversized requests and non-HTTPS or local sources before reading", async (t) => {
  let reads = 0;
  const upstream = reader(sample.file, () => reads++);
  const { open } = await serve(t, upstream);
  assert.equal((await open(url, { origin: "https://other.example.org" })).status, 403);
  assert.equal((await open(url, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await open(url + "a".repeat(17000))).status, 413);
  for (const source of [
    "http://media.example.org/a",
    "https://127.0.0.1/a",
    "https://tv.local/a",
    "https://media.example.org:8000/a"
  ]) {
    assert.equal((await open(source)).status, 400);
  }
  assert.equal(reads, 0);
});

test("media DNS resolution rejects private destinations on the connection itself", async (t) => {
  let address = "127.0.0.1";
  t.mock.method(dns, "lookup", (_host, _family, callback) => callback(null, address, 4));
  const upstream = reader(
    sample.file,
    (_, context) =>
      new Promise((resolve, reject) =>
        context.lookup("media.example.org", {}, (error) => (error ? reject(error) : resolve()))
      )
  );
  const { open } = await serve(t, upstream);
  for (address of ["127.0.0.1", "10.0.0.1", "192.168.0.2", "169.254.1.1", "172.20.1.1"])
    assert.equal((await open()).status, 422);
  address = "93.184.216.34";
  assert.equal((await open()).status, 200);
});

test("cancelling startup releases the session", { timeout: 10000 }, async (t) => {
  const started = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const upstream = reader(sample.file, (start, context) => {
    if (start !== 0) return;
    started.resolve();
    context.requests.add({ abort: stopped.resolve });
    return stopped.promise;
  });
  const { open } = await serve(t, upstream);
  const controller = new AbortController();
  const pending = open(url, {}, controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await stopped.promise;
  assert.equal((await open()).status, 200);
});

test("unsupported tracks, unmatched order, missing indices and short reads fail before playback", async (t) => {
  const faults = [
    "sparse",
    "bitmap",
    "compressed",
    "duplicate",
    "unindexed",
    "offset",
    "order",
    "short"
  ];
  for (const fault of faults) {
    const file = fault === "short" ? sample.file.subarray(0, 100) : fixture(fault).file;
    const tracks = fault === "order" ? [...trackNumbers].reverse() : trackNumbers;
    const source = createSource(reader(file), url, tracks);
    t.after(() => source.close());
    await assert.rejects(source.init(), fault);
  }
  const { file, starts } = fixture();
  file[starts[0]] = 0;
  const { open } = await serve(t, reader(file));
  assert.equal((await open()).status, 422);
  file[starts[0]] = sample.file[starts[0]];
  assert.equal((await open()).status, 200);
});

test("concurrent seeks share one range and an unsupported later cluster plays unfiltered", async (t) => {
  const { file, starts } = fixture();
  file[starts[2]] = 0;
  let reads = 0;
  const upstream = reader(file, (start) => {
    if (start === starts[1] && ++reads === 1) throw Error("transient");
  });
  const source = createSource(upstream, url, trackNumbers);
  t.after(() => source.close());
  await source.init();
  const [a, b] = await Promise.all([source.piece(starts[1]), source.piece(starts[1] + 1)]);
  assert.equal(a, b);
  assert.equal(reads, 2);
  const [start, data] = await source.piece(starts[2]);
  assert.equal(start, starts[2]);
  assert.ok(data.equals(file.subarray(starts[2], starts[3])));
});

test("byte ranges retain large offsets and reject invalid and multipart requests", () => {
  const size = 10_000_000_000;
  assert.deepEqual(range("bytes=4294967296-", size), [4294967296, size]);
  assert.deepEqual(range("bytes=-12", size), [size - 12, size]);
  assert.deepEqual(range("bytes=98-150", 100), [98, 100]);
  for (const spec of ["-", "-0", "100-", "3-2", "1-2,3-4", "999999999999999999-"]) {
    assert.equal(range("bytes=" + spec, 100), null);
  }
});

test("strict byte ranges reject redirects, wrong offsets and compressed data", async (t) => {
  const base = await listen(t, (req, res) => {
    const headers = { "Content-Range": req.url === "/offset" ? "bytes 1-3/10" : "bytes 0-2/10" };
    headers.ETag = req.url === "/changed" ? '"other"' : '"original"';
    if (req.url === "/gzip") headers["Content-Encoding"] = "gzip";
    if (req.url === "/redirect") headers.Location = "/ok";
    res.writeHead(headers.Location ? 302 : req.url === "/full" ? 200 : 206, headers);
    res.end("abc");
  });
  const context = matroska.createRangeRequestContext();
  t.after(() => matroska.cancelRequestContext(context));
  const read = (path) => matroska.requestRange(base + path, 0, 2, 3, 0, context);
  assert.equal((await read("/redirect")).buffer.toString(), "abc");
  context.strictMkvRange = true;
  assert.equal((await read("/ok")).totalSize, 10);
  for (const path of ["/redirect", "/offset", "/gzip", "/full", "/changed"]) {
    await assert.rejects(read(path), { code: "RANGE_MISMATCH" });
  }
});
