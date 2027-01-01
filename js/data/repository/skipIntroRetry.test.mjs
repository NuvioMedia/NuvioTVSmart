import test from "node:test";
import assert from "node:assert/strict";

globalThis.__NUVIO_ENV__ = { SIMKL_CLIENT_ID: "test" };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { skipIntroRepository: repo } = await import("./skipIntroRepository.js");
const { AnimeSkipSettingsStore } = await import("../local/animeSkipSettingsStore.js");
const ok = (payload) => ({ ok: true, json: async () => payload });
const intro = { start_sec: 1, end_sec: 45 };
const bad = { ok: false, status: 503 };

test("a failed film request retries immediately, cached credits stop at the post-credit scene", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++calls === 1
      ? bad
      : ok({
          outro: { start_sec: 100, end_sec: 300 },
          post_credits: { start_sec: 180, end_sec: 220 }
        })
  );
  const film = () => repo.getMovieSkipIntervals({ imdbId: "tt1234567" });
  assert.deepEqual(await film(), []);
  assert.equal((await film())[0].endTime, 180);
  assert.equal((await film())[1].type, "post-credits");
  assert.equal(calls, 2);
});

test("Simkl failures do not poison a successful IntroDB lookup, valid empty searches are cached", async (t) => {
  let searches = 0;
  t.mock.method(globalThis, "fetch", async (url) =>
    String(url).includes("search/id")
      ? ++searches === 1
        ? bad
        : ok([])
      : ok({ intro, recap: { start_sec: 0, end_sec: 1 } })
  );
  let errors = 0;
  const episode = () => repo.getSkipIntervals("tt7654321", 1, 2, { onFailure: () => errors++ });
  for (let i = 0; i < 3; i++)
    assert.deepEqual(
      (await episode()).map((v) => v.type),
      ["recap", "intro"]
    );
  assert.equal(errors, 1);
  assert.equal(searches, 2);
});

test("Anime-Skip GraphQL errors and Simkl episode failures are retried independently", async (t) => {
  t.mock.method(AnimeSkipSettingsStore, "get", () => ({ enabled: true, clientId: "test" }));
  let shows = 0,
    mappings = 0,
    ani = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("search/id")) return ok([{ type: "anime", ids: { simkl: 302 } }]);
    if (url.includes("anime/episodes")) return ++mappings === 1 ? bad : ok([]);
    if (url.includes("anime/302")) return ok({ ids: { mal: 401, anilist: 502 } });
    if (url.includes("graphql"))
      return ++shows === 1 ? ok({ errors: [{}] }) : ok({ data: { findShowsByExternalId: [] } });
    if (url.includes("skip-times"))
      return ++ani === 1
        ? bad
        : ok({
            found: true,
            results: [{ skipType: "ed", interval: { startTime: 80, endTime: 99 } }]
          });
    return ok({ intro });
  });
  const episode = () => repo.getSkipIntervals("tt1000000", 1, 1);
  assert.equal((await episode()).length, 1);
  assert.equal((await episode()).length, 2);
  assert.equal((await episode()).length, 2);
  assert.deepEqual([shows, mappings, ani], [2, 2, 2]);
});

test("an AniSkip 404 means no skip times, so nothing is reported or asked again", async (t) => {
  let ani = 0,
    errors = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("skip-times")) {
      ani++;
      return { ok: false, status: 404, json: async () => ({ found: false }) };
    }
    return ok(String(url).includes("search/id") ? [] : { intro: null });
  });
  const episode = () =>
    repo.getSkipIntervals("", 1, 7, { contentId: "mal:21", onFailure: () => errors++ });
  assert.deepEqual(await episode(), []);
  assert.deepEqual(await episode(), []);
  assert.deepEqual([ani, errors], [1, 0]);
});

test("a Kitsu title without an IMDb id asks IntroDB for the episode Simkl maps it to", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const address = String(url);
    if (address.includes("search/id")) return ok([{ type: "anime", ids: { simkl: 777 } }]);
    // The second season of the show, numbered from 1 by the add-on.
    if (address.includes("anime/episodes")) {
      return ok([
        { episode: 4, tvdb: { season: 2, episode: 4 } },
        { episode: 5, tvdb: { season: 2, episode: 5 } }
      ]);
    }
    if (address.includes("anime/777")) return ok({ season: 2, ids: { imdb: "tt7777777" } });
    asked.push(new URL(address).searchParams);
    return ok({ intro });
  });
  const intervals = await repo.getSkipIntervals("", 1, 5, { contentId: "kitsu:42" });
  assert.deepEqual(
    asked.map((query) => ["imdb_id", "season", "episode"].map((key) => query.get(key))),
    [["tt7777777", "2", "5"]]
  );
  assert.equal(intervals[0].type, "intro");
});
