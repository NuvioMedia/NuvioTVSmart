import assert from "node:assert/strict";
import test from "node:test";

import { SubtitleApi } from "../remote/api/subtitleApi.js";
import { subtitleRepository } from "./subtitleRepository.js";

test("fetchSubtitlesFromAddon retries once on transient HTTP 503 failure and returns subtitles", async () => {
  const originalGetSubtitles = SubtitleApi.getSubtitles;
  let attempts = 0;

  SubtitleApi.getSubtitles = async () => {
    attempts += 1;
    if (attempts === 1) {
      const error = new Error("Service Unavailable");
      error.status = 503;
      throw error;
    }
    return {
      subtitles: [
        {
          id: "sub-pl-1",
          url: "https://subs.example.test/ep2.pl.srt",
          lang: "pol"
        }
      ]
    };
  };

  try {
    const addon = {
      baseUrl: "https://sub-addon.example.test",
      displayName: "OpenSubtitles",
      idPrefixes: ["tt"]
    };
    const results = await subtitleRepository.fetchSubtitlesFromAddon(
      addon,
      "series",
      ["tt0773262:1:2"],
      "tt0773262:1:2",
      { retryDelayMs: 0 }
    );
    assert.equal(attempts, 2);
    assert.equal(results.length, 1);
    assert.equal(results[0].url, "https://subs.example.test/ep2.pl.srt");
  } finally {
    SubtitleApi.getSubtitles = originalGetSubtitles;
  }
});

test("fetchSubtitlesFromAddon does not retry hard HTTP 404 responses", async () => {
  const originalGetSubtitles = SubtitleApi.getSubtitles;
  let attempts = 0;

  SubtitleApi.getSubtitles = async () => {
    attempts += 1;
    const error = new Error("Not Found");
    error.status = 404;
    throw error;
  };

  try {
    const addon = {
      baseUrl: "https://sub-addon.example.test",
      displayName: "OpenSubtitles",
      idPrefixes: ["tt"]
    };
    const results = await subtitleRepository.fetchSubtitlesFromAddon(
      addon,
      "series",
      ["tt0773262:1:2"],
      "tt0773262:1:2",
      { retryDelayMs: 0 }
    );
    assert.equal(attempts, 1);
    assert.deepEqual(results, []);
  } finally {
    SubtitleApi.getSubtitles = originalGetSubtitles;
  }
});
