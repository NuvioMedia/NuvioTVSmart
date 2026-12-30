import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = await readFile(path.join(rootDir, "boot-guard.js"), "utf8");

class FakeElement {
  constructor(tagName, document) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = document;
    this.style = { cssText: "" };
    this.children = [];
    this.parentNode = null;
    this.id = "";
    this.textContent = "";
    this.attributes = {};
    this.onblur = null;
    this.onclick = null;
    this.onfocus = null;
    this.onkeydown = null;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index !== -1) {
      this.children.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  insertAdjacentHTML(position, html) {
    this.innerHTML = (this.innerHTML || "") + html;
  }

  querySelector() {
    return null;
  }

  focus() {
    const previous = this.ownerDocument.activeElement;
    if (previous && previous !== this && previous.onblur) {
      previous.onblur();
    }
    this.ownerDocument.activeElement = this;
    if (this.onfocus) {
      this.onfocus();
    }
  }

  walk(callback) {
    callback(this);
    for (const child of this.children) {
      child.walk(callback);
    }
  }
}

function createHarness({
  platformVersion,
  userAgent,
  launchIntro = false,
  storage = {},
  extraWindow = {}
}) {
  const timers = [];
  const document = {
    activeElement: null,
    body: null,
    documentElement: null,
    readyState: "loading",
    writes: [],
    write(html) {
      document.writes.push(String(html));
    },
    createElement(tagName) {
      return new FakeElement(tagName, document);
    },
    getElementById(id) {
      let found = null;
      document.body.walk((element) => {
        if (!found && element.id === id) {
          found = element;
        }
      });
      return found;
    }
  };
  document.body = new FakeElement("body", document);
  document.documentElement = new FakeElement("html", document);

  const requests = [];
  const keyListeners = [];
  const window = {
    addEventListener(type, listener) {
      if (type === "keydown") keyListeners.push(listener);
    },
    removeEventListener(type, listener) {
      if (type === "keydown") assert.equal(keyListeners[0], listener);
    },
    clearTimeout() {},
    document,
    localStorage: { getItem: (key) => (key in storage ? storage[key] : null) },
    location: { reload() {} },
    navigator: { language: "en", languages: ["en"], userAgent },
    setTimeout: (callback, delay) => timers.push({ callback, delay }),
    requestAnimationFrame: (callback) => timers.push({ callback, delay: "frame" }),
    tizen: {
      systeminfo: {
        getCapability: () => platformVersion
      }
    },
    webapis: {
      productinfo: {
        getFirmware: () => "T-INFOLINK2017",
        getModel: () => "UE55MU8500"
      }
    }
  };

  if (launchIntro) {
    window.Image = function FakeImage() {
      const image = document.createElement("img");
      requests.push(image);
      return image;
    };
  }

  Object.assign(window, extraWindow);
  const context = vm.createContext({ console, document, window });
  vm.runInContext(source, context, { filename: "boot-guard.js" });
  return { document, guard: window.NuvioBootGuard, timers, window, requests, keyListeners };
}

const options = {
  platform: "tizen",
  minVersion: 4,
  minChrome: 56,
  requiredLabel: "Samsung Tizen 4.0+ · Chromium 56+ (2018+)"
};

function buttons(document) {
  const result = [];
  document.body.walk((element) => {
    if (element.tagName === "BUTTON") {
      result.push(element);
    }
  });
  return result;
}

test("engine below the bundle target cannot offer Try anyway", () => {
  const { document, guard } = createHarness({
    platformVersion: "3.0",
    userAgent:
      "Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/47.0.2526.69 TV Safari/537.36"
  });
  let started = false;
  guard.runCompatibilityGate(options, () => {
    started = true;
  });

  assert.equal(started, false);
  const all = buttons(document);
  assert.deepEqual(
    all.map((button) => button.textContent),
    ["Close"]
  );
  assert.equal(all[0].style.background, "#ffffff");
  assert.equal(all[0].style.transform, "scale(1.1)");
});

