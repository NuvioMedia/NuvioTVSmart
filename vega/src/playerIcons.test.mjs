import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stagePlayerIcons } from "../../scripts/vega-player-icons.mjs";

async function setup(t, extra = "") {
  const root = await mkdtemp(join(tmpdir(), "vega-icons-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assets = pathToFileURL(join(root, "assets") + "/");
  const originals = pathToFileURL(join(root, "shell") + "/");
  const path = "assets/icons/ic_player_play.svg";
  const file = new URL(path, assets);
  const chunk = new URL("chunks/player.js", assets);
  for (const dir of [originals, new URL(".", file), new URL(".", chunk)])
    await mkdir(dir, { recursive: true });
  await writeFile(new URL("ic_player_play.svg", originals), "original\r\n");
  await writeFile(file, "updated");
  await writeFile(chunk, JSON.stringify(path));
  await writeFile(new URL("app.bundle.js", assets), extra);
  return { assets, originals, file, chunk };
}

test("Vega serves current artwork from the UI while retaining exact shell bytes", async (t) => {
  const { assets, originals, file, chunk } = await setup(t);
  await stagePlayerIcons(assets, originals);
  assert.equal(await readFile(file, "utf8"), "original\r\n");
  assert.equal(
    JSON.parse(await readFile(chunk, "utf8")),
    "data:image/svg+xml;base64," + Buffer.from("updated").toString("base64")
  );
});

test("shared or dynamically referenced icons stay in the native update", async (t) => {
  const { assets, originals, file } = await setup(
    t,
    'const icon = "assets/icons/ic_player_" + id;'
  );
  await stagePlayerIcons(assets, originals);
  assert.equal(await readFile(file, "utf8"), "updated");
});

test("missing artwork fails packaging instead of using stale artwork", async (t) => {
  const { assets, originals, file } = await setup(t);
  await rm(file);
  await assert.rejects(stagePlayerIcons(assets, originals), { code: "ENOENT" });
});
