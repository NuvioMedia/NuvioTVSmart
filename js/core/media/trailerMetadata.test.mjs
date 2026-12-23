import assert from "node:assert/strict";
import test from "node:test";
import { collectTrailerEntries } from "./trailerMetadata.js";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};

test("direct trailer urls from meta.trailers are kept after YouTube ids", () => {
  const entries = collectTrailerEntries({
    trailers: [
      { ytId: "dQw4w9WgXcQ", name: "Official" },
      {
        url: "https://cdn.example.com/trailer.m3u8",
        title: "Direct",
        thumbnail: "https://img/direct.jpg"
      }
    ]
  });
  assert.deepEqual(
    entries.map((entry) => [entry.ytId, entry.url, entry.name]),
    [
      ["dQw4w9WgXcQ", "", "Official"],
      ["", "https://cdn.example.com/trailer.m3u8", "Direct"]
    ]
  );
  assert.equal(entries[1].thumbnail, "https://img/direct.jpg");
});

test("trailerStreams are Stream Objects with url, title and thumbnail", () => {
  const entries = collectTrailerEntries({
    trailerStreams: [
      {
        title: "Trailer",
        url: "https://cdn.example.com/trailer.mp4",
        thumbnail: "https://img/t.jpg"
      }
    ]
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].url, "https://cdn.example.com/trailer.mp4");
  assert.equal(entries[0].name, "Trailer");
});

test("legacy trailer names come from the stream with the same YouTube id", () => {
  const entries = collectTrailerEntries({
    trailers: [{ ytId: "dQw4w9WgXcQ" }],
    trailerStreams: [{ ytId: "dQw4w9WgXcQ", title: "Named by the add-on" }]
  });
  assert.equal(entries[0].name, "Named by the add-on");
});

test("the detail trailer source is a direct video when the stream has a url", async () => {
  const { resolveTrailerSource } =
    await import("../../ui/screens/detail/metaDetailsScreenHelpers-06-build-youtube-embed-url.js");
  const source = resolveTrailerSource({
    trailerStreams: [
      {
        title: "Direct",
        url: "https://cdn.example.com/trailer.m3u8",
        thumbnail: "https://img/t.jpg"
      }
    ]
  });
  assert.equal(source.kind, "video");
  assert.equal(source.url, "https://cdn.example.com/trailer.m3u8");
  assert.equal(source.name, "Direct");
});

test("duplicates and non-http urls are ignored", () => {
  const entries = collectTrailerEntries({
    trailers: [
      { ytId: "dQw4w9WgXcQ" },
      { url: "magnet:?xt=urn:btih:abc" },
      { url: "https://cdn.example.com/trailer.mp4" }
    ],
    trailerStreams: [{ ytId: "dQw4w9WgXcQ" }, { url: "https://cdn.example.com/trailer.mp4" }]
  });
  assert.equal(entries.length, 2);
});

test("the add-on description is kept unless it already is the name", () => {
  const ytId = "dQw4w9WgXcQ";
  const entries = collectTrailerEntries({
    trailers: [{ ytId, name: "Teaser" }, { url: "https://cdn/a.mp4", description: "Only text" }],
    trailerStreams: [
      { ytId, title: "Other" },
      { ytId, description: "4K\nDub" },
      { url: "https://cdn/b.mp4", title: "Final", description: "Final" },
      { url: "https://cdn/c.mp4", name: "Clip", description: "Behind the scenes" }
    ]
  });
  assert.deepEqual(
    entries.map((entry) => [entry.name, entry.description]),
    [
      ["Teaser", "4K\nDub"],
      ["Only text", ""],
      ["Final", ""],
      ["Clip", "Behind the scenes"]
    ]
  );
});
