import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { Platform } from "../../platform/index.js";
import {
  activateReadyUpdate,
  automaticUpdatesEnabled,
  getReadyUpdate,
  isSelfUpdateSupported,
  scheduleUpdateChecks,
  setAutomaticUpdates,
  stageSelfUpdate,
  takeAppliedUpdateNotice
} from "./tizenSelfUpdate.js";

const encoder = new TextEncoder();
const sha256 = (bytes) => createHash("sha256").update(Buffer.from(bytes)).digest("hex");

function makeLoader({
  state = {},
  running = "1.7.0",
  persisted = true,
  fromUpdate = false,
  dir = "",
  writeResult = true,
  shell = 2
} = {}) {
  let current = JSON.parse(JSON.stringify(state));
  globalThis.NuvioUpdateLoader = {
    shell,
    persisted,
    packageBase: "file:///pkg/",
    running,
    dir,
    fromUpdate,
    read: () => JSON.parse(JSON.stringify(current)),
    write: (next) => {
      if (!writeResult) return false;
      current = JSON.parse(JSON.stringify(next));
      return true;
    },
    compare: (a, b) => {
      const left = String(a).split(".").map(Number);
      const right = String(b).split(".").map(Number);
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const x = left[index] || 0;
        const y = right[index] || 0;
        if (x !== y) return x > y ? 1 : -1;
      }
      return 0;
    }
  };
  return {
    set: (next) => {
      current = JSON.parse(JSON.stringify(next));
    },
    get: () => JSON.parse(JSON.stringify(current))
  };
}

