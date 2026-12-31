import JSZip from "jszip";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const version = JSON.parse(await readFile(root + "package.json", "utf8")).version;
const source = root + "services/vidaa/runtime/";
const zip = new JSZip();

async function add(relative = "") {
  for (const entry of await readdir(source + relative, { withFileTypes: true })) {
    const name = relative + entry.name;
    if (entry.isDirectory()) await add(name + "/");
    else if (entry.isFile()) zip.file(name, await readFile(source + name));
  }
}
await add();
const output = root + `NuvioTV-VIDAA-${version}.zip`;
await writeFile(
  output,
  await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 }
  })
);
console.log(`Packaged ${output}`);
