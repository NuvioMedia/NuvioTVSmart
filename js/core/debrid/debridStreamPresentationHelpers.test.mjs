import assert from "node:assert/strict";
import test from "node:test";

const { facts, languagesFromText } = await import("./debridStreamPresentationHelpers-02-has-token.js");
const { matchesFilters, resolveLanguageChoice } = await import(
  "./debridStreamPresentationHelpers-03-effective-settings.js"
);
const { compareKey } = await import("./debridStreamPresentationHelpers-04-compare-key.js");

test("the case-sensitive iT iTunes tag is not Italian and original resolves to the content language", () => {
  assert.deepEqual(languagesFromText([], "Movie.FRENCH.iT.1080p"), ["FR"]);
  assert.deepEqual(languagesFromText(["iT"], "Movie.ITALIAN.1080p"), ["IT"]);
  const fact = facts({
    name: "Movie.FRENCH.iT.1080p",
    clientResolve: { stream: { raw: { parsed: { originalLanguage: "it" } } } }
  });
  assert.deepEqual(fact.languages, ["FR"]);
  assert.equal(fact.originalLanguage, "IT");
  assert.equal(resolveLanguageChoice("original", fact.originalLanguage), "IT");
});

test("original language filters apply to required and excluded languages", () => {
  const italianOriginal = facts({
    name: "Movie.ITA.1080p",
    clientResolve: { stream: { raw: { parsed: { originalLanguage: "it" } } } }
  });
  assert.equal(
    matchesFilters(italianOriginal, {
      requiredLanguages: ["original"],
      excludedLanguages: [],
      preferredLanguages: []
    }),
    true
  );
  assert.equal(
    matchesFilters(italianOriginal, {
      requiredLanguages: [],
      excludedLanguages: ["original"],
      preferredLanguages: []
    }),
    false
  );
  const englishTrack = facts({
    name: "Movie.ENG.1080p",
    clientResolve: { stream: { raw: { parsed: { originalLanguage: "it" } } } }
  });
  assert.equal(
    matchesFilters(englishTrack, {
      requiredLanguages: [],
      excludedLanguages: ["original"],
      preferredLanguages: []
    }),
    true
  );
});

test("language priority resolves original per stream when comparing", () => {
  const originalItalian = facts({
    name: "Movie.ITA.1080p",
    clientResolve: { stream: { raw: { parsed: { originalLanguage: "it" } } } }
  });
  const english = facts({
    name: "Movie.ENG.1080p",
    clientResolve: { stream: { raw: { parsed: { originalLanguage: "it" } } } }
  });
  assert.ok(
    compareKey(originalItalian, english, { key: "LANGUAGE" }, { preferredLanguages: ["original"] }) < 0
  );
});