test("engine that can parse the bundle keeps the Try anyway path with visible focus", () => {
  const { document, guard } = createHarness({
    platformVersion: "3.0",
    userAgent:
      "Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/56.0.2924.87 TV Safari/537.36"
  });
  guard.runCompatibilityGate(options, () => {});

  const [close, tryAnyway] = buttons(document);
  assert.equal(tryAnyway.textContent, "Try anyway");
  assert.equal(close.style.background, "#ffffff");
  assert.equal(tryAnyway.style.background, "#242424");

  close.onkeydown({ keyCode: 39, preventDefault() {}, stopPropagation() {} });

  assert.equal(document.activeElement, tryAnyway);
  assert.equal(close.style.background, "#242424");
  assert.equal(close.style.transform, "scale(1)");
  assert.equal(tryAnyway.style.background, "#ffffff");
  assert.equal(tryAnyway.style.color, "#121212");
  assert.equal(tryAnyway.style.transform, "scale(1.1)");
});

test("bundle selection stays on the ES5 build below Chromium 56", () => {
  const cases = [
    ["Chrome/38.0.2125.122", "app.bundle.legacy.js", "core-js.legacy.bundle.js"],
    ["Chrome/47.0.2526.69", "app.bundle.legacy.js", "core-js.legacy.bundle.js"],
    ["Chrome/53.0.2785.21", "app.bundle.legacy.js", "core-js.legacy.bundle.js"],
    ["Chrome/55.0.2883.87", "app.bundle.legacy.js", "core-js.legacy.bundle.js"],
    ["Chrome/56.0.2924.87", "app.bundle.js", "core-js.bundle.js"],
    ["Chromium/68.0.3440.106", "app.bundle.js", "core-js.bundle.js"],
    ["", "app.bundle.legacy.js", "core-js.legacy.bundle.js"]
  ];

  for (const [engine, appBundle, coreJsBundle] of cases) {
    const { guard } = createHarness({
      platformVersion: "3.0",
      userAgent: `Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) AppleWebKit/537.36 ${engine} TV Safari/537.36`
    });
    assert.equal(guard.resolveAppBundle(), appBundle, engine || "unknown engine");
    assert.equal(guard.resolveCoreJsBundle(), coreJsBundle, engine || "unknown engine");
  }

  const tizen9WithoutChrome = createHarness({
    platformVersion: "9.0",
    userAgent:
      "Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/9.0 TV Safari/537.36"
  });
  assert.equal(tizen9WithoutChrome.guard.resolveAppBundle(), "app.bundle.js");
  assert.equal(tizen9WithoutChrome.guard.resolveCoreJsBundle(), "core-js.bundle.js");
  assert.equal(tizen9WithoutChrome.guard.isLegacyBundleRuntimeForEngine(), false);

  const tizen3WithoutChrome = createHarness({
    platformVersion: "3.0",
    userAgent:
      "Mozilla/5.0 (SMART-TV; LINUX; Tizen 3.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/3.0 TV Safari/537.36"
  });
  assert.equal(tizen3WithoutChrome.guard.resolveAppBundle(), "app.bundle.legacy.js");
  assert.equal(tizen3WithoutChrome.guard.resolveCoreJsBundle(), "core-js.legacy.bundle.js");
  assert.equal(tizen3WithoutChrome.guard.isLegacyBundleRuntimeForEngine(), true);
});

test("update overlays keep the bundle pair staged by the previous selector", () => {
  const userAgent =
    "Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/9.0 TV Safari/537.36";
  const cases = [
    [{ next: { version: "1.7.1" } }, "app.bundle.legacy.js", "core-js.legacy.bundle.js"],
    [
      { next: { version: "1.7.1", bundleRuntime: "legacy" } },
      "app.bundle.legacy.js",
      "core-js.legacy.bundle.js"
    ],
    [{ next: { version: "1.7.1", bundleRuntime: "modern" } }, "app.bundle.js", "core-js.bundle.js"],
    [
      { active: { version: "1.7.1", bundleRuntime: "modern" } },
      "app.bundle.js",
      "core-js.bundle.js"
    ]
  ];
  for (const [state, appBundle, coreJsBundle] of cases) {
    const { guard } = createHarness({
      platformVersion: "9.0",
      userAgent,
      extraWindow: {
        NuvioUpdateLoader: {
          fromUpdate: true,
          running: "1.7.1",
          read: () => state
        }
      }
    });
    assert.equal(guard.resolveAppBundle(), appBundle);
    assert.equal(guard.resolveCoreJsBundle(), coreJsBundle);
  }
});

