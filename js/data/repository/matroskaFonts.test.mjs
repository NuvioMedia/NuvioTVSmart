import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import { fetchMatroskaFonts } from "./matroskaFonts.js";

const URL = "https://example.com/video.mkv";
const MB = 1024 * 1024;

const hex = (id) => Uint8Array.from(id.match(/../g), (byte) => parseInt(byte, 16));
const text = (value) => new TextEncoder().encode(value);
const join = (...parts) => new Uint8Array(Buffer.concat(parts));
/** An EBML element with the longest size field, as mkvmerge writes for large elements. */
const element = (id, ...content) => {
  const data = join(...content);
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(data.length) | (1n << 56n));
  return join(hex(id), size, data);
};
const EBML = element("1a45dfa3", element("4282", text("matroska")));
const VIDEO = element("1f43b675", new Uint8Array(300 * 1024));
const segment = (...content) => join(EBML, element("18538067", ...content));
const seekHead = (id, position) => {
  const target = Buffer.alloc(8);
  target.writeBigUInt64BE(BigInt(position));
  return element(
    "114d9b74",
    element("4dbb", element("53ab", hex(id)), element("53ac", new Uint8Array(target)))
  );
};
const INDEX_BYTES = seekHead("1941a469", 0).length;

const font = (length, signature = "\0\x01\0\0") => {
  const bytes = new Uint8Array(length).fill(length % 251);
  bytes.set(text(signature));
  return bytes;
};
const name = (value) => element("466e", text(value));
const type = (value) => element("4660", text(value));
const data = (bytes) => element("465c", bytes);
const uid = element("46ae", new Uint8Array(8).fill(1));
const attachment = (fileName, mimeType, bytes) =>
  element("61a7", name(fileName), type(mimeType), data(bytes), uid);
const attachments = (...files) => element("1941a469", ...files);

/** Serves the file in ranges and remembers which ones were asked for. */
function serve(file, { status = 206 } = {}) {
  const requests = [];
  mock.method(globalThis, "fetch", async (_, { headers, signal }) => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range).map(Number);
    requests.push({ start, end, headers, signal });
    if (start >= file.length) return new Response(null, { status: 416 });
    if (status === 200) return new Response(file);
    const body = file.slice(start, end + 1);
    const range = `bytes ${start}-${start + body.length - 1}/${file.length}`;
    return new Response(body, { status, headers: { "content-range": range } });
  });
  return requests;
}

const assertFonts = async (file, expected, message) => {
  const requests = serve(file);
  const fonts = await fetchMatroskaFonts(URL);
  assert.deepEqual(
    fonts.map((bytes) => bytes.length),
    expected.map((bytes) => bytes.length),
    message
  );
  fonts.forEach((bytes, index) => {
    assert.equal(Buffer.compare(bytes, expected[index]), 0, message);
    assert.equal(bytes.buffer.byteLength, bytes.length, "the rest of the request is not kept");
  });
  return requests;
};

afterEach(() => mock.restoreAll());

test("reads fonts by their type or name and leaves other files alone", async () => {
  const fonts = [font(900), font(700, "OTTO"), font(800, "ttcf"), font(600)];
  const cover = new Uint8Array(6 * MB);
  const requests = await assertFonts(
    segment(
      attachments(
        attachment("cover.jpg", "image/jpeg", cover),
        attachment("a".repeat(200000), "application/x-truetype-font", fonts[0]),
        attachment("b.OTF", "application/octet-stream", fonts[1]),
        // mkvpropedit writes the UID in front of the data.
        element("61a7", name("c.ttc"), type("font/collection"), uid, data(fonts[2])),
        // Allowed by the format.
        element("61a7", data(fonts[3]), uid, type("application/vnd.ms-opentype"), name("d.otf")),
        attachment("text.ttf", "font/ttf", text("<html>not a font</html>"))
      ),
      VIDEO
    ),
    fonts
  );
  const bytes = requests.reduce((total, { start, end }) => total + end - start + 1, 0);
  assert.ok(bytes < 4 * MB, `the cover is not downloaded: ${bytes}`);
});

test("many small fonts take few requests, with the headers of the stream", async () => {
  const fonts = Array.from({ length: 25 }, (_, index) => font(100000 + index));
  const file = segment(attachments(...fonts.map((f, i) => attachment(`${i}.ttf`, "font/ttf", f))));
  const requests = serve(file);
  const loaded = await fetchMatroskaFonts(URL, { Referer: "https://example.org/", Range: "x" });
  assert.equal(loaded.length, 25);
  assert.ok(requests.length <= 3, String(requests.length));
  assert.ok(requests.every(({ headers }) => headers.Referer === "https://example.org/"));
});

