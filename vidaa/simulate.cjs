const { chromium } = require("playwright-core");
const { createService } = require("./dist/service.cjs");
const assert = require("node:assert/strict");
(async () => {
  let server = createService();
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch();
    for (const width of [1280, 1920]) {
      const page = await browser.newPage({
        viewport: { width, height: (width * 9) / 16 },
        serviceWorkers: "block"
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("response", (r) => {
        if (r.status() >= 400) console.log(r.status(), r.url().split("?")[0]);
      });
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
      );
      await page.addInitScript(() => {
        window.Hisense_Exit = () => {
          window.exitRequested = true;
        };
      });
      await page.goto(origin);
      page.setDefaultTimeout(12000);
      await page.waitForSelector("#qr-refresh-btn.focused");
      assert.equal(await page.evaluate(() => window.__NUVIO_PLATFORM__), "vidaa");
      const target = await page.evaluate(() => {
        const a = document.querySelector("#qr-refresh-btn").getBoundingClientRect();
        const b = document.querySelector("#qr-back-btn").getBoundingClientRect();
        return Math.abs(b.x - a.x) > Math.abs(b.y - a.y)
          ? b.x > a.x
            ? "ArrowRight"
            : "ArrowLeft"
          : "ArrowDown";
      });
      await page.waitForSelector("#nuvio-startup-splash", { state: "detached" });
      await page.keyboard.press(target);
      await page.waitForSelector("#qr-back-btn.focused");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.body.innerText.includes("Library"));
      const port = server.address().port;
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      server = createService();
      await new Promise((ok, fail) => server.once("error", fail).listen(port, "127.0.0.1", ok));
      await page.reload();
      await page.waitForSelector(".profile-card.focused");
      await page.waitForSelector("#nuvio-startup-splash", { state: "detached" });
      await page.keyboard.press("Enter", { delay: 120 });
      await page.waitForSelector(".experience-mode-card.focused[data-mode]");
      if (!(await page.locator('[data-mode="ADVANCED"].focused').count())) {
        await page.keyboard.press("ArrowRight");
      }
      await page.waitForSelector('[data-mode="ADVANCED"].focused');
      await page.keyboard.press("Enter", { delay: 100 });
      await page.waitForSelector(".experience-mode-card.focused[data-layout]");
      await page.keyboard.press("Enter", { delay: 100 });
      await page.waitForFunction(() => document.body.innerText.includes("Library"));
      assert.equal(await page.locator("#qr-refresh-btn").count(), 0);
      console.log(width, "guest home restored after loopback service restart");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
