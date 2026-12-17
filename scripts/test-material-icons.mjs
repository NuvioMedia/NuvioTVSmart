import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const baseCss = readFileSync(new URL("../css/base.css", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const font = readFileSync(new URL("../assets/fonts/MaterialIcons-Regular.woff2", import.meta.url));

assert.equal(font.subarray(0, 4).toString("ascii"), "wOF2", "Material Icons font is a WOFF2 file");
assert.match(
  baseCss,
  /@font-face\s*\{[^}]*font-family:\s*"Material Icons";[^}]*src:\s*url\("\.\.\/assets\/fonts\/MaterialIcons-Regular\.woff2"\)\s*format\("woff2"\);/s,
  "base.css defines the bundled Material Icons face"
);
assert.match(
  baseCss,
  /\.material-icons\s*\{[^}]*font-family:\s*"Material Icons";[^}]*font-size:\s*24px;/s,
  "base.css provides the Material Icons base rules locally"
);
assert.doesNotMatch(
  appJs,
  /fonts\.googleapis\.com\/icon/,
  "app.js does not load the remote icon stylesheet"
);
assert.doesNotMatch(
  appJs,
  /materialIconsStylesheetLoaded/,
  "app.js preloads the bundled icon font directly"
);
assert.match(
  appJs,
  /document\.fonts\.load\('24px "Material Icons"', "home"\)/,
  "app.js still waits for the local icon font before revealing ligatures"
);
