import postcss from "postcss";

// Compose mirrors every Android screen for Arabic and Hebrew. This produces the
// same result for the TVs: a second stylesheet with left and right exchanged,
// loaded instead of the normal one (js/i18n/layoutDirection.js), so left-to-right
// languages pay nothing and the cascade stays the one that was written.

// Drawn left to right on Android whatever the language: LocalLayoutDirection is
// forced to Ltr around them. Their markup carries dir="ltr". Subtitle cues are
// positioned by the file, not by the interface.
const LTR_ISLANDS =
  /\.(?:nuvio-loading-indicator\.has-loader-sprite|nuvio-launch-sprite|player-(?:progress-|controls-(?:bar|row)|control-(?:buttons|btn|icon|label)|time-label|chapter-(?:mark|current-title)|seek-|html-subtitle|ass-subtitles|bitmap-subtitles|subtitle-delay-slider)|detail-trailer-(?:control-bar|controls-row|controls-bottom|progress|time)|profile-pin-box|party-code-(?:slot|char|caret|line))/;
// The loader and launch sheets store their frames in that order too, so their steps stay as written.
const LTR_KEYFRAMES = /^(?:homeLoadingSprite|nuvio-launch-sprite)/;
// Rules already written for right to left.
const RTL_RULES = /\[dir=["']?rtl["']?\]|-rtl\b/;

const SIDES = { left: "right", right: "left" };
const swapSides = (text) => text.replace(/\b(left|right)\b/gi, (side) => SIDES[side.toLowerCase()]);

/** Split at the top level only: "a(b, c) d" on spaces gives ["a(b, c)", "d"]. */
function split(value, separator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let part = "";
  for (const char of value) {
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (!depth && !quote && (separator === "," ? char === "," : /\s/.test(char))) {
      if (part.trim()) parts.push(part.trim());
      part = "";
    } else part += char;
  }
  if (part.trim()) parts.push(part.trim());
  return parts;
}

function negate(value) {
  if (/^[+-]?0(?:\.0+)?[a-z%]*$/i.test(value)) return value;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-z%]*$/i.test(value)) {
    return value.startsWith("-") ? value.slice(1) : `-${value.replace(/^\+/, "")}`;
  }
  // Chromium 38 and 47 accept calc() here and reject a bare minus on a function.
  return `calc((${/^calc\((.*)\)$/s.exec(value)?.[1] ?? value})*-1)`;
}

/** The same point measured from the other edge; only percentages can be converted. */
function mirrorPosition(value) {
  if (/^(?:left|right)$/i.test(value)) return swapSides(value);
  if (/^[+-]?0(?:\.0+)?(?:px|rem|em|vw|vh)?$/i.test(value)) return "100%";
  const percent = /^([+-]?[\d.]+)%$/.exec(value);
  if (percent) return `${Number((100 - Number(percent[1])).toFixed(4))}%`;
  return value;
}

function mirrorPoint(value) {
  const parts = split(value, " ");
  if (!parts.length) return value;
  // "right 10px top 4px" measures from the named edge.
  if (parts.length > 2) return parts.map(swapSides).join(" ");
  if (/^(?:top|bottom)$/i.test(parts[0]) && parts.length > 1) {
    return `${parts[0]} ${mirrorPosition(parts[1])}`;
  }
  return [mirrorPosition(parts[0]), ...parts.slice(1)].join(" ");
}

