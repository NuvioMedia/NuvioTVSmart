import { readFile, writeFile, copyFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const NZB_ROUTE = 'enginefs.router.use("/nzb",nzbHttp.router())';

// Reuse the bundled EngineFS library without booting the Tizen HTTP server.
export async function stageEngine(root, dest) {
  const runtime = root + "services/tizen/runtime/";
  let source = await readFile(runtime + "media-http.cjs", "utf8");
  const entry = ",__webpack_require__(__webpack_require__.s=689)";
  const modules = {
    rar: 1431,
    zip: 1544,
    "7zip": 1597,
    tar: 1605,
    tgz: 1612
  };
  if (
    !source.includes(entry) ||
    !source.includes("enginefs=__webpack_require__(263)") ||
    !source.includes("enginefs.engine=__webpack_require__(1133)") ||
    !source.includes("nzbHttp=__webpack_require__(1399)") ||
    !source.includes(NZB_ROUTE) ||
    !Object.entries(modules).every(([, id]) => source.includes(`Http=__webpack_require__(${id})`))
  )
    throw Error("EngineFS bundle layout has changed");
  // The provider patches add their routes next to the NZB one, so it moves to the exported app.
  source = source.replace(NZB_ROUTE, "0").replace(
    entry,
    () => `;const engine=__webpack_require__(263);
engine.engine=__webpack_require__(1133);
module.exports={engine,usenet:{
  setPort:(port)=>__webpack_require__(1399).setPort(port),
  app(){
    const enginefs=engine,nzbHttp=__webpack_require__(1399);
    enginefs.loggingEnabled=false;
    ${Object.entries(modules)
      .map(([name, id]) => `enginefs.router.use("/${name}",__webpack_require__(${id}).router());`)
      .join("\n    ")}
    ${NZB_ROUTE};
    return enginefs.app();
  }
}};`
  );
  for (const name of [
    "enginefs-seeds",
    "enginefs-upload-speed",
    "usenet-nzb-selection",
    "usenet-provider-test",
    "usenet-stats",
    "usenet-provider-tune"
  ])
    source = require(runtime + name + "-patch.cjs")(source);
  await writeFile(dest + "/engine.cjs", source);
  await copyFile(runtime + "usenet-provider-tune.cjs", dest + "/usenet-provider-tune.cjs");
  for (const name of ["engine-worker", "usenet-worker"])
    await copyFile(root + "services/vidaa/" + name + ".cjs", dest + "/" + name + ".cjs");
}
