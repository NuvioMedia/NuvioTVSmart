import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window = globalThis.window || {
  addEventListener: () => {},
  location: { href: "" },
  matchMedia: () => ({ matches: false, addEventListener: () => {} })
};
globalThis.document = globalThis.document || {
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {} }),
  addEventListener: () => {},
  dispatchEvent: () => {},
  documentElement: { style: {} },
  body: {}
};

const { MediaServerRepository } = await import("../js/data/mediaserver/mediaServerRepository.js");
const { MediaServerStore } = await import("../js/data/mediaserver/mediaServerStore.js");
const { metaRepository } = await import("../js/data/repository/metaRepository.js");
const { TmdbService } = await import("../js/core/tmdb/tmdbService.js");
const { plexEpisodes, plexProviderIds } = await import("../js/data/mediaserver/plexClient.js");
const { checkPlexPin, plexHomeUsers, plexServers, reachPlexServer, startPlexPin, switchPlexUser } =
  await import("../js/data/mediaserver/plexAccount.js");
const { toSyncPayload, toSyncedServer } =
  await import("../js/data/mediaserver/mediaServerSyncModel.js");

const ADDRESS = "http://192.168.1.20:32400";
const connection = {
  id: "c1",
  providerId: "plex",
  name: "Home",
  address: ADDRESS,
  remoteServerId: "machine-1",
  remoteUserId: "1",
  userName: "viewer",
  token: "server-token",
  enabled: true,
  useCatalogMetadata: false,
  importWatchState: false,
  libraries: [
    { id: "1", name: "Movies", kind: "movie", selected: true },
    { id: "2", name: "TV Shows", kind: "series", selected: true }
  ]
};
const base = "nuvio-server://c1?revision=1";

let requests = [];
function serve(route) {
  requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const request = { url: new URL(url), method: init.method || "GET", headers: init.headers };
    requests.push(request);
    const [status, body] = route(request);
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  };
}
const container = (value) => [200, { MediaContainer: value }];
const seen = (path) => requests.filter((entry) => entry.url.pathname === path);

const heat = (overrides = {}) => ({
  ratingKey: "10",
  key: "/library/metadata/10",
  type: "movie",
  title: "Heat",
  year: 1995,
  duration: 600000,
  thumb: "/library/metadata/10/thumb/1",
  audienceRating: 8.66,
  Guid: [{ id: "imdb://tt0113277" }, { id: "tmdb://949" }],
  Media: [
    {
      id: 1,
      videoResolution: "4k",
      videoCodec: "hevc",
      audioCodec: "eac3",
      audioChannels: 6,
      bitrate: 24000,
      container: "mkv",
      Part: [
        {
          id: 5,
          key: "/library/parts/5/123/file.mkv",
          file: "/media/Heat.mkv",
          size: 1000,
          Stream: [
            { id: 99, streamType: 1, displayTitle: "4K DoVi/HDR10 (HEVC Main 10)" },
            {
              id: 100,
              streamType: 2,
              languageCode: "eng",
              title: "TrueHD fan mix",
              displayTitle: "English (EAC3 5.1)",
              extendedDisplayTitle: "TrueHD fan mix (English EAC3 5.1)"
            },
            { id: 101, streamType: 3, codec: "srt", key: "/library/streams/101" },
            { id: 102, streamType: 3, codec: "pgs" }
          ]
        }
      ]
    }
  ],
  ...overrides
});

test.beforeEach(() => MediaServerStore.set([connection]));

test("library pages use Plex paging and the shared card shape", async () => {
  serve(() => container({ totalSize: 120, Metadata: [heat()] }));
  const { data } = await MediaServerRepository.catalog({
    addonBaseUrl: base,
    catalogId: "library-1",
    type: "movie",
    skip: 100
  });
  const [{ url }] = requests;
  assert.equal(url.pathname, "/library/sections/1/all");
  assert.equal(url.searchParams.get("X-Plex-Container-Start"), "100");
  assert.equal(url.searchParams.get("sort"), "addedAt:desc");
  assert.equal(url.searchParams.get("X-Plex-Token"), "server-token");
  assert.equal(data.items[0].id, "server:c1:10");
  assert.equal(data.items[0].imdbId, "tt0113277");
  assert.equal(data.items[0].imdbRating, 8.7);
  assert.equal(new URL(data.items[0].poster).pathname, "/photo/:/transcode");
  assert.equal(data.hasMore, true);
});