function mirrorGradient(name, body) {
  const args = split(body, ",");
  if (/linear/i.test(name)) {
    const angle = /^([+-]?[\d.]+)(deg|turn)$/i.exec(args[0]);
    if (angle) args[0] = `${negate(angle[1] + angle[2])}`;
    else if (/\b(?:left|right)\b/i.test(args[0]) && !/[(#]/.test(args[0])) {
      args[0] = swapSides(args[0]);
    }
  } else if (/\bat\b/i.test(args[0])) {
    args[0] = args[0].replace(/\bat\s+(.+)$/i, (_, point) => `at ${mirrorPoint(point)}`);
  }
  return `${name}(${args.join(",")})`;
}

/** Replace each function call whose name matches, honouring nested parentheses. */
function mapFunctions(value, pattern, replace) {
  let output = "";
  let index = 0;
  const finder = new RegExp(`(^|[^\\w-])(${pattern})\\(`, "gi");
  for (let match = finder.exec(value); match; match = finder.exec(value)) {
    const open = finder.lastIndex;
    let depth = 1;
    let end = open;
    while (end < value.length && depth) {
      if (value[end] === "(") depth += 1;
      else if (value[end] === ")") depth -= 1;
      end += 1;
    }
    output += value.slice(index, match.index + match[1].length);
    output += replace(match[2], value.slice(open, end - 1));
    index = end;
    finder.lastIndex = end;
  }
  return output + value.slice(index);
}

const GRADIENTS = "(?:-webkit-)?(?:repeating-)?(?:linear|radial)-gradient";

function mirrorTransform(value) {
  return mapFunctions(
    value,
    "translate3d|translateX|translate|rotateZ|rotate|skewX|skew",
    (name, body) => {
      const args = split(body, ",");
      if (/^skew$/i.test(name)) return `${name}(${args.map(negate).join(",")})`;
      args[0] = negate(args[0]);
      return `${name}(${args.join(",")})`;
    }
  );
}

function mirrorBox(value) {
  const parts = split(value, " ");
  return parts.length === 4 ? [parts[0], parts[3], parts[2], parts[1]].join(" ") : value;
}

function mirrorRadius(value) {
  return value
    .split("/")
    .map((half) => {
      const [a, b, c, d] = split(half, " ");
      if (b === undefined) return half.trim();
      if (c === undefined) return `${b} ${a}`;
      return d === undefined ? `${b} ${a} ${b} ${c}` : `${b} ${a} ${d} ${c}`;
    })
    .join("/");
}

function mirrorShadow(value) {
  return split(value, ",")
    .map((layer) => {
      let done = false;
      return split(layer, " ")
        .map((part) => {
          if (done || !/^[+-]?[\d.]|^calc\(/i.test(part)) return part;
          done = true;
          return negate(part);
        })
        .join(" ");
    })
    .join(",");
}

function mirrorBackground(value) {
  return split(value, ",")
    .map((layer) =>
      /gradient\(/i.test(layer)
        ? mapFunctions(layer, GRADIENTS, mirrorGradient)
        : split(layer, " ")
            .map((part) => (/\(/.test(part) ? part : swapSides(part)))
            .join(" ")
    )
    .join(",");
}

export function mirrorDeclaration(prop, value) {
  const important = /\s*!important$/i.exec(value)?.[0] || "";
  const plain = important ? value.slice(0, -important.length) : value;
  // Custom properties are measured from the start edge by the mirrored rules that
  // use them; only the ones holding a whole gradient or shadow are directional.
  const name = prop.replace(/^-webkit-/, "").toLowerCase();
  let mirrored = plain;
  let nextProp = prop;
  if (prop.startsWith("--")) {
    mirrored = mapFunctions(plain, GRADIENTS, mirrorGradient);
  } else if (/^(?:left|right)$|-(?:left|right)(?:-|$)/.test(name)) {
    nextProp = swapSides(prop);
    if (/^border-(?:top|bottom)-(?:left|right)-radius$/.test(name)) mirrored = plain;
  } else if (
    /^(?:margin|padding|inset|border-(?:width|color|style))$|^scroll-(?:margin|padding)$/.test(name)
  ) {
    mirrored = mirrorBox(plain);
  } else if (name === "border-radius") {
    mirrored = mirrorRadius(plain);
  } else if (/^(?:text-align|float|clear|justify-content)$/.test(name)) {
    mirrored = swapSides(plain);
  } else if (name === "transform") {
    mirrored = mirrorTransform(plain);
  } else if (/^(?:transform-origin|perspective-origin|object-position)$/.test(name)) {
    mirrored = mirrorPoint(plain);
  } else if (/^(?:background|mask|mask-box-image)-position$/.test(name)) {
    mirrored = split(plain, ",").map(mirrorPoint).join(",");
  } else if (/^(?:background|mask|mask-box-image|border-image)(?:-image|-source)?$/.test(name)) {
    mirrored = mirrorBackground(plain);
  } else if (/^(?:box|text)-shadow$/.test(name)) {
    mirrored = mirrorShadow(plain);
  } else if (/^(?:transition(?:-property)?|will-change)$/.test(name)) {
    mirrored = plain.replace(
      /(^|[\s,-])(left|right)(?=$|[\s,-])/gi,
      (_, lead, side) => lead + SIDES[side.toLowerCase()]
    );
  } else if (name === "clip-path") {
    mirrored = mapFunctions(plain, "inset", (fn, body) => `${fn}(${mirrorBox(body)})`);
  } else if (name === "filter") {
    mirrored = mapFunctions(plain, "drop-shadow", (fn, body) => `${fn}(${mirrorShadow(body)})`);
  }
  return { prop: nextProp, value: mirrored + important };
}

export function rtlCssPlugin() {
  return {
    postcssPlugin: "nuvio-rtl-css",
    Once(root) {
      root.walkRules((rule) => {
        if (LTR_KEYFRAMES.test(rule.parent.params)) return;
        const selectors = rule.selectors || [];
        const fixed = selectors.filter(
          (selector) => LTR_ISLANDS.test(selector) || RTL_RULES.test(selector)
        );
        if (fixed.length === selectors.length) return;
        if (fixed.length) {
          rule.cloneBefore({ selectors: fixed });
          rule.selectors = selectors.filter((selector) => !fixed.includes(selector));
        }
        rule.each((decl) => {
          if (decl.type !== "decl") return;
          Object.assign(decl, mirrorDeclaration(decl.prop, decl.value));
        });
      });
    }
  };
}
rtlCssPlugin.postcss = true;

export async function buildRtlCss(css) {
  return (await postcss([rtlCssPlugin()]).process(css, { from: undefined })).css;
}
