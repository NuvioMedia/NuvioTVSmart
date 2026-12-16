import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const upload = require("../services/subtitle-font-upload.cjs");

test("a phone upload of a TTF reaches the TV once, other files are refused", async () => {
  const token = "a".repeat(64);
  const session = await upload.start({ token, labels: { title: "Import" } });
  try {
    const base = `http://127.0.0.1:${session.port}/${token}/`;
    assert.match(await (await fetch(base)).text(), /<title>Import<\/title>/);
    const font = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(60, 7)]);
    const post = (body, name) =>
      fetch(`${base}api/font`, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-File-Name": encodeURIComponent(name)
        },
        body
      });
    assert.equal((await post(Buffer.from("not a font at all"), "x.ttf")).status, 400);
    assert.equal((await post(font, "x.woff")).status, 400);
    assert.equal((await post(font, "My Font.ttf")).status, 200);
    const state = upload.read(token, 0);
    assert.equal(state.revision, 1);
    assert.equal(state.name, "My Font.ttf");
    assert.deepEqual(Buffer.from(state.data, "base64"), font);
    assert.equal(upload.read(token, 1).data, "", "a seen upload is not sent again");
    assert.equal(upload.read("b".repeat(64), 0), null);
  } finally {
    upload.stop(token);
  }
});
