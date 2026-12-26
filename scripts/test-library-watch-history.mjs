import assert from "node:assert/strict";
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, v),
  removeItem: (k) => storage.delete(k)
};
const { libraryRepository, LibrarySourceMode } =
  await import("../js/data/repository/libraryRepository.js");
const { watchedItemsRepository } = await import("../js/data/repository/watchedItemsRepository.js");
const { watchedTitleStateRepository } =
  await import("../js/data/repository/watchedTitleStateRepository.js");
const { LibraryController } = await import("../js/ui/screens/library/libraryController.js");

const tick = () => new Promise((resolve) => setImmediate(resolve));
const items = [1, 2, 3].map((n) => ({ id: `tt${n}`, type: "movie", name: `M${n}` }));
const watched = [items[1]];
Object.assign(libraryRepository, {
  getSourceMode: async () => LibrarySourceMode.LOCAL,
  getListTabs: async () => [],
  getItems: async () => items,
  hydrateItems: async (list) => list
});
let answer;
watchedItemsRepository.getAll = () => new Promise((resolve) => (answer = () => resolve(watched)));
watchedTitleStateRepository.getTitleWatchedItems = async () => watched;
const ids = (c) => c.getState().visibleItems.map((item) => item.id);

// A slow history only delays the badges.
const controller = new LibraryController();
void controller.init();
await tick();
assert.equal(controller.getState().isLoading, false);
assert.equal(ids(controller).length, 3);
assert.equal(controller.getState().watchedTitleIds.size, 0);
controller.setFocusedPosterKey("movie:tt3");
answer();
await tick();
assert.ok(controller.getState().watchedTitleIds.size > 0);
assert.equal(controller.getState().lastFocusedPosterKey, "movie:tt3");

// A reload keeps the badges on screen while the history is read again.
void controller.reload({ preserveOverlay: true });
await tick();
assert.ok(controller.getState().watchedTitleIds.size > 0);

// The watched filter needs the history to know which titles to show.
controller.setState({ selectedWatchedFilter: "watched" });
controller.setFocusedPosterKey("movie:tt2");
controller.dispose();
answer();
const filtered = new LibraryController();
void filtered.init();
await tick();
assert.equal(filtered.getState().isLoading, true);
answer();
await tick();
assert.deepEqual(ids(filtered), ["tt2"]);
assert.equal(filtered.getState().lastFocusedPosterKey, "movie:tt2");

// An answer after leaving changes nothing.
let changes = 0;
filtered.setState({ selectedWatchedFilter: "all" });
filtered.onChange = () => (changes += 1);
void filtered.reload({ preserveOverlay: true });
await tick();
filtered.dispose();
changes = 0;
answer();
await tick();
assert.equal(changes, 0);
console.log("library watch history ok");