test("servers whose addon metadata is in use are preferred stream sources", () => {
  MediaServerStore.set([
    { ...connection, useCatalogMetadata: true },
    { ...connection, id: "c2", name: "Other", enabled: false, useCatalogMetadata: true }
  ]);
  assert.deepEqual(MediaServerRepository.preferredStreamSourceNames("movie", "tt0113277"), [
    "Home"
  ]);
  assert.deepEqual(
    MediaServerRepository.preferredStreamSourceNames("series", "tt0113277:1:2"),
    ["Home"]
  );
  assert.deepEqual(MediaServerRepository.preferredStreamSourceNames("movie", "tmdb:949"), [
    "Home"
  ]);
  assert.deepEqual(MediaServerRepository.preferredStreamSourceNames("series", "not-an-id"), []);
  assert.deepEqual(
    MediaServerRepository.preferredStreamSourceNames("series", "server:c1:10"),
    ["Home"]
  );
  MediaServerStore.set([{ ...connection, useCatalogMetadata: false }]);
  assert.deepEqual(MediaServerRepository.preferredStreamSourceNames("movie", "tt0113277"), []);
});

test("the resume row keeps started titles of the chosen libraries and shows the series", async () => {
  serve(({ url }) =>
    url.pathname === "/hubs/continueWatching/items"
      ? [404, {}]
      : container({
          Metadata: [
            {
              ratingKey: "31",
              type: "episode",
              title: "Pilot",
              grandparentRatingKey: "30",
              grandparentTitle: "Lost",
              viewOffset: 5000,
              librarySectionID: 2
            },
            heat({ viewOffset: 0, librarySectionID: 1 }),
            heat({ ratingKey: "50", viewOffset: 9000, librarySectionID: 9 })
          ]
        })
  );
  const { data } = await MediaServerRepository.catalog({
    addonBaseUrl: base,
    catalogId: "resume",
    type: "movie"
  });
  assert.deepEqual(
    data.items.map((item) => [item.id, item.name, item.type]),
    [["server:c1:30", "Lost", "series"]]
  );
});

test("series details list every episode", async () => {
  serve(({ url }) =>
    container({
      Metadata: url.pathname.endsWith("/allLeaves")
        ? [
            { ratingKey: "21", type: "episode", title: "One", parentIndex: 1, index: 1 },
            { ratingKey: "22", type: "episode", title: "Two", parentIndex: 1, index: 2 }
          ]
        : [{ ratingKey: "20", type: "show", title: "Severance" }]
    })
  );
  const meta = await MediaServerRepository.meta("server:c1:20");
  assert.deepEqual(
    meta.videos.map((video) => [video.id, video.season, video.episode]),
    [
      ["server:c1:21", 1, 1],
      ["server:c1:22", 1, 2]
    ]
  );
  requests = [];
  await plexEpisodes(connection, "20");
  assert.equal(requests.length, 0, "the list just read is reused");
});

test("an addon title finds every copy with its ids, and never another title", async (t) => {
  t.mock.method(metaRepository, "getCachedMeta", () => ({ name: "Heat", releaseInfo: "1995" }));
  t.mock.method(TmdbService, "ensureTmdbId", async () => "949");
  serve(({ url }) => {
    if (!url.pathname.endsWith("/all"))
      return container({ Metadata: [heat({ ratingKey: url.pathname.split("/").pop() })] });
    return container({
      Metadata: [
        heat(),
        heat({ ratingKey: "11" }),
        heat({ ratingKey: "12", title: "The Heat", Guid: [{ id: "imdb://tt2404463" }] })
      ]
    });
  });
  const { data } = await MediaServerRepository.streams(base, "movie", "tt0113277");
  assert.equal(seen("/library/sections/1/all")[0].url.searchParams.get("year"), "1995");
  assert.deepEqual(
    data.map((stream) => stream.clientResolve.mediaServer.itemId),
    ["10", "11"]
  );
  const [stream] = data;
  assert.equal(stream.title, "4K");
  assert.equal(stream.description, "4K DoVi/HDR10 (HEVC Main 10) • E-AC-3 5.1 • MKV");
  assert.equal(stream.behaviorHints.filename, "Heat.mkv");
  assert.equal(stream.serverFormat.service, "Plex");
  assert.equal(stream.serverFormat.parsed.resolution, "2160p");
  assert.equal(stream.serverFormat.parsed.parsedTitle, "Heat");
  assert.equal(stream.serverFormat.bitrateKbps, 24000);
  assert.ok(!stream.serverFormat.parsed.audio.some((tag) => /truehd/i.test(tag)));
});