test("runtime script writer keeps the deferred order for legacy and modern engines", () => {
  const legacy = createHarness({
    platformVersion: "3.0",
    userAgent: "Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) Chrome/38.0.2125.122 TV Safari/537.36"
  });
  legacy.guard.writeCoreJsScript(true);
  legacy.guard.writeAppBundleScript(true);
  assert.match(legacy.document.writes[0], /core-js\.legacy\.bundle\.js/);
  assert.match(legacy.document.writes[0], /\bdefer\b/);
  assert.match(legacy.document.writes[1], /app\.bundle\.legacy\.js/);

  const modern = createHarness({
    platformVersion: "5.0",
    userAgent: "Mozilla/5.0 (SMART-TV; Linux; Tizen 5.0) Chrome/63.0.3239.132 TV Safari/537.36"
  });
  modern.guard.writeCoreJsScript(false);
  modern.guard.writeAppBundleScript(false);
  assert.match(modern.document.writes[0], /core-js\.bundle\.js/);
  assert.doesNotMatch(modern.document.writes[0], /legacy/);
  assert.match(modern.document.writes[1], /app\.bundle\.js/);
  assert.doesNotMatch(modern.document.writes[1], /legacy/);
  for (const tag of [...legacy.document.writes, ...modern.document.writes]) {
    assert.ok(tag.endsWith("</script>"), "the parser must see the following startup script");
  }
});

test("webOS 3 with Chromium 38 passes the new compatibility floor", () => {
  const { guard } = createHarness({
    platformVersion: "",
    userAgent:
      "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/38.0.2125.122 Safari/537.36 WebAppManager"
  });
  let started = false;
  guard.runCompatibilityGate(
    {
      platform: "webos",
      minVersion: 3,
      minChrome: 38,
      requiredLabel: "LG webOS 3.0.0+ · Chromium 38+ (2016+)"
    },
    () => {
      started = true;
    }
  );
  assert.equal(started, true);
});

test("boot error retry shows a visible focus state", () => {
  const { document, guard } = createHarness({
    platformVersion: "5.5",
    userAgent:
      "Mozilla/5.0 (SMART-TV; Linux; Tizen 5.5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.106 TV Safari/537.36"
  });
  guard.fail("Something went wrong", "SyntaxError", "BOOT-RUNTIME");

  const [retry] = buttons(document);
  assert.equal(retry.textContent, "Retry");
  assert.equal(document.activeElement, retry);
  assert.equal(retry.style.background, "#ffffff");
  assert.equal(retry.style.color, "#121212");
  assert.equal(retry.style.transform, "scale(1.1)");
});

test("only the first mounted route fades and releases the startup splash", () => {
  const { document, guard, timers } = createHarness({});
  const splash = document.getElementById("nuvio-startup-splash");
  assert.equal(splash.attributes["aria-hidden"], "true");
  guard.stage("Restoring session");
  assert.equal(document.getElementById(splash.id), splash);
  guard.ready();
  assert.equal(guard.isActive(), false);
  assert.equal(splash.style.opacity, "0");
  guard.ready();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 400);
  timers[0].callback();
  assert.equal(document.getElementById(splash.id), null);
  guard.ready();
  assert.equal(timers.length, 1);
});

test("direct Home keeps the splash until its loading gate releases or another route mounts", () => {
  const { document, guard, timers } = createHarness({});
  guard.ready(true);
  assert.equal(guard.isActive(), false);
  assert.equal(guard.isSplashVisible(), true);
  assert.equal(timers.length, 0);
  assert.ok(document.getElementById("nuvio-startup-splash"));
  guard.ready(false);
  assert.equal(guard.isSplashVisible(), false);
  assert.equal(timers.length, 1);
  timers[0].callback();
  assert.equal(document.getElementById("nuvio-startup-splash"), null);
});

const MODERN_TV = "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) Chrome/85.0.4183.93 TV Safari/537.36";

