import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ENV_PROPERTY_KEYS, normalizeEnvProperties, parseProperties } from "./envProperties.mjs";

const example = parseProperties(
  await readFile(new URL("../local.example.properties", import.meta.url), "utf8")
);
assert.deepEqual(Object.keys(example).sort(), [...ENV_PROPERTY_KEYS].sort());

const defaults = {
  PARENTAL_GUIDE_API_URL: "https://api.tiffara.com/",
  TRAKT_API_URL: "https://api.trakt.tv/",
  TRAKT_REDIRECT_URI: "urn:ietf:wg:oauth:2.0:oob"
};
async function loadConfig(properties, name) {
  globalThis.__NUVIO_ENV__ = normalizeEnvProperties(properties);
  return import(`../js/config.js?${name}`);
}
const missing = await loadConfig({}, "missing");
const blank = await loadConfig(
  Object.fromEntries(Object.keys(defaults).map((key) => [key, ""])),
  "blank"
);
const custom = await loadConfig(
  Object.fromEntries(Object.keys(defaults).map((key) => [key, `https://example.test/${key}`])),
  "custom"
);
for (const [key, value] of Object.entries(defaults)) {
  assert.equal(missing[key], value);
  assert.equal(blank[key], value);
  assert.equal(custom[key], `https://example.test/${key}`);
}