test("a translated title is also searched by its original name", async (t) => {
  const { TmdbMetadataService } = await import("../js/core/tmdb/tmdbMetadataService.js");
  t.mock.method(metaRepository, "getCachedMeta", () => ({ name: "Cidade", releaseInfo: "1995" }));
  t.mock.method(TmdbService, "ensureTmdbId", async () => "949");
  t.mock.method(TmdbMetadataService, "cachedOriginalTitle", (id) => (id === "949" ? "Heat" : null));
  MediaServerRepository.changed();
  serve(({ url }) =>
    container({
      Metadata:
        url.pathname.endsWith("/all") && url.searchParams.get("title") !== "Heat" ? [] : [heat()]
    })
  );
  const { data } = await MediaServerRepository.streams(base, "movie", "tt0113277");
  assert.equal(data.length, 1);
});

test("a title without a known name is found by the ids of the library", async (t) => {
  t.mock.method(metaRepository, "getCachedMeta", () => null);
  t.mock.method(metaRepository, "getMetaFromAllAddons", async () => ({ data: null }));
  t.mock.method(TmdbService, "ensureTmdbId", async () => null);
  MediaServerRepository.changed();
  serve(({ url }) =>
    container({
      Metadata: url.pathname.endsWith("/all")
        ? [heat({ ratingKey: "12", Guid: [{ id: "imdb://tt2404463" }] }), heat()]
        : [heat()]
    })
  );
  const { data } = await MediaServerRepository.streams(base, "movie", "tt0113277");
  assert.equal(seen("/library/sections/1/all")[0].url.searchParams.get("title"), null);
  assert.deepEqual(
    data.map((stream) => stream.clientResolve.mediaServer.itemId),
    ["10"]
  );
});

const stream = {
  id: "s",
  clientResolve: { mediaServer: { connectionId: "c1", itemId: "10", mediaSourceId: "5" } }
};
const asTizen = (t) => {
  const { Platform } = platform;
  t.mock.method(Platform, "isTv", () => true);
};
const platform = await import("../js/platform/index.js");

test("a file the TV decodes plays directly", async (t) => {
  asTizen(t);
  serve(({ url }) =>
    url.pathname.startsWith("/library/parts/")
      ? [206, {}]
      : container({ Metadata: [heat({ viewOffset: 60000, lastViewedAt: 1700000000 })] })
  );
  const { status, stream: resolved } = await MediaServerRepository.resolve(stream);
  assert.equal(status, "success");
  const url = new URL(resolved.url);
  assert.equal(url.pathname, "/library/parts/5/123/file.mkv");
  assert.equal(url.searchParams.get("X-Plex-Token"), "server-token");
  assert.equal(resolved.serverPlayback.playMethod, "DirectPlay");
  assert.equal(resolved.serverUserState.positionMs, 60000);
  assert.equal(resolved.mimeType, null);
  assert.deepEqual(
    resolved.subtitles.map((entry) => new URL(entry.url).pathname),
    ["/library/streams/101"]
  );
  assert.equal(seen("/library/parts/5/123/file.mkv")[0].headers.Range, "bytes=0-0");
});

test("a refused file explains that Plex blocks playback away from home", async (t) => {
  asTizen(t);
  serve(({ url }) =>
    url.pathname.startsWith("/library/parts/") ? [403, {}] : container({ Metadata: [heat()] })
  );
  await assert.rejects(MediaServerRepository.resolve(stream), /servers_failure_remote_playback/);
});

const converting = ({ url }) =>
  url.pathname.endsWith("/decision")
    ? container({ generalDecisionCode: 1001 })
    : container({ Metadata: [heat()] });