test("every launch WebP frame is full-canvas and overwrites without blending", async () => {
  // Partial animated WebP frames that alpha-blend over the previous canvas can
  // leave pale ghost trails on Tizen 5 / older webOS. Keep whole-canvas frames
  // with no-blend so every frame replaces the previous artwork cleanly.
  const brandDir = path.join(rootDir, "assets", "brand");
  const files = (await readdir(brandDir)).filter((name) => /^splash.*\.webp$/.test(name));
  assert.equal(files.length, 6);
  for (const file of files) {
    const webp = await readFile(path.join(brandDir, file));
    const icon = await readFile(path.join(brandDir, file.replace("splash", "ic_splash_logo")));
    let frames = 0;
    let totalDuration = 0;
    for (let offset = 12; offset < webp.length;) {
      const size = webp.readUInt32LE(offset + 4);
      if (webp.toString("ascii", offset, offset + 4) === "ANMF") {
        const header = offset + 8;
        const x = webp.readUIntLE(header, 3) * 2;
        const y = webp.readUIntLE(header + 3, 3) * 2;
        const width = webp.readUIntLE(header + 6, 3) + 1;
        const height = webp.readUIntLE(header + 9, 3) + 1;
        const duration = webp.readUIntLE(header + 12, 3);
        const flags = webp[header + 15];
        const subchunk = webp.toString("ascii", header + 16, header + 20);
        assert.equal(x, 0, `${file} frame ${frames} x offset`);
        assert.equal(y, 0, `${file} frame ${frames} y offset`);
        assert.equal(width, 512, `${file} frame ${frames} width`);
        assert.equal(height, 352, `${file} frame ${frames} height`);
        assert.equal(flags & 2, 2, `${file} frame ${frames} must use no-blend`);
        assert.equal(flags & 1, 0, `${file} frame ${frames} must not dispose`);
        assert.equal(subchunk, frames === 0 ? "VP8 " : "VP8L", `${file} frame ${frames} encoding`);
        if (frames === 0) {
          assert.ok(webp.subarray(header + 16, header + size).equals(icon.subarray(12)), file);
        }
        // Round absolute timestamps to avoid accumulating 17 ms rounding drift.
        const expected =
          frames === 0
            ? 68
            : Math.round(((frames + 1) * 1000) / 60) - Math.round((frames * 1000) / 60);
        assert.equal(duration, expected, `${file} frame ${frames} duration`);
        frames += 1;
        totalDuration += duration;
      }
      offset += 8 + size + (size % 2);
    }
    assert.equal(frames, 72, `${file} frame count`);
    assert.equal(totalDuration, 1251, `${file} intro duration`);
  }
});

function endLaunchHold(timers) {
  timers.find((timer) => timer.delay === 350).callback();
}

test("the intro plays while Home loads and never waits for it", () => {
  const { document, guard, timers, requests, keyListeners } = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV
  });
  const splash = document.getElementById("nuvio-startup-splash");
  assert.match(splash.innerHTML, /ic_splash_logo/);
  let blocked = 0;
  const key = (keyCode) =>
    keyListeners[0]({ keyCode, preventDefault: () => blocked++, stopPropagation() {} });
  key(13);
  key(10009);
  assert.equal(blocked, 1);
  assert.equal(requests[0].src, undefined);
  endLaunchHold(timers);
  assert.equal(requests[0].src, "assets/brand/splash.webp");
  assert.equal(requests[0].parentNode, splash);
  requests[0].onload();
  assert.equal(splash.className, "is-launch-intro is-launch-intro-playing");
  guard.ready(true);
  timers.find((timer) => timer.delay === 1350).callback();
  assert.equal(splash.className, "is-launch-intro is-launch-intro-done");
  assert.equal(guard.isSplashVisible(), true);
  key(13);
  assert.equal(blocked, 1);
  guard.ready(false);
  assert.equal(guard.isSplashVisible(), false);
});

test("a Home that is ready first waits for the intro to end", () => {
  const { guard, timers, requests } = createHarness({ launchIntro: true, userAgent: MODERN_TV });
  guard.ready(false);
  endLaunchHold(timers);
  requests[0].onload();
  assert.equal(guard.isSplashVisible(), true);
  timers.find((timer) => timer.delay === 1350).callback();
  assert.equal(guard.isSplashVisible(), false);
});

test("the launch intro plays the selected launcher icon WebP", () => {
  const { document, guard, requests, timers } = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV,
    storage: { appIconOption: "arctic_blue" }
  });
  const splash = document.getElementById("nuvio-startup-splash");
  assert.match(splash.innerHTML, /assets\/brand\/ic_splash_logo_arctic_blue\.webp/);
  guard.ready();
  endLaunchHold(timers);
  assert.equal(requests[0].src, "assets/brand/splash_arctic_blue.webp");

  const quoted = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV,
    storage: { appIconOption: '"rose_gold"' }
  });
  assert.match(
    quoted.document.getElementById("nuvio-startup-splash").innerHTML,
    /ic_splash_logo_rose_gold\.webp/
  );
  quoted.guard.ready();
  endLaunchHold(quoted.timers);
  assert.equal(quoted.requests[0].src, "assets/brand/splash_rose_gold.webp");
});

