import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};
globalThis.document = {
  documentElement: {
    dir: "ltr",
    lang: "en",
    dataset: {},
    style: { setProperty: () => {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle: () => false }
  },
  body: { classList: { add() {}, remove() {}, contains: () => false, toggle: () => false } },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {}
};
globalThis.window = {
  addEventListener: () => {},
  removeEventListener: () => {},
  navigator: { language: "en-US", languages: ["en-US"] }
};

const { SavedLibraryStore } = await import("../../../data/local/savedLibraryStore.js");
const { LibraryController } = await import("./libraryController.js");
const { stopLibraryStatusAutomation } = await import("../../../core/tracking/libraryStatusScheduler.js");

test.afterEach(() => stopLibraryStatusAutomation());

test("local library exposes status tabs and filters saved items by status", async () => {
  storage.clear();
  SavedLibraryStore.replaceAll([]);
  SavedLibraryStore.upsert(
    {
      contentId: "tt1",
      contentType: "movie",
      title: "Completed Film",
      status: "completed",
      statusUpdatedAt: 10,
      updatedAt: 10
    },
    "1"
  );
  SavedLibraryStore.upsert(
    {
      contentId: "tt2",
      contentType: "series",
      title: "Watching Show",
      status: "watching",
      statusUpdatedAt: 10,
      updatedAt: 11
    },
    "1"
  );
  SavedLibraryStore.upsert(
    {
      contentId: "tt3",
      contentType: "movie",
      title: "Planned Film",
      status: "plantowatch",
      statusUpdatedAt: 10,
      updatedAt: 12
    },
    "1"
  );
  const controller = new LibraryController();
  await controller.init();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const state = controller.getState();
  assert.deepEqual(
    state.listTabs.map((tab) => tab.key),
    [
      "local:all",
      "local:status:watching",
      "local:status:plantowatch",
      "local:status:hold",
      "local:status:completed",
      "local:status:dropped"
    ]
  );
  assert.equal(state.selectedListKey, "local:all");
  assert.equal(state.visibleItems.length, 3);

  controller.selectList("local:status:watching");
  assert.deepEqual(
    controller.getState().visibleItems.map((entry) => entry.id),
    ["tt2"]
  );
  controller.selectList("local:status:completed");
  assert.deepEqual(
    controller.getState().visibleItems.map((entry) => entry.id),
    ["tt1"]
  );
  controller.selectList("local:all");
  assert.equal(controller.getState().visibleItems.length, 3);
  controller.dispose();

  SavedLibraryStore.upsert(
    {
      contentId: "tt4",
      contentType: "series",
      title: "Hold Show",
      status: "hold",
      statusUpdatedAt: 10,
      updatedAt: 13
    },
    "1"
  );
  const remounted = new LibraryController();
  await remounted.init();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(remounted.getState().selectedListKey, "local:all");
  remounted.selectList("local:status:hold");
  assert.deepEqual(
    remounted.getState().visibleItems.map((entry) => entry.id),
    ["tt4"]
  );
  remounted.dispose();
});