function createHost({ hidden = false, onLine = true } = {}) {
  let sequence = 0;
  const timers = [];
  const listeners = {};
  const host = {
    document: {
      hidden,
      addEventListener: (type, fn) => {
        listeners[`document:${type}`] = fn;
      }
    },
    navigator: { onLine },
    setTimeout: (fn, delay) => {
      const id = ++sequence;
      timers.push({ id, fn, delay, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const timer = timers.find((entry) => entry.id === id);
      if (timer) timer.cleared = true;
    },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    listeners,
    pending: () => timers.filter((entry) => !entry.cleared).at(-1) || null,
    async firePending() {
      const timer = host.pending();
      assert.ok(timer, "expected a scheduled update check");
      timer.cleared = true;
      await timer.fn();
    }
  };
  return host;
}

test("automatic installs default off and the toggle persists while keeping a ready download", (t) => {
  const events = [];
  globalThis.dispatchEvent = (event) => events.push(event.type);
  t.after(() => {
    delete globalThis.NuvioUpdateLoader;
    delete globalThis.dispatchEvent;
  });
  const loader = makeLoader({
    state: { ready: { version: "1.7.1", dir: "file:///p/1.7.1/" } }
  });
  assert.equal(automaticUpdatesEnabled(), false);
  setAutomaticUpdates(true);
  assert.equal(automaticUpdatesEnabled(), true);
  assert.equal(loader.get().autoInstall, true);
  assert.equal(loader.get().ready.version, "1.7.1");
  assert.deepEqual(events, ["nuvio-update-preference"]);
  setAutomaticUpdates(false);
  assert.equal(automaticUpdatesEnabled(), false);
  assert.equal(loader.get().autoInstall, false);
  assert.equal(loader.get().ready.version, "1.7.1");
  assert.deepEqual(events, ["nuvio-update-preference", "nuvio-update-preference"]);
});

test("self-update needs Tizen, shell 2, persisted state and filesystem access", (t) => {
  const previous = Platform.current;
  t.after(() => {
    Platform.current = previous;
    delete globalThis.NuvioUpdateLoader;
    delete globalThis.tizen;
  });
  Platform.current = { name: "tizen" };
  globalThis.tizen = { filesystem: { openFile() {} } };
  makeLoader({ state: {} });
  assert.equal(isSelfUpdateSupported(), true);
  globalThis.NuvioUpdateLoader.persisted = false;
  assert.equal(isSelfUpdateSupported(), false);
  globalThis.NuvioUpdateLoader.persisted = true;
  Platform.current = { name: "webos" };
  assert.equal(isSelfUpdateSupported(), false);
});

test("the applied update notice is shown once and not persisted when storage fails", (t) => {
  t.after(() => delete globalThis.NuvioUpdateLoader);
  const loader = makeLoader({
    fromUpdate: true,
    running: "1.7.1",
    dir: "file:///p/1.7.1/",
    state: { next: { version: "1.7.1", title: "Nuvio 1.7.1", notes: "notes" }, announced: null }
  });
  const notice = takeAppliedUpdateNotice();
  assert.equal(notice.tag, "1.7.1");
  assert.equal(notice.title, "Nuvio 1.7.1");
  assert.equal(notice.auto, false);
  assert.equal(loader.get().announced, "1.7.1");
  assert.equal(takeAppliedUpdateNotice(), null);
  makeLoader({
    fromUpdate: true,
    running: "1.7.1",
    state: { next: { version: "1.7.1" }, announced: null },
    writeResult: false
  });
  assert.equal(takeAppliedUpdateNotice(), null);
});

test("periodic checks run every 12 hours and back off after errors", async (t) => {
  t.after(() => delete globalThis.NuvioUpdateLoader);
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => {
    console.warn = warn;
  });
  makeLoader({ state: {} });
  let calls = 0;
  const host = createHost();
  await scheduleUpdateChecks(
    async () => {
      calls += 1;
    },
    () => false,
    host,
    { isEnabled: () => true }
  );
  assert.equal(calls, 1);
  assert.equal(host.pending().delay, 12 * 3600 * 1000);

  const failing = createHost();
  let failures = 0;
  await scheduleUpdateChecks(
    async () => {
      failures += 1;
      throw new Error("offline");
    },
    () => false,
    failing,
    { isEnabled: () => true }
  );
  assert.equal(failures, 1);
  assert.equal(failing.pending().delay, 60 * 1000);
  await failing.firePending();
  assert.equal(failures, 2);
  assert.equal(failing.pending().delay, 120 * 1000);
});

test("checks wait for playback, foreground, connectivity and the automatic updates flag", async (t) => {
  t.after(() => delete globalThis.NuvioUpdateLoader);
  const loader = makeLoader({ state: { autoInstall: true } });
  let calls = 0;
  const count = async () => {
    calls += 1;
  };

  let busy = true;
  const playback = createHost();
  await scheduleUpdateChecks(count, () => busy, playback);
  assert.equal(calls, 0);
  assert.equal(playback.pending().delay, 30000);
  busy = false;
  await playback.firePending();
  assert.equal(calls, 1);

  const hidden = createHost({ hidden: true });
  await scheduleUpdateChecks(count, () => false, hidden);
  assert.equal(calls, 1);
  assert.equal(hidden.pending(), null);
  hidden.document.hidden = false;
  hidden.listeners["document:visibilitychange"]();
  assert.equal(hidden.pending().delay, 1000);
  await hidden.firePending();
  assert.equal(calls, 2);

  const offline = createHost({ onLine: false });
  await scheduleUpdateChecks(count, () => false, offline);
  assert.equal(calls, 2);
  assert.equal(offline.pending(), null);
  offline.navigator.onLine = true;
  offline.listeners.online();
  assert.equal(offline.pending().delay, 1000);
  await offline.firePending();
  assert.equal(calls, 3);

  loader.set({ autoInstall: false });
  const paused = createHost();
  await scheduleUpdateChecks(count, () => false, paused);
  assert.equal(calls, 3);
  assert.equal(paused.pending(), null);
  loader.set({ autoInstall: true });
  paused.listeners["nuvio-update-preference"]();
  assert.equal(paused.pending().delay, 1000);
  await paused.firePending();
  assert.equal(calls, 4);
});

function createStageFixture({
  remoteVersion = "1.7.1",
  corruptResume = true,
  existingGoodMain = true,
  shell = 2,
  changedService = false
} = {}) {
  const store = {};
  const dirs = new Set([
    "wgt-private",
    "wgt-private/nuvio-update",
    `wgt-private/nuvio-update/${remoteVersion}`
  ]);
  const copies = [];
  const put = (path, text) => {
    store[path] = encoder.encode(text);
  };
  const entry = (text) => {
    const bytes = encoder.encode(text);
    return [sha256(bytes), bytes.length];
  };
  const payload = {
    "main.js": "m",
    "boot-guard.js": "b",
    "app.bundle.js": "a",
    "res/bad.json": "ok!"
  };
  for (const [path, text] of Object.entries(payload)) put(`pkg/${path}`, text);
  const files = {};
  for (const [path, text] of Object.entries(payload)) files[path] = entry(text);
  const remoteManifest = {
    version: remoteVersion,
    minShell: 2,
    shellHash: "shell",
    files: changedService ? { ...files, "services/tizen/new.cjs": entry("new") } : files
  };
  const installedManifest = {
    version: "1.7.0",
    minShell: 2,
    shellHash: "shell",
    files
  };
  const manifestBytes = encoder.encode(JSON.stringify(remoteManifest));
  put("pkg/update.json", JSON.stringify(installedManifest));
  const manifestDigest = sha256(manifestBytes);
  const manifestUrl = `https://updates.example/${remoteVersion}/update.json`;
  if (corruptResume) {
    put(`wgt-private/nuvio-update/${remoteVersion}/res/bad.json`, "bad");
    dirs.add(`wgt-private/nuvio-update/${remoteVersion}/res`);
  }
  if (changedService) {
    put(`wgt-private/nuvio-update/${remoteVersion}/services/tizen/new.cjs`, "new");
  }
  if (existingGoodMain) {
    put(`wgt-private/nuvio-update/${remoteVersion}/main.js`, payload["main.js"]);
  }
  const state = {
    packageVersion: "1.7.0",
    staging: { version: remoteVersion, digest: manifestDigest }
  };
  const loader = makeLoader({ state, shell });
  globalThis.tizen = {
    filesystem: {
      openFile: () => ({ writeString() {}, close() {} }),
      resolve() {},
      pathExists: () => true
    },
    systeminfo: {
      getPropertyValue: (name, success) => {
        assert.equal(name, "STORAGE");
        success({ units: [{ type: "INTERNAL", availableCapacity: 200 * 1024 * 1024 }] });
      }
    }
  };
  class FakeXHR {
    constructor() {
      this.status = 0;
      this.response = null;
      this.onload = null;
      this.onerror = null;
      this.onprogress = null;
    }
    open(method, url) {
      this.url = url;
    }
    setRequestHeader() {}
    abort() {
      this.onerror?.();
    }
    respond(status, bytes) {
      const copy = Uint8Array.from(bytes);
      this.status = status;
      this.response = copy.buffer;
      this.onload?.();
    }
    send() {
      queueMicrotask(() => {
        if (this.url === manifestUrl) {
          this.respond(200, manifestBytes);
          return;
        }
        if (this.url.startsWith("file:///")) {
          const key = this.url.slice("file:///".length);
          if (Object.prototype.hasOwnProperty.call(store, key)) {
            this.respond(200, store[key]);
          } else if (this.onerror) {
            this.onerror();
          }
          return;
        }
        if (this.onerror) this.onerror();
      });
    }
  }
  const fakeFs = {
    ensureDirectory: async (path) => {
      dirs.add(path);
    },
    writeFile: async (path, bytes) => {
      store[path] = Uint8Array.from(bytes);
    },
    removeDirectory: async (path) => {
      for (const key of Object.keys(store)) {
        if (key === path || key.startsWith(path + "/")) delete store[key];
      }
      for (const dir of [...dirs]) {
        if (dir === path || dir.startsWith(path + "/")) dirs.delete(dir);
      }
    },
    listDirectories: async (path) => {
      return [...dirs]
        .filter((dir) => dir.startsWith(path + "/") && !dir.slice(path.length + 1).includes("/"))
        .map((dir) => dir.slice(path.length + 1));
    },
    toUri: async (path) => `file:///${path}/`,
    copyFile: async (source, target) => {
      const key = source.startsWith("wgt-package/")
        ? `pkg/${source.slice("wgt-package/".length)}`
        : source;
      if (!Object.prototype.hasOwnProperty.call(store, key))
        throw new Error("Missing source " + key);
      store[target] = Uint8Array.from(store[key]);
      copies.push(target);
    }
  };
  const update = {
    tag: remoteVersion,
    title: remoteVersion,
    notes: "",
    tizenPackage: {
      url: `https://updates.example/${remoteVersion}/package.wgt`,
      size: 1,
      sha256: "0".repeat(64),
      manifest: { url: manifestUrl, size: manifestBytes.length, sha256: manifestDigest }
    }
  };
  return { update, store, copies, loader, fakeFs, FakeXHR, manifestBytes, manifestDigest };
}

function setupStageTest(t) {
  const previousPlatform = Platform.current;
  const previousXHR = globalThis.XMLHttpRequest;
  t.after(() => {
    Platform.current = previousPlatform;
    if (previousXHR === undefined) delete globalThis.XMLHttpRequest;
    else globalThis.XMLHttpRequest = previousXHR;
    delete globalThis.NuvioUpdateLoader;
    delete globalThis.tizen;
  });
  Platform.current = { name: "tizen" };
}

test("a resumed update rechecks saved files and rewrites a corrupted one", async (t) => {
  setupStageTest(t);
  const fixture = createStageFixture();
  globalThis.XMLHttpRequest = fixture.FakeXHR;
  await stageSelfUpdate(fixture.update, { isBusy: () => false, fs: fixture.fakeFs });
  const state = fixture.loader.get();
  assert.equal(state.staging, null);
  assert.equal(state.ready.version, "1.7.1");
  assert.equal(state.ready.digest, fixture.manifestDigest);
  assert.equal(state.ready.services, false);
  assert.equal(state.ready.shellChanged, false);
  assert.equal(state.ready.bundleRuntime, "modern");
  assert.equal(getReadyUpdate("1.7.1").version, "1.7.1");
  activateReadyUpdate({ auto: false });
  assert.equal(fixture.loader.get().ready, null);
  assert.equal(fixture.loader.get().next.version, "1.7.1");
  assert.equal(fixture.loader.get().next.auto, false);
  const target = "wgt-private/nuvio-update/1.7.1/res/bad.json";
  assert.equal(new TextDecoder().decode(fixture.store[target]), "ok!");
  assert.ok(fixture.copies.includes(target));
  assert.ok(!fixture.copies.includes("wgt-private/nuvio-update/1.7.1/main.js"));
  assert.equal(
    sha256(fixture.store["wgt-private/nuvio-update/1.7.1/update.json"]),
    fixture.manifestDigest
  );
});

test("changed services are staged without openFile only behind a shell that can select them", async (t) => {
  setupStageTest(t);
  for (const shell of [2, 3]) {
    const fixture = createStageFixture({ shell, changedService: true });
    delete globalThis.tizen.filesystem.openFile;
    globalThis.XMLHttpRequest = fixture.FakeXHR;
    await stageSelfUpdate(fixture.update, { isBusy: () => false, fs: fixture.fakeFs });
    const { ready } = fixture.loader.get();
    assert.equal(ready.services, shell === 3);
    assert.equal(ready.shellChanged, shell === 2);
  }
});

test("a staged update records the bundle runtime the next boot will load", async (t) => {
  setupStageTest(t);
  const fixture = createStageFixture();
  globalThis.XMLHttpRequest = fixture.FakeXHR;
  globalThis.NuvioBootGuard = {
    isLegacyBundleRuntime: () => true,
    isLegacyBundleRuntimeForEngine: () => false
  };
  t.after(() => delete globalThis.NuvioBootGuard);
  await stageSelfUpdate(fixture.update, { isBusy: () => false, fs: fixture.fakeFs });
  assert.equal(fixture.loader.get().ready.bundleRuntime, "modern");
});

test("stage rejects downgrades so only the installer can install them", async (t) => {
  setupStageTest(t);
  const fixture = createStageFixture({
    remoteVersion: "1.6.9",
    corruptResume: false,
    existingGoodMain: false
  });
  globalThis.XMLHttpRequest = fixture.FakeXHR;
  await assert.rejects(
    stageSelfUpdate(fixture.update, { isBusy: () => false, fs: fixture.fakeFs }),
    (error) => {
      assert.match(error.message, /Use Installer for a downgrade/);
      assert.equal(error.permanent, true);
      return true;
    }
  );
});

test("scheduled checks still install automatically when the update banner is off", async (t) => {
  const previousPlatform = Platform.current;
  const previousLoader = globalThis.NuvioUpdateLoader;
  const previousTizen = globalThis.tizen;
  const previousFetch = globalThis.fetch;
  const previousDocument = globalThis.document;
  const previousAddEventListener = globalThis.addEventListener;
  const previousSetTimeout = globalThis.setTimeout;
  const previousWarn = console.warn;
  const realSetTimeout = globalThis.setTimeout;
  const timers = [];
  const stored = new Map([["app_update_banner_enabled", "false"]]);
  const classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  const style = { setProperty() {}, removeProperty() {} };
  const makeElement = () => ({
    id: "",
    className: "",
    dataset: {},
    style: { ...style },
    classList: { ...classList },
    addEventListener() {},
    appendChild() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ height: 0, width: 0, left: 0, top: 0 }),
    setAttribute() {},
    innerHTML: "",
    textContent: ""
  });
  const listeners = {};
  globalThis.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: (key) => stored.delete(key),
    clear: () => stored.clear()
  };
  globalThis.document = {
    hidden: false,
    documentElement: { style: { ...style }, classList: { ...classList } },
    body: { classList: { ...classList }, appendChild() {} },
    createElement: makeElement,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {}
  };
  globalThis.addEventListener = (type, fn) => {
    listeners[type] = fn;
  };
  globalThis.setTimeout = (fn, ms, ...args) => {
    const handle = realSetTimeout(fn, ms, ...args);
    if (Number(ms) >= 1000) {
      handle.unref?.();
      timers.push(handle);
    }
    return handle;
  };
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      json: async () => ({
        tag_name: "1.7.1",
        name: "1.7.1",
        body: "",
        html_url: "",
        assets: []
      })
    };
  };
  const state = { autoInstall: true };
  globalThis.NuvioUpdateLoader = {
    shell: 2,
    persisted: true,
    fromUpdate: false,
    packageBase: "file:///pkg/",
    running: "1.6.4",
    read: () => JSON.parse(JSON.stringify(state)),
    write: (next) => {
      Object.keys(state).forEach((key) => delete state[key]);
      Object.assign(state, next);
      return true;
    },
    compare: (a, b) => {
      const left = String(a).split(".").map(Number);
      const right = String(b).split(".").map(Number);
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const diff = (left[index] || 0) - (right[index] || 0);
        if (diff !== 0) return diff > 0 ? 1 : -1;
      }
      return 0;
    }
  };
  globalThis.tizen = { filesystem: { openFile() {}, resolve() {} } };
  console.warn = () => {};
  Platform.current = { name: "tizen" };
  t.after(() => {
    timers.forEach((handle) => clearTimeout(handle));
    Platform.current = previousPlatform;
    globalThis.setTimeout = previousSetTimeout;
    console.warn = previousWarn;
    globalThis.fetch = previousFetch;
    globalThis.document = previousDocument;
    globalThis.addEventListener = previousAddEventListener;
    globalThis.tizen = previousTizen;
    globalThis.NuvioUpdateLoader = previousLoader;
    if (previousTizen === undefined) delete globalThis.tizen;
    if (previousLoader === undefined) delete globalThis.NuvioUpdateLoader;
    delete globalThis.localStorage;
  });

  const { initUpdateController } = await import("./updateController.js");
  initUpdateController({
    currentVersion: "1.6.4",
    isBusy: () => false,
    isPlayerRoute: () => false
  });
  for (let attempt = 0; attempt < 50 && fetchCalls === 0; attempt += 1) {
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
  assert.equal(fetchCalls, 1);
});
