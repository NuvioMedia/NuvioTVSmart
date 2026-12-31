import assert from "node:assert/strict";
import test from "node:test";

// An installer can rename the package id. It rewrites main.js too, but the
// self-update brings back the released main.js with the original service ids,
// which the TV does not know ("No matched application found").
globalThis.__NUVIO_PLATFORM__ = "tizen";
globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__ = true;
globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ID__ = "NuvioTV001.EngineFsService";
globalThis.__NUVIO_TIZEN_PLUGIN_SERVICE_ID__ = "NuvioTV001.PluginService";

let getCurrentApplication;
let installedPackage = "";
let startedService = "";

globalThis.tizen = {
  systeminfo: {
    getCapability(name) {
      return name.includes("platform.version") ? "9.0" : false;
    }
  },
  application: {
    getCurrentApplication: () => getCurrentApplication(),
    launch(serviceId, onSuccess, onFailure) {
      if (!serviceId.startsWith(`${installedPackage}.`)) {
        onFailure(new Error("No matched application found."));
        return;
      }
      startedService = serviceId;
      onSuccess();
    }
  }
};

globalThis.fetch = async () => {
  if (!startedService) throw new TypeError("Failed to fetch");
  const body = startedService.endsWith(".PluginService")
    ? { returnValue: true, service: "nuvio-plugin-network", protocolVersion: 1 }
    : { service: "enginefs" };
  return { ok: true, json: async () => body, clone: () => ({ json: async () => body }) };
};

const cases = [
  {
    name: "renamed package",
    installed: "RenamedPkg",
    application: () => ({ appInfo: { packageId: "RenamedPkg", id: "RenamedPkg.NuvioTV" } })
  },
  {
    name: "original package",
    installed: "NuvioTV001",
    application: () => ({ appInfo: { packageId: "NuvioTV001", id: "NuvioTV001.NuvioTV" } })
  },
  {
    name: "no package id",
    installed: "NuvioTV001",
    application: () => ({ appInfo: { id: "NuvioTV001.NuvioTV" } })
  },
  {
    name: "application API throws",
    installed: "NuvioTV001",
    application: () => {
      throw new Error("NotSupportedError");
    }
  }
];

for (const [index, { name, installed, application }] of cases.entries()) {
  for (const service of ["EngineFsService", "PluginService"]) {
    test(`${name}: starts ${installed}.${service}`, async () => {
      getCurrentApplication = application;
      installedPackage = installed;
      startedService = "";

      // A fresh module per case: a reachable PluginService stays cached.
      const module = await import(`../js/platform/tizen/tizen${service}.js?case=${index}`);
      const result = await module[`Tizen${service}`].ensureStarted({ purpose: "subtitle" });
      assert.equal(result.status, "success", result.detail);
      assert.equal(startedService, `${installed}.${service}`);
    });
  }
}
