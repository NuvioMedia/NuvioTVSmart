const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { build } = require("esbuild");
const { createService } = require("./runtime/service.cjs");
const { createCompanion } = require("./runtime/runtime.cjs");

(async () => {
  const root = path.join(__dirname, "..");
  const { outputFiles } = await build({
    stdin: {
      resolveDir: root,
      contents: `
     import {PluginRuntime} from "./js/core/player/pluginRuntime.js";
     import {PluginServiceClient} from "./js/platform/pluginServiceClient.js";
     import {getPluginCapabilitySnapshot} from "./js/core/player/pluginPolicy.js";
     import {WebOsEngineFsResolver} from "./js/core/p2p/webosEngineFsResolver.js";
     import {Environment} from "./js/platform/environment.js";
     window.verifyRuntime = async () => {
       const capabilities = getPluginCapabilitySnapshot();
       const health = await PluginServiceClient.ensureReady();
       await PluginRuntime.selfTest({quota:capabilities.quota});
       return [capabilities.platform,capabilities.candidate,health.engineFs,
        WebOsEngineFsResolver.supportsP2p(),Environment.extractsEmbeddedSubtitles()];
     };
   `
    },
    bundle: true,
    format: "iife",
    write: false,
    platform: "browser"
  });
  const browser = await chromium.launch();
  const server = createService(undefined, { companion: createCompanion() });
  try {
    await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
    const origin = "http://127.0.0.1:" + server.address().port;
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1280, height: 720 },
      serviceWorkers: "block"
    });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.name));
    await page.route("**/*", (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/_vidaa/rpc") {
        const call = req.postDataJSON();
        const publicCatalog =
          process.argv.includes("--catalog") &&
          call.method === "pluginFetch" &&
          call.parameters.method === "GET" &&
          new URL(call.parameters.url).hostname === "v3-cinemeta.strem.io";
        if (!publicCatalog && !["health", "diagnostics"].includes(call.method))
          return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin);
    page.setDefaultTimeout(15000);
    await page.waitForSelector("#qr-refresh-btn.focused");
    assert.deepEqual(
      await page.evaluate(() => [
        window.__NUVIO_PLATFORM__,
        !!window.__NUVIO_VIDAA_PREVIEW__,
        !!window.__NUVIO_ENV__.NUVIO_SUPABASE_ANON_KEY,
        !!window.__NUVIO_VIDAA_SESSION__
      ]),
      ["vidaa", false, true, true]
    );
    await page.addScriptTag({ content: outputFiles[0].text });
    const result = await page.evaluate(() => window.verifyRuntime());
    assert.deepEqual(result, ["vidaa", true, true, true, true]);
    if (process.argv.includes("--catalog")) {
      await page.waitForSelector("#nuvio-startup-splash", { state: "detached" });
      await page.keyboard.press("ArrowRight");
      await page.waitForSelector("#qr-back-btn.focused");
      await page.keyboard.press("Enter");
      await page.waitForSelector(".home-content-card.focused", { timeout: 30000 });
      console.log("Guest home loaded public catalog through the VIDAA read fallback");
    }
    assert.deepEqual(errors, []);
    console.log(
      "VIDAA configured application, real login UI, QuickJS worker handshake, companion and EngineFS gates OK"
    );
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
  }
})().catch((error) => {
  console.error(error.name, String(error.message).slice(0, 250));
  process.exitCode = 1;
});