test("finds the attachments behind the video through the index", async () => {
  const fonts = [font(5000)];
  const files = attachments(attachment("a.ttf", "font/ttf", fonts[0]));
  const index = seekHead("1941a469", INDEX_BYTES + VIDEO.length);
  await assertFonts(segment(index, VIDEO, files), fonts, "one index");
  // The first index only leads to a second one.
  const second = seekHead("1941a469", INDEX_BYTES + VIDEO.length);
  const first = seekHead("114d9b74", INDEX_BYTES + VIDEO.length + files.length);
  await assertFonts(segment(first, VIDEO, files, second), fonts, "two indexes");
  await assertFonts(segment(files, VIDEO), fonts, "no index");
  const other = seekHead("1c53bb6b", 0);
  const both = seekHead("1941a469", 2 * INDEX_BYTES + VIDEO.length);
  await assertFonts(segment(both, other, VIDEO, files), fonts, "another index behind it");
  await assertFonts(segment(seekHead("1941a469", INDEX_BYTES), VIDEO), [], "a wrong index");
  await assertFonts(segment(VIDEO, files), [], "nothing leads there");
});

test("a font over 16 MB is left out, and all fonts together stay within 32 MB", async () => {
  const sizes = [17 * MB, 16 * MB, 15 * MB, 2 * MB, MB, 100];
  const files = sizes.map((size, index) => attachment(`${index}.ttf`, "font/ttf", font(size)));
  serve(segment(attachments(...files)));
  const fonts = await fetchMatroskaFonts(URL);
  assert.deepEqual(
    fonts.map((bytes) => bytes.length),
    [16 * MB, 15 * MB, MB]
  );
});

test("a file that ends early or is damaged keeps the fonts in front of the damage", async () => {
  const [first, second] = [font(5000), font(6000)];
  const files = [attachment("a.ttf", "font/ttf", first), attachment("b.ttf", "font/ttf", second)];
  const file = segment(attachments(...files));
  await assertFonts(file.subarray(0, file.length - 3000), [first], "cut off");
  const damaged = file.slice();
  damaged.fill(0, file.length - files[1].length);
  await assertFonts(damaged, [first], "zeros");
  // Its data claims to reach into the next attachment.
  const tooLong = element(
    "61a7",
    name("b.ttf"),
    type("font/ttf"),
    hex("465c0100000000001000"),
    font(100)
  );
  await assertFonts(segment(attachments(files[0], tooLong, files[1])), [first], "a wrong length");
});

test("files without fonts and servers without ranges give nothing", async () => {
  await assertFonts(segment(VIDEO), [], "no attachments");
  const endless = join(hex("1941a46901ffffffffffffff"), attachment("a.ttf", "font/ttf", font(9)));
  await assertFonts(segment(endless), [], "attachments without a size");
  await assertFonts(text("\0\0\0\x18ftypmp42"), [], "MP4");
  await assertFonts(text("<!doctype html>"), [], "a web page");
  await assertFonts(new Uint8Array(0), [], "an empty file");
  const requests = serve(segment(attachments(attachment("a.ttf", "font/ttf", font(100)))), {
    status: 200
  });
  assert.deepEqual(await fetchMatroskaFonts(URL), []);
  assert.equal(requests.length, 1);
  mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("Failed to fetch")));
  assert.deepEqual(await fetchMatroskaFonts(URL), []);
  mock.method(globalThis, "fetch", () => assert.fail("not a network address"));
  assert.deepEqual(await fetchMatroskaFonts("file:///video.mkv"), []);
  assert.deepEqual(await fetchMatroskaFonts(null), []);
});

test("fonts that do not fit are not downloaded either", async () => {
  const downloaded = (requests) =>
    requests.reduce((total, { start, end }) => total + end - start + 1, 0) / MB;
  const load = async (count, bytes) => {
    const file = attachment("a.ttf", "font/ttf", bytes);
    const requests = serve(segment(attachments(...new Array(count).fill(file))));
    const fonts = await fetchMatroskaFonts(URL);
    assert.ok(downloaded(requests) <= 48, String(downloaded(requests)));
    return fonts.length;
  };
  assert.equal(await load(60, font(MB)), 32);
  assert.equal(await load(10, font(15 * MB, "none")), 0);
});

test("a huge number of tiny elements does not keep the page busy", async () => {
  const emptyElements = new Uint8Array(20 * MB).fill(0x80);
  for (let index = 0; index < emptyElements.length; index += 2) emptyElements[index] = 0xec;
  const good = attachment("a.ttf", "font/ttf", font(100));
  const requests = serve(segment(attachments(good, element("61a7", emptyElements), good)));
  assert.equal((await fetchMatroskaFonts(URL)).length, 1);
  assert.ok(requests.length <= 2, String(requests.length));
});

test("the caller can stop the download", async () => {
  const files = [16, 15].map((size) => attachment("a.ttf", "font/ttf", font(size * MB)));
  const controller = new AbortController();
  const requests = serve(segment(attachments(...files)));
  const { fetch } = globalThis;
  let waiting = null;
  mock.method(globalThis, "fetch", async (...request) => {
    const response = await fetch(...request);
    if (requests.length < 3) return response;
    // The third request never ends.
    waiting = request[1].signal;
    return new Response(new ReadableStream({}), response);
  });
  const reading = fetchMatroskaFonts(URL, {}, controller.signal);
  while (!waiting) await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  assert.equal((await reading).length, 1);
  assert.equal(waiting.aborted, true);
  assert.equal(requests.length, 3);
  assert.deepEqual(await fetchMatroskaFonts(URL, {}, controller.signal), []);
  assert.equal(requests.length, 3);
});