test("static launch and unknown selections use the launcher icon artwork", () => {
  const staticHarness = createHarness({
    launchIntro: true,
    userAgent: "Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) Chrome/47.0.2526.69 TV Safari/537.36",
    storage: { appIconOption: "emerald" }
  });
  const staticSplash = staticHarness.document.getElementById("nuvio-startup-splash");
  assert.equal(staticSplash.className, "is-launch-intro is-launch-intro-static");
  assert.match(staticSplash.innerHTML, /assets\/brand\/ic_splash_logo_emerald\.webp/);
  assert.equal(staticHarness.requests.length, 0);

  const fallback = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV,
    storage: { appIconOption: "not-a-real-icon" }
  });
  assert.match(
    fallback.document.getElementById("nuvio-startup-splash").innerHTML,
    /assets\/brand\/ic_splash_logo\.webp/
  );
  fallback.guard.ready();
  endLaunchHold(fallback.timers);
  assert.equal(fallback.requests[0].src, "assets/brand/splash.webp");
});

test("a failed or timed-out image cannot restart the intro", () => {
  for (const timeout of [false, true]) {
    const { guard, timers, requests } = createHarness({
      launchIntro: true,
      userAgent: MODERN_TV
    });
    guard.ready();
    endLaunchHold(timers);
    if (timeout) timers.at(-1).callback();
    else requests[0].onerror();
    assert.equal(guard.isSplashVisible(), false);
    requests[0].onload();
    assert.equal(
      timers.some((timer) => timer.delay === 1350),
      false
    );
  }
});

test("without the Startup Splash only the launch frame shows and Home keeps its loader", () => {
  const { document, guard, timers, requests } = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV,
    storage: { startupSplashEnabled: "false" }
  });
  const splash = document.getElementById("nuvio-startup-splash");
  assert.equal(splash.className, "is-launch-intro is-launch-intro-off");
  assert.equal(requests.length, 0);
  assert.equal(guard.isStartupSplashEnabled(), false);
  guard.ready(true);
  assert.equal(splash.style.opacity, "0");
  assert.equal(timers.at(-1).delay, 400);
});

test("TVs confirmed slow and old engines show the icon without loading the animation", () => {
  const slow = { tier: "constrained", slowSessions: 2, at: Date.now() };
  const cases = [
    { userAgent: MODERN_TV, storage: { "nuvio.tvMeasuredTier": JSON.stringify(slow) } },
    { userAgent: MODERN_TV, storage: { "nuvio.debug.forceTvTier": "constrained" } },
    { userAgent: "Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) Chrome/47.0.2526.69 TV Safari/537.36" }
  ];
  for (const options of cases) {
    const { document, guard, requests } = createHarness({ launchIntro: true, ...options });
    assert.equal(
      document.getElementById("nuvio-startup-splash").className,
      "is-launch-intro is-launch-intro-static"
    );
    assert.equal(requests.length, 0);
    assert.equal(
      document.body.children.some((child) => child.tagName === "SCRIPT"),
      false
    );
    guard.ready(true);
    assert.equal(guard.isSplashVisible(), true);
  }
  const stale = { ...slow, at: Date.now() - 8 * 24 * 60 * 60 * 1000 };
  const { requests } = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV,
    storage: { "nuvio.tvMeasuredTier": JSON.stringify(stale) }
  });
  assert.equal(requests.length, 1);
});

test("a Samsung TV without a Chrome token still plays the intro", () => {
  const { document, guard, requests, timers } = createHarness({
    launchIntro: true,
    userAgent:
      "Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/5.0 TV Safari/537.36"
  });
  assert.equal(
    document.getElementById("nuvio-startup-splash").className,
    "is-launch-intro is-launch-intro-animate"
  );
  guard.ready();
  assert.equal(requests[0].src, "assets/brand/splash.jpg");
  requests[0].onload();
  timers.find((timer) => timer.delay > 1350 && timer.delay <= 1700).callback();
  assert.equal(guard.isSplashVisible(), false);
});

