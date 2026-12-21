/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// EngineFS getStatistics() reports connected peers but no seed count, even
// though each wire tracks isSeeder. Android's engine reports connectedSeeds,
// so expose the same measured count of connected seeder wires.
module.exports = function patchEngineFsSeeds(source) {
  var code = String(source || "");
  if (code.indexOf("/* NUVIO_ENGINEFS_SEEDS */") >= 0) return code;
  var target = "function getStatistics(e,idx){if(!e)return null;var s={infoHash:e.infoHash,";
  var index = code.indexOf(target);
  if (index < 0) {
    // A future vendored runtime may already report the seed count.
    var fnAt = code.indexOf("function getStatistics(e,idx){");
    var head = fnAt >= 0 ? code.slice(fnAt, fnAt + 400) : "";
    if (head.indexOf("seeds:") >= 0) return code + "\n/* NUVIO_ENGINEFS_SEEDS */\n";
    throw new Error("Unsupported EngineFS statistics layout: seeds");
  }
  if (code.indexOf(target, index + target.length) >= 0) {
    throw new Error("Unsupported EngineFS statistics layout: duplicate seeds target");
  }
  var replacement =
    "function getStatistics(e,idx){if(!e)return null;" +
    "var __nuvioSeeds=0,__nuvioWires=e.swarm.wires;" +
    "for(var __nuvioWi=0;__nuvioWi<__nuvioWires.length;__nuvioWi++){" +
    "if(__nuvioWires[__nuvioWi].isSeeder===!0)__nuvioSeeds++}" +
    "var s={infoHash:e.infoHash,seeds:__nuvioSeeds,";
  return code.replace(target, replacement) + "\n/* NUVIO_ENGINEFS_SEEDS */\n";
};
