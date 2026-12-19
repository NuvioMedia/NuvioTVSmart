/* Shared by the Tizen and bundled webOS services. Keep injected code ES5. */
// EngineFS getStatistics() read the swarm download speedometer for both
// downloadSpeed and uploadSpeed, so the P2P overlay showed the download rate
// as the upload rate. Report the swarm's own upload speedometer instead.
module.exports = function patchEngineFsUploadSpeed(source) {
  var code = String(source || "");
  if (code.indexOf("/* NUVIO_ENGINEFS_UPLOAD_SPEED */") >= 0) return code;
  var target = "downloadSpeed:e.swarm.downloadSpeed(),uploadSpeed:e.swarm.downloadSpeed()";
  var fixed = "downloadSpeed:e.swarm.downloadSpeed(),uploadSpeed:e.swarm.uploadSpeed()";
  var index = code.indexOf(target);
  if (index < 0) {
    // A future vendored runtime may already report the swarm upload speed.
    if (code.indexOf(fixed) >= 0) return code + "\n/* NUVIO_ENGINEFS_UPLOAD_SPEED */\n";
    throw new Error("Unsupported EngineFS statistics layout: upload speed");
  }
  if (code.indexOf(target, index + target.length) >= 0) {
    throw new Error("Unsupported EngineFS statistics layout: duplicate upload speed target");
  }
  code = code.replace(target, fixed);
  return code + "\n/* NUVIO_ENGINEFS_UPLOAD_SPEED */\n";
};
