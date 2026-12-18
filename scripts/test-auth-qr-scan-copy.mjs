import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadFactory(relPath, factoryName, internals) {
  const source = fs
    .readFileSync(path.join(rootDir, relPath), "utf8")
    .replace(/^import .*$/gm, "")
    .replace(/^export function/m, "function");
  const sandbox = {
    internals,
    console,
    Date,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Math,
    Set,
    Map,
    Promise
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${source}\nglobalThis.__factory = ${factoryName};`, sandbox);
  return sandbox.__factory;
}

test("signed-out QR sign-in card shows the scan instruction once", () => {
  const scanInstruction = "Scan the QR code or enter the short code in your browser.";
  const I18n = {
    t: (key) =>
      ({
        "auth.qr.cardTitle": "Account Login",
        "auth.qr.cardSubtitleSignedIn": "Your synced data",
        "auth.qr.cardSubtitleSignedOut": scanInstruction,
        "auth.qr.leftDescriptionSignedOut":
          "Use your phone to sign in with email/password. TV stays QR-only for faster login.",
        "auth.qr.scanInstruction": scanInstruction,
        "auth.qr.syncedData": "Your synced data",
        "auth.qr.waitingApproval": "Waiting for approval on your phone...",
        "auth.qr.back": "Back"
      })[key] || key
  };
  const internals = {
    Router: {},
    ScreenUtils: { show() {}, hide() {}, indexFocusables() {}, setInitialFocus() {} },
    AuthManager: {},
    I18n,
    renderBrandWordmarkImage: () => '<img class="qr-logo" alt="">',
    PluginManager: {},
    ProfileManager: {},
    ServerConfigurationStore: { getActive: () => ({ isCustom: false }) },
    WatchProgressStore: {},
    addonRepository: {},
    savedLibraryRepository: {},
    supportsEmailPasswordAuth: () => true,
    supportsTvLogin: () => true,
    connectedAccountIdentity: () => ({ email: "", userId: "" }),
    escapeHtml: (value) => String(value ?? ""),
    LocalStore: {},
    Platform: {},
    GUEST_QR_BYPASS_KEY: "skipAuthQrGate",
    focusNode: () => {}
  };

  const methods01 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-01-mount.js",
    "createAuthQrSignInScreenMethods01",
    internals
  )();
  const methods03 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-03-to-friendly-email-error.js",
    "createAuthQrSignInScreenMethods03",
    internals
  )();
  const container = { innerHTML: "", querySelector: () => null };
  const screen = {
    ...methods01,
    ...methods03,
    bindControls() {},
    container,
    isMounted: true,
    isLeaving: false,
    isSignedIn: false,
    onboardingMode: false,
    useEmailLogin: false,
    useQrLogin: true,
    email: "",
    password: "",
    emailError: "",
    qrResult: null,
    qrStatusText: "",
    isServerMenuOpen: false,
    showSignOutConfirmation: false,
    focusAfterRender: null,
    connectedStats: null,
    isConnectedStatsLoading: false,
    serverConfiguration: { isCustom: false },
    supportsEmailAuth: true,
    supportsQrAuth: true
  };

  screen.render();

  const matches = container.innerHTML.split(scanInstruction).length - 1;
  assert.equal(matches, 1, "the QR scan instruction should appear once");
});