test("audio the TV cannot decode is converted without trying the file", async (t) => {
  asTizen(t);
  const [media] = heat().Media;
  serve(({ url }) =>
    url.pathname.endsWith("/decision")
      ? container({ generalDecisionCode: 1001 })
      : container({ Metadata: [heat({ Media: [{ ...media, audioCodec: "dca" }] })] })
  );
  const { stream: resolved } = await MediaServerRepository.resolve(stream);
  assert.equal(resolved.serverPlayback.playMethod, "Transcode");
  assert.equal(resolved.mimeType, "application/x-mpegURL");
});

test("the fallback converts the file, reports the play and stops the conversion", async () => {
  serve(converting);
  const { stream: resolved } = await MediaServerRepository.resolve(stream, {
    allowDirectPlay: false
  });
  const { serverPlayback } = resolved;
  assert.equal(new URL(resolved.url).pathname, "/video/:/transcode/universal/start.m3u8");
  requests = [];
  await MediaServerRepository.report(serverPlayback, "stop", 0, true);
  assert.equal(seen("/:/timeline").length, 0, "a play that never started keeps the resume point");
  assert.equal(seen("/video/:/transcode/universal/stop").length, 1);
  await MediaServerRepository.report(serverPlayback, "start", 60000, false);
  await MediaServerRepository.report(serverPlayback, "pause", 90000, true);
  await MediaServerRepository.report(serverPlayback, "stop", 120000, true);
  assert.deepEqual(
    seen("/:/timeline").map(({ url }) => [
      url.searchParams.get("state"),
      url.searchParams.get("time")
    ]),
    [
      ["playing", "60000"],
      ["paused", "90000"],
      ["stopped", "120000"]
    ]
  );
});

test("a refused conversion fails", async () => {
  serve(({ url }) =>
    url.pathname.endsWith("/decision")
      ? container({ generalDecisionCode: 2000 })
      : container({ Metadata: [heat()] })
  );
  await assert.rejects(
    MediaServerRepository.resolve(stream, { allowDirectPlay: false }),
    /servers_failure_unsupported/
  );
});

test("watched marks use the library scrobble", async () => {
  serve(() => [200, {}]);
  const target = { connectionId: "c1", itemId: "10" };
  const saved = MediaServerRepository.connection("c1");
  await MediaServerRepository.writeWatchedTarget(target, true, "1", saved);
  await MediaServerRepository.writeWatchedTarget(target, false, "1", saved);
  assert.deepEqual(
    requests.map(({ url }) => [url.pathname, url.searchParams.get("key")]),
    [
      ["/:/scrobble", "10"],
      ["/:/unscrobble", "10"]
    ]
  );
});

test("reads ids from older agents", () => {
  const legacy = (guid) => plexProviderIds({ guid });
  assert.deepEqual(legacy("com.plexapp.agents.imdb://tt0133093?lang=en"), { Imdb: "tt0133093" });
  assert.deepEqual(legacy("com.plexapp.agents.themoviedb://603?lang=en"), { Tmdb: "603" });
  assert.deepEqual(legacy("com.plexapp.agents.thetvdb://121361?lang=en"), { Tvdb: "121361" });
  assert.deepEqual(legacy("com.plexapp.agents.hama://anidb-23?lang=en"), { Anidb: "23" });
  assert.deepEqual(legacy("plex://movie/5d776825880197001ec967c6"), {});
});

const owner = { token: "account-token", id: "1", uuid: "uuid-owner", name: "Paul" };

test("a code waits until it is linked, also while plex.tv does not know it yet", async () => {
  const replies = [
    [201, { id: 42, code: "ABCD", expiresIn: 900 }],
    [404, {}],
    [200, { id: 42, code: "ABCD", authToken: null }],
    [200, { id: 42, code: "ABCD", authToken: "account-token" }]
  ];
  serve(() => replies.shift());
  const pin = await startPlexPin();
  assert.equal(pin.code, "ABCD");
  assert.equal(await checkPlexPin(pin), null);
  assert.equal(await checkPlexPin(pin), null);
  assert.equal(await checkPlexPin(pin), "account-token");
  assert.equal(requests[0].headers["X-Plex-Product"], "Nuvio");
});

