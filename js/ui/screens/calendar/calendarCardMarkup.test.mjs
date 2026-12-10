import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key)),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  }
};
globalThis.document = globalThis.document || { documentElement: { dataset: {}, style: {} } };

const { normalizeContinueWatchingItem } =
  await import("../home/homeScreenHelpers-09-normalize-continue-watching-item.js");
const { renderContinueWatchingCard } =
  await import("../home/homeScreenHelpers-12-build-hero-indicators.js");

const calendarCard = (overrides = {}) => {
  const normalized = normalizeContinueWatchingItem({
    contentId: "tt1",
    contentType: "series",
    title: "Show",
    season: 1,
    episode: 2,
    videoId: "tt1:1:2",
    poster: "p.jpg",
    backdrop: "b.jpg",
    episodeThumbnail: "e.jpg",
    isNextUp: true,
    released: "2026-12-01T20:00:00Z",
    isPremiere: Boolean(overrides.isPremiere),
    ...overrides
  });
  normalized.isPremiere = Boolean(overrides.isPremiere);
  normalized.isNewSeasonRelease = Boolean(overrides.isNewSeasonRelease);
  normalized.isReleaseAlert = Boolean(overrides.isReleaseAlert);
  normalized.hasAired = overrides.hasAired !== false;
  normalized.progressStatus = overrides.progressStatus || "";
  return normalized;
};

test("calendar cards use the calendar action and carry their key", () => {
  const html = renderContinueWatchingCard(calendarCard(), 0, {
    cardStyle: "card",
    showAiredBadge: false,
    actionName: "openCalendarEpisode",
    calendarKey: "tt1|tt1:1:2"
  });
  assert.ok(html.includes('data-action="openCalendarEpisode"'));
  assert.ok(html.includes('data-calendar-key="tt1|tt1:1:2"'));
});

test("an aired regular episode has no badge, a release alert keeps one", () => {
  const aired = renderContinueWatchingCard(calendarCard(), 0, {
    cardStyle: "card",
    showAiredBadge: false,
    actionName: "openCalendarEpisode",
    calendarKey: "tt1|tt1:1:2"
  });
  assert.equal(aired.includes("home-continue-badge"), false);

  const alert = renderContinueWatchingCard(
    calendarCard({ isReleaseAlert: true, isNewSeasonRelease: true, progressStatus: "New Season" }),
    0,
    {
      cardStyle: "card",
      showAiredBadge: false,
      actionName: "openCalendarEpisode",
      calendarKey: "tt1|tt1:1:2"
    }
  );
  assert.ok(alert.includes("home-continue-badge is-new-season"));
  assert.ok(alert.includes("New Season"));
});

test("a future premiere renders its premiere date badge", () => {
  const html = renderContinueWatchingCard(
    calendarCard({
      isPremiere: true,
      hasAired: false,
      released: "2027-01-01T20:00:00Z",
      progressStatus: "Premieres in 22 Days"
    }),
    0,
    {
      cardStyle: "card",
      showAiredBadge: false,
      actionName: "openCalendarEpisode",
      calendarKey: "tt1|tt1:1:2"
    }
  );
  assert.ok(html.includes("home-continue-badge is-premiere"));
  assert.ok(html.includes("Premieres in 22 Days"));
});
