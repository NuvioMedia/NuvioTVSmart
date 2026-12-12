import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// Every poster, logo and stream card image goes through these checks. On
// webOS 3.x (Chromium 38) `new URL` is core-js's JavaScript parser, about
// 10 ms per call on an LG webOS 3.9 TV, so URLs that cannot match must not be
// parsed.
async function loadChecks() {
  const source = await readFile(new URL("./imageProxy.js", import.meta.url), "utf8");
  const start = source.indexOf("function isImgurHost");
  const end = source.indexOf("function normalizeLocalBaseUrl");
  const parsed = [];
  class CountingURL extends URL {
    constructor(value) {
      parsed.push(String(value));
      super(value);
    }
  }
  const context = vm.createContext({
    URL: CountingURL,
    String,
    WEBOS_IMAGE_PROXY_PATH: "/image-proxy"
  });
  vm.runInContext(source.slice(start, end).replace(/^export /gm, ""), context);
  return { context, parsed };
}

test("image URLs that cannot be Imgur or the local proxy are not parsed", async () => {
  const { context, parsed } = await loadChecks();
  const urls = [
    "https://images.metahub.space/background/medium/tt0111161/img",
    "https://image.tmdb.org/t/p/w500/abc.jpg",
    "",
    "not a url"
  ];
  for (const url of urls) {
    assert.equal(context.isProxyableImgurImageUrl(url), false, url);
    assert.equal(context.isWebOsImageProxyUrl(url), false, url);
  }
  assert.deepEqual(parsed, []);
});

test("Imgur and local proxy URLs are still recognized", async () => {
  const { context } = await loadChecks();
  assert.equal(context.isProxyableImgurImageUrl("https://i.imgur.com/a.png"), true);
  assert.equal(context.isProxyableImgurImageUrl(" HTTP://I.IMGUR.COM/a.png "), true);
  assert.equal(context.isProxyableImgurImageUrl("https://cdn.example.com/imgur.com.png"), false);
  assert.equal(context.isProxyableImgurImageUrl("ftp://i.imgur.com/a.png"), false);
  assert.equal(context.isWebOsImageProxyUrl("http://127.0.0.1:2710/image-proxy?url=x"), true);
  assert.equal(context.isWebOsImageProxyUrl("http://example.com/image-proxy"), false);
});
