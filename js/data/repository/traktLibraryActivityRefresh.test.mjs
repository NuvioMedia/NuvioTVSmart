import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { libraryRepository } = await import("./libraryRepositoryHelpers-05-library-repository.js");
const { TraktAuthService } = await import("./traktAuthService.js");
const { readRemoteState, writeRemoteState, LibrarySourceMode } =
  await import("./libraryRepositoryHelpers-01-library-source-mode.js");

const day = (value) => `2026-12-${value}T00:00:00.000Z`;

function mockTrakt(t) {
  const trakt = {
    activity: { watchlist: { updated_at: day("01") }, lists: { updated_at: day("01") } },
    watchlist: [{ type: "movie", imdbId: "tt1", addedAt: day("01") }],
    lists: { 1: day("01"), 2: day("01") },
    items: { 1: "tt11", 2: "tt22" },
    requests: [],
    onRequest: null
  };
  t.mock.method(TraktAuthService, "isAuthenticated", () => true);
  t.mock.method(TraktAuthService, "getValidAccessToken", async () => "token");
  t.mock.method(TraktAuthService, "fetchLastActivities", async () => {
    if (!trakt.activity) throw new Error("offline");
    return trakt.activity;
  });
  t.mock.method(TraktAuthService, "fetchWatchlist", async () => {
    trakt.requests.push("watchlist");
    return trakt.watchlist;
  });
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(url).pathname;
    const list = path.match(/\/users\/me\/lists\/(\d+)\/items(?:\/(movie|show))?$/);
    if (init.method === "POST") {
      trakt.requests.push(`POST ${path}`);
      return Response.json({});
    }
    if (list?.[2] === "movie") trakt.requests.push(`list ${list[1]}`);
    await trakt.onRequest?.(path);
    return Response.json(
      list
        ? list[2] === "movie"
          ? [{ listed_at: day("01"), movie: { title: "M", ids: { imdb: trakt.items[list[1]] } } }]
          : []
        : Object.entries(trakt.lists).map(([id, updatedAt]) => ({
            name: `List ${id}`,
            type: "personal",
            updated_at: updatedAt,
            ids: { trakt: Number(id) }
          }))
    );
  });
  trakt.refresh = async () => {
    trakt.requests.length = 0;
    await libraryRepository.refreshTraktWhenChanged(await readRemoteState());
    return trakt.requests;
  };
  storage.clear();
  return trakt;
}

const ids = (state, key) => state.listItems[key].map((item) => item.contentId);

test("only the watchlist or the lists whose Trakt activity changed are read again", async (t) => {
  const trakt = mockTrakt(t);
  assert.deepEqual(await trakt.refresh(), ["watchlist", "list 1", "list 2"], "first read");
  await writeRemoteState({ ...(await readRemoteState()), syncedAt: 1 });
  assert.deepEqual(await trakt.refresh(), [], "unchanged activity keeps the stored library");
  assert.ok((await readRemoteState()).syncedAt > 1);

  trakt.activity = { ...trakt.activity, watchlist: { updated_at: day("09") } };
  assert.deepEqual(await trakt.refresh(), ["watchlist"]);
  trakt.activity = { ...trakt.activity, lists: { updated_at: day("10") } };
  trakt.lists[2] = day("10");
  trakt.items[2] = "tt23";
  assert.deepEqual(await trakt.refresh(), ["list 2"]);
  const state = await readRemoteState();
  assert.deepEqual(ids(state, "personal:1"), ["tt11"]);
  assert.deepEqual(ids(state, "personal:2"), ["tt23"]);
  assert.equal(state.watchlist[0].itemId ?? state.watchlist[0].contentId, "tt1");

  trakt.activity = { ...trakt.activity, lists: { updated_at: day("11") } };
  delete trakt.lists[1];
  assert.deepEqual(await trakt.refresh(), []);
  assert.deepEqual(Object.keys((await readRemoteState()).listItems), ["personal:2"]);

  trakt.activity = null;
  assert.deepEqual(await trakt.refresh(), [], "an unreadable activity is no change");
  await writeRemoteState({ ...(await readRemoteState()), fullRefreshAt: 1 });
  assert.deepEqual(await trakt.refresh(), ["watchlist", "list 2"], "everything once a day");
});

test("a failed read keeps the stored library and its markers", async (t) => {
  const trakt = mockTrakt(t);
  await trakt.refresh();
  const before = await readRemoteState();
  trakt.activity = { ...trakt.activity, watchlist: { updated_at: day("09") } };
  t.mock.method(TraktAuthService, "fetchWatchlist", async () => {
    throw new Error("503");
  });
  await trakt.refresh();
  assert.deepEqual(await readRemoteState(), before);
});

test("a read started before a list change does not overwrite it", async (t) => {
  const trakt = mockTrakt(t);
  await trakt.refresh();
  trakt.activity = { ...trakt.activity, lists: { updated_at: day("10") } };
  trakt.lists[1] = day("10");
  trakt.onRequest = async () => {
    trakt.onRequest = null;
    await libraryRepository.applyMembershipChanges(
      { itemId: "tt5", itemType: "movie", title: "New" },
      { desiredMembership: { "personal:2": true } },
      { sourceMode: LibrarySourceMode.TRAKT }
    );
  };
  await trakt.refresh();
  const state = await readRemoteState();
  assert.deepEqual(ids(state, "personal:2"), ["tt5", "tt22"]);
  assert.equal(state.listsUpdatedAt, day("01"), "the next check reads the lists again");
});

test("the list chooser opens from the stored copy and only writes what the user changed", async (t) => {
  const trakt = mockTrakt(t);
  await trakt.refresh();
  await writeRemoteState({ ...(await readRemoteState()), syncedAt: 1 });
  let release;
  t.mock.method(
    TraktAuthService,
    "fetchLastActivities",
    () => new Promise((resolve) => (release = resolve))
  );
  const item = { itemId: "tt11", itemType: "movie", title: "M" };
  const options = { sourceMode: LibrarySourceMode.TRAKT, wait: false };
  const tabs = await libraryRepository.getMembershipListTabs(options);
  assert.ok(tabs.some((tab) => tab.key === "personal:2"));
  const { listMembership } = await libraryRepository.getMembershipSnapshot(item, options);
  assert.equal(listMembership["personal:1"], true);
  assert.equal(listMembership["personal:2"], false);
  release(trakt.activity);
  await libraryRepository.traktRefreshPromise;

  // Another device adds the title to list 2 while the chooser is open.
  const state = await readRemoteState();
  state.listItems["personal:2"].unshift({ ...state.listItems["personal:1"][0] });
  await writeRemoteState(state);
  trakt.requests.length = 0;
  await libraryRepository.applyMembershipChanges(
    item,
    {
      desiredMembership: { "personal:1": false, "personal:2": false },
      initialMembership: { "personal:1": true, "personal:2": false }
    },
    { sourceMode: LibrarySourceMode.TRAKT }
  );
  assert.deepEqual(trakt.requests, ["POST /users/me/lists/1/items/remove"]);
});
