import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const defaults = new URL("../vega/shell-icons/", import.meta.url);

// The 1.7.0 player already embeds these images in its downloadable chunk.
// Keep the original on-disk files for the packaged shell. Never substitute
// a fallback for an icon referenced outside that chunk.
export async function stagePlayerIcons(assets, originals = defaults) {
  const chunk = new URL("chunks/player.js", assets);
  const icons = new URL("assets/icons/", assets);
  const baseline = (await readdir(originals)).filter((name) => /^ic_player_\w+\.svg$/.test(name));
  let player = await readFile(chunk, "utf8");
  const embedded = new Set(player.match(/"assets\/icons\/ic_player_\w+\.svg"/g));
  for (const quoted of embedded) {
    const icon = await readFile(new URL(JSON.parse(quoted), assets), "base64");
    player = player.replaceAll(quoted, `"data:image/svg+xml;base64,${icon}"`);
  }
  await writeFile(chunk, player);

  const changed = [];
  for (const name of baseline) {
    const original = await readFile(new URL(name, originals));
    const file = new URL(name, icons);
    const current = await readFile(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (current && !original.equals(current) && embedded.has(`"assets/icons/${name}"`))
      changed.push({ file, original });
  }
  if (!changed.length) return;
  for (const rel of await readdir(assets, { recursive: true })) {
    if (!/\.(?:js|css|html|json|svg)$/i.test(rel) || rel === "app.bundle.legacy.js") continue;
    const source = await readFile(join(fileURLToPath(assets), rel), "utf8");
    // Preserve the full build if runtime lookup or any file reference remains.
    if (source.includes("ic_player_")) return;
  }
  for (const { file, original } of changed) await writeFile(file, original);
}
