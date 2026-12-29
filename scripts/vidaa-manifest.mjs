import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function writeVidaaManifest(directory, version) {
  const files = {};
  async function visit(relative) {
    for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
      const file = relative + entry.name;
      if (entry.isDirectory()) await visit(file + "/");
      else if (entry.isFile() && file !== "vidaa.json") {
        const bytes = await readFile(join(directory, file));
        files[file] = createHash("sha256").update(bytes).digest("hex");
      }
    }
  }
  await visit("");
  await writeFile(
    join(directory, "vidaa.json"),
    JSON.stringify(
      {
        application: "com.nuvio.tv",
        platform: "vidaa",
        format: 1,
        version,
        entry: "service.cjs",
        files
      },
      null,
      2
    ) + "\n"
  );
}
