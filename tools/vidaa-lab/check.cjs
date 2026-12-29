const { chromium } = require("playwright-core"),
  fs = require("fs"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 720 } }),
      errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("**/*", (route) => {
      const req = route.request(),
        file = new URL(req.url()).pathname.slice(1);
      if (
        ![
          "index.html",
          "probe.js",
          "test264.mp4",
          "test265.mp4",
          "test.webm",
        ].includes(file)
      )
        return route.abort();
      const body = fs.readFileSync(__dirname + "/probe/" + file);
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range || "");
      if (range) {
        const start = Number(range[1]),
          end = range[2] ? Number(range[2]) : body.length - 1;
        return route.fulfill({
          status: 206,
          contentType: file.endsWith("webm") ? "video/webm" : "video/mp4",
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Range": "bytes " + start + "-" + end + "/" + body.length,
          },
          body: body.subarray(start, end + 1),
        });
      }
      return route.fulfill({
        contentType: file.endsWith("html")
          ? "text/html"
          : file.endsWith("js")
            ? "application/javascript"
            : file.endsWith("webm")
              ? "video/webm"
              : "video/mp4",
        body,
      });
    });
    await p.goto("https://lab.invalid/index.html");
    await p.getByText("206 OK").waitFor({ timeout: 3000 });
    await p.reload();
    await p.getByText("open OK").waitFor({ timeout: 3000 });
    await p.getByText("instance OK").waitFor({ timeout: 3000 });
    await p.getByText("message OK").waitFor({ timeout: 3000 });
    assert.equal(await p.locator("b").nth(8).innerText(), "2");
    for (const width of [1280, 1920]) {
      await p.setViewportSize({ width, height: (width * 9) / 16 });
      assert(
        await p.evaluate(
          () =>
            document.documentElement.scrollHeight <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    for (const codec of ["264", "265"]) {
      await p.keyboard.press("Enter");
      await p.waitForTimeout(800);
      assert((await p.locator("video").getAttribute("src")).includes(codec));
      console.log(await p.locator("#status").innerText());
      await p.keyboard.press("ArrowRight");
    }
    await p.keyboard.press("Enter");
    await p.waitForFunction(
      () => document.querySelector("video").currentTime > 0.15,
    );
    await p.keyboard.press("ArrowRight");
    assert.equal(await p.locator(":focus").innerText(), "Seek 5 s");
    await p.keyboard.press("Enter");
    await p.waitForTimeout(500);
    console.log(await p.locator("#status").innerText());
    await p.getByText("seek OK", { exact: false }).waitFor({ timeout: 3000 });
    console.log(await p.locator("#status").innerText());
    await p.keyboard.press("ArrowRight");
    assert.equal(await p.locator(":focus").innerText(), "H.264");
    assert.deepEqual(errors, []);
    console.log("OK");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
