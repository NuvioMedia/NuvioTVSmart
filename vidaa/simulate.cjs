const { chromium } = require("playwright-core");
const { createService } = require("./dist/service.cjs");
const path = require("node:path");
const fs = require("node:fs/promises");
const output = path.join(__dirname, "dist", "reports");
const assert = require("node:assert/strict");
(async () => {
  let server = createService();
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    await fs.mkdir(output, { recursive: true });
    const interactive = process.argv.includes("--interactive");
    browser = await chromium.launch({
      headless: !interactive,
      executablePath: process.env.VIDAA_CHROMIUM_PATH || undefined
    });
    for (const width of [1280, 1920]) {
      const page = await browser.newPage({
        viewport: { width, height: (width * 9) / 16 },
        locale: "en-US",
        serviceWorkers: "block"
      });
      await fs.rm(path.join(output, width + "-failure.png"), { force: true });
      const errors = [];
      const events = [];
      const record = (step, data = {}) => events.push({ ms: Date.now() - started, step, ...data });
      const started = Date.now();
      const session = await page.context().newCDPSession(page);
      const screen = async (name) => {
        await page.screenshot({ path: path.join(output, width + "-" + name + ".png") });
        record(name);
      };
      const key = async (value, options) => {
        await page.keyboard.press(value, options);
        const focus = await page.evaluate(() => {
          const node = document.querySelector(".focused");
          return node ? node.id || node.className : null;
        });
        record("key", { value, focus });
      };
      try {
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("response", (r) => {
          if (r.status() >= 400)
            record("HTTP", { status: r.status(), type: r.request().resourceType() });
        });
        await page.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
        );
        await page.addInitScript(() => {
          window.Hisense_Exit = () => {
            window.exitRequested = true;
          };
        });
        await page.addInitScript(() => {
          window.labLifecycle = [];
          for (const name of ["visibilitychange", "freeze", "resume"]) {
            document.addEventListener(name, () => window.labLifecycle.push(name));
          }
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
        await screen("startup");
        if (interactive) {
          console.log(
            width,
            "Use arrows, Enter and Backspace. Close this window for the next viewport."
          );
          await page.waitForEvent("close", { timeout: 0 });
          continue;
        }
        await key(target);
        await page.waitForSelector("#qr-back-btn.focused");
        await key("Enter");
        await page.waitForFunction(() => document.body.innerText.includes("Library"));
        await screen("guest");
        // A foreground Chromium tab can ignore the CDP freeze request.
        // Model the TV events explicitly and report which path was exercised.
        await session.send("Page.setWebLifecycleState", { state: "frozen" });
        await new Promise((resolve) => setTimeout(resolve, 350));
        await session.send("Page.setWebLifecycleState", { state: "active" });
        await page.bringToFront();
        const synthetic = await page.evaluate(() => {
          if (window.labLifecycle.includes("freeze")) return false;
          for (const hidden of [true, false]) {
            Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
            Object.defineProperty(document, "visibilityState", {
              configurable: true,
              value: hidden ? "hidden" : "visible"
            });
            document.dispatchEvent(new Event("visibilitychange"));
            document.dispatchEvent(new Event(hidden ? "freeze" : "resume"));
          }
          delete document.hidden;
          delete document.visibilityState;
          return true;
        });
        await page.waitForFunction(() => window.labLifecycle.includes("resume"), undefined, {
          polling: 100
        });
        const lifecycle = await page.evaluate(() => window.labLifecycle);
        assert.ok(lifecycle.includes("freeze"));
        record("lifecycle", { lifecycle, synthetic });
        await page.waitForFunction(() => document.body.innerText.includes("Library"));
        const port = server.address().port;
        await new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        });
        server = createService();
        await new Promise((ok, fail) => server.once("error", fail).listen(port, "127.0.0.1", ok));
        record("server-restart");
        await page.reload();
        await page.waitForSelector(".profile-card.focused");
        await page.waitForSelector("#nuvio-startup-splash", { state: "detached" });
        await key("Enter", { delay: 120 });
        await page.waitForSelector(".experience-mode-card.focused[data-mode]");
        if (!(await page.locator('[data-mode="ADVANCED"].focused').count())) {
          await key("ArrowRight");
        }
        await page.waitForSelector('[data-mode="ADVANCED"].focused');
        await key("Enter", { delay: 100 });
        await page.waitForSelector(".experience-mode-card.focused[data-layout]");
        await key("Enter", { delay: 100 });
        await page.waitForFunction(() => document.body.innerText.includes("Library"));
        assert.equal(await page.locator("#qr-refresh-btn").count(), 0);
        console.log(width, "guest home restored after loopback service restart");
        await screen("restored");
        assert.deepEqual(errors, []);
      } catch (error) {
        if (!page.isClosed()) await screen("failure").catch(() => {});
        record("failed", { reason: error.name });
        throw error;
      } finally {
        const report = {
          engine: browser.version(),
          width,
          height: (width * 9) / 16,
          offline: true,
          events,
          errorCount: errors.length
        };
        await fs.writeFile(path.join(output, width + ".json"), JSON.stringify(report, null, 2));
        if (!page.isClosed()) await page.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
