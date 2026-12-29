import { Environment } from "../environment.js";

// Letters and marks add-ons use in stream names and that the TV font cannot draw.
const REPLACEMENTS = {};
Array.from("ᴀaʙbᴄcᴅdᴇeꜰfɢgʜhɪiᴊjᴋkʟlᴍmɴnᴏoᴘpꞯqʀrꜱsᴛtᴜuᴠvᴡwʏyᴢz⛉📦⛿🌐✎📄➤▶▸▶").forEach(
  (symbol, index, all) => {
    if (index % 2 === 0) REPLACEMENTS[symbol] = all[index + 1];
  }
);
const STYLED_RANGES = [
  [0x2102, 0x2124],
  [0x1d43, 0x1dbf],
  [0x24b6, 0x24e9],
  [0x1d400, 0x1d7ff],
  [0x1f130, 0x1f149]
];

function drawable(symbol) {
  if (symbol < "\u0250") return symbol;
  if (REPLACEMENTS[symbol]) return REPLACEMENTS[symbol];
  const code = symbol.codePointAt(0);
  if (code >= 0x1f150 && code <= 0x1f189 && (code - 0x1f150) % 32 < 26) {
    return String.fromCharCode(65 + ((code - 0x1f150) % 32));
  }
  const styled = STYLED_RANGES.some(([first, last]) => code >= first && code <= last);
  return styled && symbol.normalize("NFKC").length === 1 && code !== 0x2122
    ? symbol.normalize("NFKC")
    : symbol;
}

/** Display only: never use the result in URLs, stream ids or requests. */
export function readableVidaaText(value) {
  return Environment.isVidaa() && value ? Array.from(String(value), drawable).join("") : value;
}
