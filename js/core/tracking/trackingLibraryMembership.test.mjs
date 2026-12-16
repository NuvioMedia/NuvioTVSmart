import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeLibraryMembershipWithTabs,
  supportsMembershipFor,
  toggleLibraryMembershipSelection
} from "./trackingLibraryMembership.js";
import {
  LIBRARY_STATUS,
  localLibraryMembership,
  localLibraryStatusKey,
  selectedLocalLibraryStatus
} from "./libraryStatus.js";

const localWatching = localLibraryStatusKey(LIBRARY_STATUS.WATCHING);
const localPlanned = localLibraryStatusKey(LIBRARY_STATUS.PLAN_TO_WATCH);
const localCompleted = localLibraryStatusKey(LIBRARY_STATUS.COMPLETED);
const providerWatchlist = {
  key: "watchlist",
  title: "Watchlist",
  type: "watchlist",
  trackingProviderId: "trakt"
};
const providerPersonal = {
  key: "personal:1",
  title: "Favorites",
  type: "personal",
  trackingProviderId: "trakt"
};
const providerPlanned = {
  key: "simkl:status:plantowatch",
  title: "Plan to Watch",
  type: "watchlist",
  trackingProviderId: "simkl",
  selectionGroup: "simkl:status",
  supportedContentTypes: ["movie", "series", "anime"]
};
const providerSimklWatching = {
  key: "simkl:status:watching",
  title: "Watching",
  type: "status",
  trackingProviderId: "simkl",
  selectionGroup: "simkl:status",
  supportedContentTypes: ["series", "anime"]
};
const localTabs = [
  {
    key: localWatching,
    status: LIBRARY_STATUS.WATCHING,
    selectionGroup: "local:status",
    trackingProviderId: null,
    supportedContentTypes: ["series", "anime"]
  },
  {
    key: localPlanned,
    status: LIBRARY_STATUS.PLAN_TO_WATCH,
    selectionGroup: "local:status",
    trackingProviderId: null,
    supportedContentTypes: ["movie", "series", "anime"]
  },
  {
    key: localCompleted,
    status: LIBRARY_STATUS.COMPLETED,
    selectionGroup: "local:status",
    trackingProviderId: null,
    supportedContentTypes: ["movie", "series", "anime"]
  }
];
const allTabs = [...localTabs, providerWatchlist, providerPersonal, providerPlanned, providerSimklWatching];

test("merge keeps local statuses with provider destinations", () => {
  const result = mergeLibraryMembershipWithTabs(allTabs, {
    [localWatching]: true,
    watchlist: true,
    stale: true
  });
  assert.equal(result[localWatching], true);
  assert.equal(result[localPlanned], false);
  assert.equal(result.watchlist, true);
  assert.equal(result.personal, undefined);
  assert.equal("stale" in result, false);
});

test("picking a local status clears the other local statuses only", () => {
  const result = toggleLibraryMembershipSelection(
    allTabs,
    { watchlist: true, [localPlanned]: true },
    localCompleted,
    "movie"
  );
  assert.equal(result[localCompleted], true);
  assert.equal(result[localPlanned], false);
  assert.equal(result.watchlist, true);
});

test("picking the selected local status removes it", () => {
  const result = toggleLibraryMembershipSelection(
    allTabs,
    localLibraryMembership(LIBRARY_STATUS.WATCHING),
    localWatching,
    "series"
  );
  assert.equal(result[localWatching], false);
  assert.equal(selectedLocalLibraryStatus(result), null);
});

test("movie cannot pick local watching", () => {
  assert.equal(
    toggleLibraryMembershipSelection(allTabs, {}, localWatching, "movie"),
    null
  );
  assert.equal(supportsMembershipFor(localTabs[0], "movie"), false);
  assert.equal(supportsMembershipFor(localTabs[0], "series"), true);
  assert.equal(supportsMembershipFor(localTabs[0], "tv"), true);
  assert.equal(supportsMembershipFor(localTabs[0], "anime"), true);
});

test("provider selection group still switches independently from local statuses", () => {
  const result = toggleLibraryMembershipSelection(
    allTabs,
    { [localWatching]: true, [providerPlanned.key]: true },
    providerSimklWatching.key,
    "series"
  );
  assert.equal(result[localWatching], true);
  assert.equal(result[providerSimklWatching.key], true);
  assert.equal(result[providerPlanned.key], false);
});

test("multi-select provider lists toggle without affecting local statuses", () => {
  const result = toggleLibraryMembershipSelection(
    allTabs,
    { [localPlanned]: true, watchlist: true },
    "personal:1",
    "movie"
  );
  assert.equal(result[localPlanned], true);
  assert.equal(result.watchlist, true);
  assert.equal(result["personal:1"], true);
});
