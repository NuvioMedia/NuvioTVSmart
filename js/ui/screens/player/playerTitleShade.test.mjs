import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = (
  await Promise.all(
    ["30", "35"].map((part) =>
      readFile(new URL(`../../../../css/components-${part}.css`, import.meta.url), "utf8")
    )
  )
).join("\n");

function lastValue(selector, property) {
  const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, head]) => head.trim().split("\n").pop().trim() === selector)
    .map(([, , body]) => body);
  return bodies
    .map((body) => new RegExp(`(?:^|\\s)${property}:([^;]+);`).exec(body)?.[1])
    .filter(Boolean)
    .pop();
}

const height = Number(
  /([\d.]+)px\)$/.exec(lastValue(".player-controls-gradient-bottom", "height"))[1]
);
const stops = [
  ...lastValue(".player-controls-gradient-bottom", "background").matchAll(
    /rgba\(0, 0, 0, ([\d.]+)\) ([\d.]+)%/g
  )
].map(([, alpha, percent]) => ({ alpha: Number(alpha), at: (Number(percent) / 100) * height }));

function brightnessOverWhite(aboveBottom) {
  const at = height - aboveBottom;
  const next = stops.findIndex((stop) => stop.at >= at);
  if (next < 1) return 1;
  const [from, to] = [stops[next - 1], stops[next]];
  return 1 - (from.alpha + ((to.alpha - from.alpha) * (at - from.at)) / (to.at - from.at));
}

const luminance = (level) => (level <= 0.03928 ? level / 12.92 : ((level + 0.055) / 1.055) ** 2.4);

// Middle of each line above the lower edge of a 1920x1080 screen: 48 padding, 96 buttons,
// 32 gap, 12 bar, 24 gap, then lines of 40, 48 and 64.
for (const [line, aboveBottom, opacity] of [
  ["title", 332, 1],
  ["episode line", 276, 0.9],
  ["year and rating", 232, 0.68]
]) {
  test(`the ${line} can be read over a white picture`, () => {
    const behind = brightnessOverWhite(aboveBottom);
    const text = opacity + (1 - opacity) * behind;
    const contrast = (luminance(text) + 0.05) / (luminance(behind) + 0.05);
    assert.ok(contrast >= 3, `contrast is ${contrast.toFixed(2)} to 1`);
  });
}
