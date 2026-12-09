import assert from "node:assert/strict";
import test from "node:test";
import { buildTemplateValues } from "./debridStreamPresentationHelpers-05-build-template-values.js";

const serverStream = {
  name: "Movie",
  description: "Original server text",
  addonName: "Jellyfin",
  behaviorHints: { filename: "Movie.2024.1080p.WEB-DL.mkv", videoSize: 1500000000 },
  serverFormat: {
    service: "Jellyfin",
    server: "Living Room",
    source: "Jellyfin",
    filename: "Movie.2024.1080p.WEB-DL.mkv",
    bitrateKbps: 8400,
    parsed: {
      parsedTitle: "Movie",
      year: 2024,
      resolution: "1080p",
      codec: "HEVC",
      quality: "WEB-DL",
      hdr: [],
      audio: ["DTS-HD MA"],
      channels: ["5.1"],
      languages: ["en"]
    }
  }
};

test("a media server result supplies the same template fields as a debrid stream", () => {
  const values = buildTemplateValues(serverStream, {});
  assert.equal(values["service.shortName"], "Jellyfin");
  assert.equal(values["service.name"], "Living Room");
  assert.equal(values["stream.type"], "server");
  assert.equal(values["service.cached"], true);
  assert.equal(values["stream.resolution"], "1080p");
  assert.equal(values["stream.quality"], "WEB-DL");
  assert.equal(values["stream.encode"], "HEVC");
  assert.equal(values["stream.audioTags"][0], "DTS-HD MA");
  assert.equal(values["stream.audioChannels"][0], "5.1");
  assert.equal(values["stream.bitrate"], "8.4 Mbps");
  assert.equal(values["stream.filename"], "Movie.2024.1080p.WEB-DL.mkv");
});

test("a server result keeps its usual text when the template renders nothing", async () => {
  const { formatManagedStream } = await import("./debridStreamPresentationHelpers-05-build-template-values.js");
  const formatted = formatManagedStream(serverStream, {}, { streamNameTemplate: "", streamDescriptionTemplate: "" });
  assert.equal(formatted.name, "Movie");
  assert.equal(formatted.description, "Original server text");
});