test("lists servers with their own token and the plain home address", async () => {
  serve(() => [
    200,
    [
      {
        name: "Home",
        provides: "server",
        clientIdentifier: "m1",
        owned: true,
        connections: [
          {
            address: "192.168.1.20",
            port: 32400,
            uri: "https://home.plex.direct:32400",
            local: true
          },
          { address: "203.0.113.5", port: 32400, uri: "https://away.plex.direct:32400" }
        ]
      },
      { name: "Friend", provides: "server", clientIdentifier: "m2", accessToken: "friend-token" },
      { name: "No token", provides: "server", clientIdentifier: "m3" },
      { name: "Phone", provides: "player", clientIdentifier: "p1", owned: true }
    ]
  ]);
  const servers = await plexServers("account-token");
  assert.deepEqual(
    servers.map((server) => [server.machineId, server.token]),
    [
      ["m1", "account-token"],
      ["m2", "friend-token"]
    ]
  );
  assert.deepEqual(
    servers[0].addresses.map((address) => address.uri),
    ["https://home.plex.direct:32400", ADDRESS, "https://away.plex.direct:32400"]
  );
});

test("prefers home, then internet, then relay, and never plain http away from home", async () => {
  const server = {
    machineId: "m1",
    reach: "offline",
    address: null,
    addresses: [
      { uri: "https://away.plex.direct:32400", local: false, relay: false },
      { uri: ADDRESS, local: true, relay: false },
      { uri: "https://relay.plex.direct:8443", local: false, relay: true },
      { uri: "http://203.0.113.5:32400", local: false, relay: false }
    ]
  };
  const tried = [];
  const reach = (answers) =>
    reachPlexServer(server, async (uri) => {
      tried.push(uri);
      if (!answers(uri)) throw new Error("servers_failure_unreachable");
      return "m1";
    });
  assert.equal((await reach(() => true)).address, ADDRESS);
  assert.equal((await reach((uri) => !uri.includes("192.168"))).reach, "remote");
  assert.equal((await reach((uri) => uri.includes("relay"))).reach, "relay");
  assert.equal((await reach(() => false)).reach, "offline");
  assert.equal((await reachPlexServer(server, async () => "another")).address, null);
  assert.ok(!tried.includes("http://203.0.113.5:32400"));
});

test("Plex Home users, a wrong PIN and an owner without PIN", async () => {
  serve(() => [404, {}]);
  assert.deepEqual(
    (await plexHomeUsers(owner)).map((user) => user.uuid),
    ["uuid-owner"]
  );
  serve(() => [403, {}]);
  const kid = { id: "2", uuid: "uuid-kid", name: "Kid", hasPin: true };
  assert.equal(await switchPlexUser(owner, kid, "1234"), null);
  assert.equal(requests[0].url.searchParams.get("pin"), "1234");
  serve(() => assert.fail("no request expected"));
  assert.equal(await switchPlexUser(owner, { ...owner, hasPin: false }), owner);
});

test("signing in again keeps the connection and its library choices", async () => {
  MediaServerStore.set([
    { ...connection, libraries: [{ ...connection.libraries[0], selected: false }] }
  ]);
  serve(() =>
    container({
      Directory: [
        { key: "1", title: "Movies", type: "movie" },
        { key: "2", title: "TV Shows", type: "show" },
        { key: "3", title: "Music", type: "artist" }
      ]
    })
  );
  const server = { machineId: "machine-1", name: "Home", address: ADDRESS, token: "new-token" };
  await MediaServerRepository.connectPlex(server, { id: "1", name: "viewer" });
  const [saved, ...others] = MediaServerRepository.connections();
  assert.equal(others.length, 0);
  assert.equal(saved.id, "c1");
  assert.equal(saved.token, "new-token");
  assert.deepEqual(
    saved.libraries.map((library) => [library.id, library.kind, library.selected]),
    [
      ["1", "movie", false],
      ["2", "series", true]
    ]
  );
  await assert.rejects(
    MediaServerRepository.connectPlex({ ...server, machineId: "m2" }, { id: "1" }, () => false)
  );
  assert.equal(MediaServerRepository.connections().length, 1, "a cancelled sign-in is not saved");
});

test("an entry preserved by an older version is not uploaded twice", () => {
  const row = toSyncedServer(connection);
  assert.deepEqual(toSyncPayload([connection], [{ ...row, token: "old" }]), [row]);
});