test("engines before Chromium 66 hand the intro to the compositor before the app starts", () => {
  const start = (userAgent) => {
    const harness = createHarness({ platformVersion: "4.0", launchIntro: true, userAgent });
    harness.starts = 0;
    harness.guard.runCompatibilityGate(options, () => harness.starts++);
    harness.frame = () =>
      harness.timers
        .splice(
          harness.timers.findIndex((timer) => timer.delay === "frame"),
          1
        )[0]
        .callback();
    harness.prepareTimeout = () => harness.timers.find((timer) => timer.delay === 1000).callback();
    return harness;
  };
  const chrome = (major) => `Mozilla/5.0 Chrome/${major}.0.0.0 Safari/537.36`;

  const old = start(chrome(56));
  const splash = old.document.getElementById("nuvio-startup-splash");
  const [image] = old.requests;
  assert.equal(image.src, "assets/brand/splash.jpg");
  assert.equal(image.parentNode.className, "nuvio-launch-animation");
  assert.equal(old.starts, 0);
  image.onload();
  assert.equal(splash.className, "is-launch-intro is-launch-intro-playing");
  assert.match(image.style.animationDelay, /^(?:0|-\d+)ms$/);
  old.frame();
  assert.equal(old.starts, 0);
  old.frame();
  old.prepareTimeout();
  assert.equal(old.starts, 1);

  const failed = start(chrome(65));
  failed.requests[0].onerror();
  failed.prepareTimeout();
  assert.equal(failed.starts, 1);

  const slow = start("Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) AppleWebKit/537.36 Safari/537.36");
  assert.equal(slow.starts, 0);
  slow.prepareTimeout();
  assert.equal(slow.starts, 1);

  for (const userAgent of [
    chrome(66),
    "Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.5) AppleWebKit/537.36 Safari/537.36"
  ]) {
    const modern = start(userAgent);
    assert.equal(modern.starts, 1);
    assert.equal(modern.requests[0].src, undefined);
  }
});

test("a pre-2018 Samsung TV without a Chrome token keeps the static icon", () => {
  const { document, requests } = createHarness({
    launchIntro: true,
    userAgent:
      "Mozilla/5.0 (SMART-TV; LINUX; Tizen 3.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/5.0 TV Safari/537.36"
  });
  assert.equal(
    document.getElementById("nuvio-startup-splash").className,
    "is-launch-intro is-launch-intro-static"
  );
  assert.equal(requests.length, 0);
});

test("a launch that opens content or asks for reduced motion keeps the regular splash", () => {
  const appControl = (control) => ({
    tizen: {
      systeminfo: { getCapability: () => "6.5" },
      application: {
        getCurrentApplication: () => ({ getRequestedAppControl: () => ({ appControl: control }) })
      }
    }
  });
  const cases = [
    { webOSSystem: { launchParams: JSON.stringify({ contentTarget: "nuvio://tmdb/movie/603" }) } },
    { PalmSystem: { launchParams: { contentTarget: "nuvio://tmdb/movie/603" } } },
    appControl({ uri: "nuvio://tmdb/movie/603", data: [] }),
    appControl({ data: [{ key: "contentTarget", value: ["nuvio://tmdb/movie/603"] }] }),
    { matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" }) }
  ];
  for (const extraWindow of cases) {
    const { document, requests } = createHarness({
      launchIntro: true,
      userAgent: MODERN_TV,
      extraWindow
    });
    assert.equal(document.getElementById("nuvio-startup-splash").className, undefined);
    assert.equal(requests.length, 0);
  }
  const { requests } = createHarness({
    launchIntro: true,
    userAgent: MODERN_TV,
    extraWindow: appControl({ uri: "https://example.com/launcher", data: [] })
  });
  assert.equal(requests.length, 1);
});

test("startup failures reveal Retry immediately", () => {
  const { document, guard } = createHarness({});
  guard.scriptFailed("app.bundle.js");
  assert.equal(document.getElementById("nuvio-startup-splash"), null);
  assert.equal(buttons(document)[0].textContent, "Retry");
});

test("unsupported device controls are never covered by launch artwork", () => {
  const { document, guard } = createHarness({ platformVersion: "3.0", userAgent: "Chrome/47.0" });
  guard.runCompatibilityGate(options, () => {});
  assert.equal(document.getElementById("nuvio-startup-splash"), null);
  assert.equal(buttons(document)[0].textContent, "Close");
});
