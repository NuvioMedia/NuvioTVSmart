import assert from "node:assert/strict";
import test from "node:test";
import { ExpiringHlsSession, createExpiringHlsLoader } from "./expiringHls.js";
import {
  findExpiringLink,
  normalizeExpiresAtMs,
  registerExpiringStreams
} from "../streams/expiringLinks.js";
import { isExpiredStreamUrl } from "./hlsNetworkErrorPolicy.js";

const LIFETIME_MS = 120000;

function createStream({ works = true } = {}) {
  const state = { time: 1e12, renewals: 0, works, segments: 3 };
  const link = (generation) => ({
    url: `https://cdn.test/p/${generation}/master.m3u8?sig=a%2Bb`,
    obtainedAtMs: state.time,
    expiresAtMs: state.time + LIFETIME_MS,
    async renew() {
      state.renewals += 1;
      return state.works ? link(generation + 1) : null;
    }
  });
  const read = (url) =>
    url.includes("master")
      ? `#EXTM3U\n# ${url}\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio/it.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a"\n1080/video.m3u8`
      : `#EXTM3U\n${Array.from({ length: state.segments }, (_, i) => `#EXTINF:6,\nseg${i}.ts\n`).join("")}#EXT-X-ENDLIST`;
  const first = link(1);
  const session = new ExpiringHlsSession({
    link: first,
    url: first.url,
    resolveUrl: async (url) => url,
    fetchPlaylist: async (url) => ({ url, text: read(url) }),
    now: () => state.time,
    delay: async () => {}
  });
  const video = "https://cdn.test/p/1/1080/video.m3u8";
  session.learn(first.url, read(first.url), first.url);
  session.learn(video, read(video), video);
  return { state, session, segment: (i) => `https://cdn.test/p/1/1080/seg${i}.ts` };
}

test("a link close to its end is renewed without holding the player", async () => {
  const { state, session, segment } = createStream();
  assert.equal(session.addressOf(segment(0)), segment(0));
  state.time += LIFETIME_MS - 20000;
  assert.equal(session.addressOf(segment(1)), segment(1));
  await session.renewal;
  assert.equal(await session.addressOf(segment(1)), "https://cdn.test/p/2/1080/seg1.ts");
  assert.equal(state.renewals, 1);
});

test("after a long pause the next segment waits for the new link", async () => {
  const { state, session, segment } = createStream();
  state.time += LIFETIME_MS * 60;
  assert.equal(await session.addressOf(segment(2)), "https://cdn.test/p/2/1080/seg2.ts");
  state.time += LIFETIME_MS * 60;
  assert.equal(await session.addressOf(segment(2)), "https://cdn.test/p/3/1080/seg2.ts");
  assert.equal(state.renewals, 2);
});

test("segments of a different video are never requested", async () => {
  const { state, session, segment } = createStream();
  state.segments = 4;
  state.time += LIFETIME_MS;
  assert.equal(await session.addressOf(segment(2)), null);
});

test("addresses that are not part of the stream are left alone", () => {
  const { state, session } = createStream();
  state.time += LIFETIME_MS;
  assert.equal(session.addressOf("https://other.test/a.vtt"), "https://other.test/a.vtt");
  assert.equal(state.renewals, 0);
});

test("the loader requests the new address, and reports a link that cannot be renewed as gone", async () => {
  const requested = [];
  class BaseLoader {
    stats = {};
    load(context) {
      requested.push(context.url);
    }
    abort() {}
    destroy() {}
  }
  const run = async (stream, stop) => {
    stream.state.time += LIFETIME_MS;
    const Loader = createExpiringHlsLoader(BaseLoader, stream.session);
    const loader = new Loader({});
    const errors = [];
    loader.load({ url: stream.segment(0) }, {}, { onError: (error) => errors.push(error.code) });
    if (stop) loader.abort();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return errors;
  };
  assert.deepEqual(await run(createStream()), []);
  assert.deepEqual(requested, ["https://cdn.test/p/2/1080/seg0.ts"]);
  assert.deepEqual(await run(createStream({ works: false })), [410]);
  assert.deepEqual(await run(createStream(), true), []);
  assert.equal(requested.length, 1);
});

test("a plugin result with an expiry can be renewed by the same plugin", async () => {
  assert.equal(normalizeExpiresAtMs(1798311368), 1798311368000);
  assert.equal(normalizeExpiresAtMs("1798311368000"), 1798311368000);
  assert.equal(normalizeExpiresAtMs(undefined), null);
  const result = (n, quality) => ({
    url: `https://a.test/${n}?expires=1000000000`,
    name: "Film",
    quality,
    expiresAtMs: 1e12
  });
  registerExpiringStreams([result(1, "1080p"), { url: "https://a.test/x" }], async () => [
    result(2, "720p"),
    result(3, "1080p")
  ]);
  assert.equal(findExpiringLink("https://a.test/x"), null);
  assert.equal((await findExpiringLink(result(1).url).renew()).url, result(3).url);
  assert.equal(isExpiredStreamUrl(result(1).url), false);
  assert.equal(isExpiredStreamUrl("https://b.test/?expires=1000000000"), true);
});
