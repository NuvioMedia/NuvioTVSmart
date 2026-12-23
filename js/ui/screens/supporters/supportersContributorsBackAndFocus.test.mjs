import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import * as cheerio from "cheerio";

const originalDocument = globalThis.document;
const originalWindow = globalThis.window;
const originalHTMLElement = globalThis.HTMLElement;
const originalLocalStorage = globalThis.localStorage;
const originalNavigator = globalThis.navigator;
const storage = new Map();

function resetStorage() {
  storage.clear();
  globalThis.localStorage = {
    get length() {
      return storage.size;
    },
    key: (index) => Array.from(storage.keys())[index] ?? null,
    getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
    setItem: (key, value) => storage.set(String(key), String(value)),
    removeItem: (key) => storage.delete(String(key)),
    clear: () => storage.clear()
  };
}

let focusCalls = [];
let fakeBody = null;

function createDatasetProxy(attribs) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== "string") return undefined;
        const attrName = `data-${prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
        return attrName in attribs ? attribs[attrName] : undefined;
      },
      set(_target, prop, value) {
        if (typeof prop !== "string") return false;
        const attrName = `data-${prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
        attribs[attrName] = String(value);
        return true;
      },
      has(_target, prop) {
        if (typeof prop !== "string") return false;
        const attrName = `data-${prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
        return attrName in attribs;
      }
    }
  );
}

class FakeHTMLElement {
  constructor(tag = "div", el = null, $ = null, wrapperFor = null) {
    this.tagName = String(el?.name || tag).toUpperCase();
    this._el = el;
    this._$ = $;
    this._wrapperFor = wrapperFor;
    this.style = {};
    this.listeners = new Map();
    this.tabIndex = -1;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.clientHeight = 0;
    this.scrollHeight = 0;
    this.clientWidth = 0;
    this.scrollWidth = 0;
    if (el) {
      el.attribs = el.attribs || {};
      this.dataset = createDatasetProxy(el.attribs);
    } else {
      this._attribs = {};
      this.dataset = createDatasetProxy(this._attribs);
    }
  }

  get _attrMap() {
    return this._el ? this._el.attribs : this._attribs;
  }

  get parentElement() {
    if (!this._el || !this._wrapperFor) return null;
    const parent = this._el.parent;
    if (!parent || parent.type !== "tag") return null;
    return this._wrapperFor(parent);
  }

  get disabled() {
    return Object.prototype.hasOwnProperty.call(this._attrMap, "disabled");
  }

  set disabled(value) {
    if (value) {
      this._attrMap.disabled = "";
    } else {
      delete this._attrMap.disabled;
    }
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrMap, name) ? this._attrMap[name] : null;
  }

  setAttribute(name, value) {
    this._attrMap[name] = String(value);
  }

  removeAttribute(name) {
    delete this._attrMap[name];
  }

  get classList() {
    const getClasses = () =>
      new Set(
        String(this._attrMap.class || "")
          .split(/\s+/)
          .filter(Boolean)
      );
    const writeClasses = (set) => {
      if (set.size) {
        this._attrMap.class = Array.from(set).join(" ");
      } else {
        delete this._attrMap.class;
      }
    };
    return {
      add: (...names) => {
        const set = getClasses();
        names.forEach((n) => set.add(n));
        writeClasses(set);
      },
      remove: (...names) => {
        const set = getClasses();
        names.forEach((n) => set.delete(n));
        writeClasses(set);
      },
      contains: (name) => getClasses().has(name),
      toggle: (name, force) => {
        const set = getClasses();
        const next = force == null ? !set.has(name) : Boolean(force);
        if (next) set.add(name);
        else set.delete(name);
        writeClasses(set);
        return next;
      }
    };
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  focus() {
    focusCalls.push(this);
    // Simulate real browser/TV DOM behavior: focusing a disabled button leaves
    // activeElement unchanged (e.g. document.body).
    if (this.disabled) {
      return;
    }
    globalThis.document.activeElement = this;
  }

  closest(selector) {
    if (!this._el || !this._$ || !this._wrapperFor) return null;
    const match = this._$(this._el).closest(selector)[0];
    return match ? this._wrapperFor(match) : null;
  }

  scrollIntoView() {}
}

class FakeContainer extends FakeHTMLElement {
  constructor() {
    super("section");
    this._html = "";
    this._$ = cheerio.load("", null, false);
    this._nodeCache = new WeakMap();
  }

  _wrap(el) {
    if (!el) return null;
    let node = this._nodeCache.get(el);
    if (!node) {
      node = new FakeHTMLElement(el.name || "div", el, this._$, (target) => this._wrap(target));
      this._nodeCache.set(el, node);
    }
    return node;
  }

  set innerHTML(html) {
    this._html = String(html || "");
    this._$ = cheerio.load(this._html, null, false);
    this._nodeCache = new WeakMap();
  }

  get innerHTML() {
    return this._html;
  }

  get childNodes() {
    return this._$.root().children().toArray();
  }

  replaceChildren() {
    this.innerHTML = "";
  }

  querySelectorAll(selector) {
    return this._$(selector)
      .toArray()
      .map((el) => this._wrap(el));
  }

  querySelector(selector) {
    const match = this._$(selector)[0];
    return match ? this._wrap(match) : null;
  }

  contains(target) {
    if (target === this) return true;
    if (!target?._el) return false;
    return this._$.root().find("*").toArray().includes(target._el);
  }
}

let container;

function setupDom() {
  focusCalls = [];
  container = new FakeContainer();
  fakeBody = new FakeHTMLElement("body");
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, "navigator", {
      value: { userAgent: "node" },
      configurable: true
    });
  }
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { href: "" },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    open: () => {}
  };
  globalThis.document = {
    body: fakeBody,
    activeElement: fakeBody,
    documentElement: new FakeHTMLElement("html"),
    createElement: (tag) => new FakeHTMLElement(tag),
    getElementById: (id) => (id === "supportersContributors" ? container : null),
    addEventListener: () => {},
    removeEventListener: () => {},
    contains: () => true
  };
}

resetStorage();
setupDom();

const { I18n } = await import("../../../i18n/index.js");
const { Router } = await import("../../navigation/routerState.js");
const { QrCodeGenerator } = await import("../../../core/qr/qrCodeGenerator.js");
const { MembershipOverviewRepository } =
  await import("../../../data/remote/supabase/membershipOverviewRepository.js");
const { MembershipCheckoutRepository } =
  await import("../../../data/repository/membershipCheckoutRepository.js");
const { SupportersContributorsScreen } = await import("./supportersContributorsScreen.js");

const originalI18nT = I18n.t;
const originalRouterBack = Router.back;
const originalRouterGetCurrent = Router.getCurrent;
const originalQrGenerate = QrCodeGenerator.generate;
const originalMembershipGetState = MembershipOverviewRepository.getState;

let routerBackCalls = 0;

function resetScreenState() {
  SupportersContributorsScreen.container = container;
  SupportersContributorsScreen.selectedTab = "contributors";
  SupportersContributorsScreen.focusKey = "tab:contributors";
  SupportersContributorsScreen.showMembershipQr = false;
  SupportersContributorsScreen.dialog = null;
  SupportersContributorsScreen.routeEnterPending = false;
  SupportersContributorsScreen.routeEnterTimer = null;
  SupportersContributorsScreen.scrollTops = {};
  SupportersContributorsScreen.preserveListScrollAfterFocus = false;
  SupportersContributorsScreen.membershipState = {
    overview: { status: "inactive", subscriptionActive: false, active: false },
    isLoading: false,
    isRefreshing: false,
    hasError: false
  };
  SupportersContributorsScreen.state = {
    supporters: { loading: false, loaded: true, items: [], error: null },
    sponsors: {
      loading: false,
      loaded: true,
      items: [
        { name: "Sponsor Without URL", channelUrl: "" },
        { name: "Sponsor With URL", channelUrl: "https://example.com/sponsor" }
      ],
      error: null
    },
    contributors: {
      loading: false,
      loaded: true,
      items: [
        { name: "WhiteGiso", githubLogin: "whitegiso", profileUrl: "", avatarUrl: "" },
        { name: "Plain Contributor", githubLogin: "plainuser", profileUrl: "", avatarUrl: "" },
        {
          name: "Linked Contributor",
          githubLogin: "linkeduser",
          profileUrl: "https://github.com/linkeduser",
          avatarUrl: ""
        }
      ],
      error: null
    }
  };
}

beforeEach(() => {
  resetStorage();
  setupDom();
  routerBackCalls = 0;

  I18n.t = (_key, _params, options) =>
    typeof options === "string" ? options : options?.fallback || _key;
  Router.back = async () => {
    routerBackCalls += 1;
  };
  Router.getCurrent = () => "supportersContributors";
  QrCodeGenerator.generate = () => {};
  MembershipOverviewRepository.getState = () => ({
    overview: { status: "inactive", subscriptionActive: false, active: false },
    isLoading: false,
    isRefreshing: false,
    hasError: false
  });

  resetScreenState();
});

after(() => {
  I18n.t = originalI18nT;
  Router.back = originalRouterBack;
  Router.getCurrent = originalRouterGetCurrent;
  QrCodeGenerator.generate = originalQrGenerate;
  MembershipOverviewRepository.getState = originalMembershipGetState;
  globalThis.document = originalDocument;
  globalThis.window = originalWindow;
  globalThis.HTMLElement = originalHTMLElement;
  globalThis.localStorage = originalLocalStorage;
  if (originalNavigator !== undefined) {
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true
    });
  }
});

test("opening sponsor dialog with disabled primary button focuses dialog:close instead of disabled primary", async () => {
  SupportersContributorsScreen.selectedTab = "sponsors";
  SupportersContributorsScreen.focusKey = "item:sponsors:0";
  await SupportersContributorsScreen.render();

  focusCalls = [];
  globalThis.document.activeElement = fakeBody;

  const card = container.querySelector('.focusable[data-focus-key="item:sponsors:0"]');
  assert.ok(card, "sponsor card must render");
  await SupportersContributorsScreen.activateTarget(card);

  const primaryBtn = container.querySelector('[data-focus-key="dialog:primary"]');
  const closeBtn = container.querySelector('[data-focus-key="dialog:close"]');
  assert.ok(primaryBtn, "disabled primary button must still render");
  assert.equal(primaryBtn.disabled, true);
  assert.equal(primaryBtn.getAttribute("aria-disabled"), "true");
  assert.equal(
    primaryBtn.classList.contains("focused"),
    false,
    "disabled primary must not be marked focused"
  );
  assert.equal(
    focusCalls.includes(primaryBtn),
    false,
    "applyFocus must never call focus() on disabled dialog:primary"
  );

  assert.ok(closeBtn, "dialog:close must render");
  assert.equal(
    closeBtn.classList.contains("focused"),
    true,
    "dialog:close must receive .focused class"
  );
  assert.equal(globalThis.document.activeElement, closeBtn, "DOM focus must land on dialog:close");
  assert.equal(SupportersContributorsScreen.focusKey, "dialog:close");
});

test("opening contributor dialog with disabled primary button focuses dialog:kofi when available, or dialog:close otherwise", async () => {
  SupportersContributorsScreen.selectedTab = "contributors";
  SupportersContributorsScreen.focusKey = "item:contributors:0";
  await SupportersContributorsScreen.render();

  // Contributor with Ko-fi link and missing profileUrl -> focus dialog:kofi
  focusCalls = [];
  globalThis.document.activeElement = fakeBody;

  const kofiCard = container.querySelector('.focusable[data-focus-key="item:contributors:0"]');
  await SupportersContributorsScreen.activateTarget(kofiCard);

  const kofiPrimary = container.querySelector('[data-focus-key="dialog:primary"]');
  const kofiBtn = container.querySelector('[data-focus-key="dialog:kofi"]');
  assert.equal(kofiPrimary.disabled, true);
  assert.equal(kofiPrimary.classList.contains("focused"), false);
  assert.equal(focusCalls.includes(kofiPrimary), false);
  assert.ok(kofiBtn, "dialog:kofi must render for contributor with Ko-fi link");
  assert.equal(kofiBtn.classList.contains("focused"), true);
  assert.equal(globalThis.document.activeElement, kofiBtn);
  assert.equal(SupportersContributorsScreen.focusKey, "dialog:kofi");

  // Dismiss and open contributor without Ko-fi link and missing profileUrl -> focus dialog:close
  await SupportersContributorsScreen.handleBack();
  focusCalls = [];
  globalThis.document.activeElement = fakeBody;

  const plainCard = container.querySelector('.focusable[data-focus-key="item:contributors:1"]');
  await SupportersContributorsScreen.activateTarget(plainCard);

  const plainPrimary = container.querySelector('[data-focus-key="dialog:primary"]');
  const plainClose = container.querySelector('[data-focus-key="dialog:close"]');
  assert.equal(plainPrimary.disabled, true);
  assert.equal(plainPrimary.classList.contains("focused"), false);
  assert.equal(focusCalls.includes(plainPrimary), false);
  assert.equal(container.querySelector('[data-focus-key="dialog:kofi"]'), null);
  assert.equal(plainClose.classList.contains("focused"), true);
  assert.equal(globalThis.document.activeElement, plainClose);
  assert.equal(SupportersContributorsScreen.focusKey, "dialog:close");
});

test("opening sponsor or contributor dialog with valid URL still focuses enabled dialog:primary", async () => {
  SupportersContributorsScreen.selectedTab = "contributors";
  SupportersContributorsScreen.focusKey = "item:contributors:2";
  await SupportersContributorsScreen.render();

  focusCalls = [];
  globalThis.document.activeElement = fakeBody;

  const linkedCard = container.querySelector('.focusable[data-focus-key="item:contributors:2"]');
  await SupportersContributorsScreen.activateTarget(linkedCard);

  const primaryBtn = container.querySelector('[data-focus-key="dialog:primary"]');
  assert.equal(primaryBtn.disabled, false);
  assert.equal(primaryBtn.classList.contains("focused"), true);
  assert.equal(globalThis.document.activeElement, primaryBtn);
  assert.equal(SupportersContributorsScreen.focusKey, "dialog:primary");
});

test("applyFocus skips aria-disabled='true' elements on both selector and fallbackSelector", async () => {
  SupportersContributorsScreen.selectedTab = "contributors";
  SupportersContributorsScreen.dialog = {
    type: "contributors",
    item: SupportersContributorsScreen.state.contributors.items[0],
    returnFocusKey: "item:contributors:0",
    showSupportQr: false
  };
  await SupportersContributorsScreen.render();

  // Simulate primary having only aria-disabled="true" (no disabled attribute) AND kofi having aria-disabled="true"
  const primaryBtn = container.querySelector('[data-focus-key="dialog:primary"]');
  const kofiBtn = container.querySelector('[data-focus-key="dialog:kofi"]');
  const closeBtn = container.querySelector('[data-focus-key="dialog:close"]');
  primaryBtn.disabled = false;
  primaryBtn.setAttribute("aria-disabled", "true");
  kofiBtn.setAttribute("aria-disabled", "true");

  focusCalls = [];
  globalThis.document.activeElement = fakeBody;
  SupportersContributorsScreen.focusKey = "dialog:primary";
  SupportersContributorsScreen.applyFocus();

  assert.equal(focusCalls.includes(primaryBtn), false);
  assert.equal(focusCalls.includes(kofiBtn), false);
  assert.equal(closeBtn.classList.contains("focused"), true);
  assert.equal(globalThis.document.activeElement, closeBtn);
  assert.equal(SupportersContributorsScreen.focusKey, "dialog:close");
});

test("consumeBackRequest dismisses active dialog and showMembershipQr and returns synchronous false when idle", async () => {
  SupportersContributorsScreen.selectedTab = "sponsors";
  SupportersContributorsScreen.focusKey = "item:sponsors:0";
  await SupportersContributorsScreen.render();

  // 1. Active dialog -> returns synchronous true and dismisses dialog without calling Router.back()
  const card = container.querySelector('.focusable[data-focus-key="item:sponsors:0"]');
  await SupportersContributorsScreen.activateTarget(card);
  assert.ok(SupportersContributorsScreen.dialog, "dialog must be active");

  const dialogConsumed = SupportersContributorsScreen.consumeBackRequest();
  assert.strictEqual(
    dialogConsumed,
    true,
    "consumeBackRequest must return synchronous true for active dialog"
  );
  assert.equal(SupportersContributorsScreen.dialog, null, "dialog must be cleared immediately");
  assert.equal(SupportersContributorsScreen.focusKey, "item:sponsors:0");
  await Promise.resolve();
  assert.equal(
    container.querySelector(".supporters-dialog"),
    null,
    "dialog DOM must be dismissed after render"
  );
  assert.equal(routerBackCalls, 0);

  // 2. Active showMembershipQr -> returns synchronous true and hides QR panel without calling Router.back()
  const showQrBtn = container.querySelector('[data-action="showMembershipQr"]');
  assert.ok(showQrBtn, "membership primary action button must render");
  await SupportersContributorsScreen.activateTarget(showQrBtn);
  assert.equal(SupportersContributorsScreen.showMembershipQr, true);

  const qrConsumed = SupportersContributorsScreen.consumeBackRequest();
  assert.strictEqual(
    qrConsumed,
    true,
    "consumeBackRequest must return synchronous true for active membership QR"
  );
  assert.equal(SupportersContributorsScreen.showMembershipQr, false);
  assert.equal(SupportersContributorsScreen.focusKey, "membership:action");
  await Promise.resolve();
  assert.equal(routerBackCalls, 0);

  // 3. Idle -> returns synchronous false so caller/FocusEngine can route back
  const idleConsumed = SupportersContributorsScreen.consumeBackRequest();
  assert.strictEqual(
    idleConsumed,
    false,
    "consumeBackRequest must return synchronous false when idle"
  );
  assert.equal(routerBackCalls, 0);
});

test("the membership QR waits for its link, shows the code and refreshes when closed", async () => {
  const originalWatch = MembershipCheckoutRepository.watchLinks;
  const originalRefresh = MembershipOverviewRepository.refresh;
  let publish = null;
  let stops = 0;
  let refreshes = 0;
  MembershipCheckoutRepository.watchLinks = (listener) => {
    publish = listener;
    listener(null);
    return () => {
      stops += 1;
    };
  };
  MembershipOverviewRepository.refresh = async () => {
    refreshes += 1;
  };
  try {
    SupportersContributorsScreen.hasShownMembershipQr = false;
    await SupportersContributorsScreen.render();
    assert.equal(container.querySelector('[data-action="refreshMembership"]'), null);
    await SupportersContributorsScreen.activateTarget(
      container.querySelector('[data-action="showMembershipQr"]')
    );
    assert.equal(container.querySelector(".supporters-membership-qr"), null);
    assert.ok(container.querySelector(".supporters-qr-loading"));

    publish({ url: "https://nuvio.tv/support/tv#abc", reference: "1248" });
    await Promise.resolve();
    const canvas = container.querySelector(".supporters-membership-qr");
    assert.equal(canvas.getAttribute("data-qr-content"), "https://nuvio.tv/support/tv#abc");
    assert.ok(container.querySelector(".supporters-qr-reference"));

    await SupportersContributorsScreen.handleBack();
    assert.equal(SupportersContributorsScreen.showMembershipQr, false);
    assert.equal(SupportersContributorsScreen.membershipLink, null);
    assert.deepEqual([stops, refreshes, routerBackCalls], [1, 1, 0]);
    assert.ok(container.querySelector('[data-action="refreshMembership"]'));
  } finally {
    MembershipCheckoutRepository.watchLinks = originalWatch;
    MembershipOverviewRepository.refresh = originalRefresh;
    SupportersContributorsScreen.hasShownMembershipQr = false;
  }
});
