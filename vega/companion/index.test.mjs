import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "./node.js";

test("media URLs keep their credentials, port and query", () => {
  const url = parse("https://user:p%40ss@host.example:8443/a%20b/film.mkv?token=x/y#t");
  assert.equal(url.auth, "user:p@ss");
  assert.deepEqual(
    [url.protocol, url.hostname, url.port, url.pathname, url.search],
    ["https:", "host.example", "8443", "/a%20b/film.mkv", "?token=x/y"]
  );
  assert.equal(parse("http://[::1]/a").hostname, "[::1]");
  assert.equal(parse("ftp://host/a"), null);
});
