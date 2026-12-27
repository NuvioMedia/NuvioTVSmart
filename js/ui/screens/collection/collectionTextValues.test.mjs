import assert from "node:assert/strict";
import { test } from "node:test";

const MESSAGES = {
  collections_folder_count: "%1$d folder(s)",
  collections_delete_confirm_subtitle:
    'This will permanently delete "%1$s". This cannot be undone.',
  collections_editor_delete_folder_subtitle:
    'This will permanently delete "%1$s" and its contents.',
  collections_editor_source_count: "%1$d source(s)",
  collections_editor_shape_poster: "Poster",
  collection_editor_folder_count_one: "%1$d item",
  collection_editor_folder_count_other: "%1$d items",
  collections_editor_addon_missing: "Addon not installed: %1$s",
  usenet_priority_value: "Priority %1$d",
  settings_fusion_badges_summary: "%1$d/%2$d URLs, %3$d active Fusion badges"
};

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key))
};
const element = () => ({
  classList: { contains: () => false, add() {}, remove() {}, toggle() {} },
  style: {},
  dataset: {},
  innerHTML: "",
  querySelector: () => null,
  querySelectorAll: () => [],
  appendChild() {},
  setAttribute() {},
  addEventListener() {},
  removeEventListener() {},
  contains: () => false,
  remove() {},
  focus() {}
});
globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { href: "" } };
globalThis.document = {
  ...element(),
  body: element(),
  documentElement: element(),
  createElement: element,
  getElementById: () => null
};
globalThis.XMLHttpRequest = class {
  open() {}
  send() {
    this.status = 200;
    this.responseText = JSON.stringify(MESSAGES);
    this.onload();
  }
};

const { I18n } = await import("../../../i18n/index.js");
await I18n.init("en");
const { CollectionsStore } = await import("../../../data/local/collectionsStore.js");
const { CollectionsScreen } = await import("./collectionsScreen.js");
const { CollectionEditorScreen } = await import("./collectionEditorScreen.js");
const { NuvioDialog } = await import("../../components/nuvioDialog.js");
const { openPhoneConfig } = await import("../settings/phoneConfigSession.js");
const { PluginServiceClient } = await import("../../../platform/pluginServiceClient.js");

const source = { provider: "addon", addonId: "gone", type: "movie", catalogId: "1", title: "A" };
const folder = (id, title = id) => ({ id, title, tileShape: "POSTER", sources: [source] });
NuvioDialog.prototype.mount = function () {
  return this;
};

test("the collection list and its delete question show the count and the name", () => {
  // "$&" would be expanded by String.replace.
  const collection = {
    id: "c1",
    title: "Marvel $&",
    folders: ["a", "b", "c"].map((id) => folder(id))
  };
  const originalGet = CollectionsStore.get;
  CollectionsStore.get = () => [collection];
  try {
    CollectionsScreen.container = element();
    CollectionsScreen.render();
    assert.match(CollectionsScreen.container.innerHTML, />3 folder\(s\)</);
    CollectionsScreen.confirmDelete("c1");
    assert.equal(
      CollectionsScreen.deleteDialog.subtitle,
      'This will permanently delete "Marvel $&". This cannot be undone.'
    );
  } finally {
    CollectionsStore.get = originalGet;
  }
});

test("the collection editor shows its counts, missing addon and folder name", () => {
  const editor = CollectionEditorScreen;
  editor.container = element();
  editor.draft = { id: "c1", title: "Marvel", folders: [folder("a")] };
  editor.view = "collection";
  editor.render();
  assert.match(editor.container.innerHTML, />Poster - 1 source\(s\)</);
  assert.match(editor.container.innerHTML, />1 item</);

  editor.draft.folders.push(folder("b"));
  editor.render();
  assert.match(editor.container.innerHTML, />2 items</);

  editor.editingFolder = folder("a", "Phase 1");
  editor.installedAddonIds = new Set(["other"]);
  editor.view = "folder";
  editor.render();
  assert.match(editor.container.innerHTML, />1 source\(s\)</);
  assert.match(editor.container.innerHTML, /Addon not installed: gone/);

  editor.editingFolderIndex = 0;
  editor.confirmDeleteFolder();
  assert.equal(
    editor.deleteDialog.subtitle,
    'This will permanently delete "Phase 1" and its contents.'
  );
});

test("phone pages receive templates with their placeholders", async () => {
  PluginServiceClient.ensureReady = async () => ({ port: 1 });
  globalThis.fetch = async () => ({ ok: false });
  let translate;
  await openPhoneConfig(
    { isMounted: true, openOptionDialog() {} },
    {
      buildPage: ({ t }) => {
        translate = t;
        return "";
      }
    }
  );
  assert.equal(translate("usenet_priority_value"), "Priority %1$d");
  assert.equal(
    translate("settings_fusion_badges_summary"),
    MESSAGES.settings_fusion_badges_summary
  );
  assert.equal(translate("usenet_priority_value", [2]), "Priority 2");
});
