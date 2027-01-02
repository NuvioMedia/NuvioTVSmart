/* Shared by Tizen and bundled webOS services. Keep injected code ES5. */
// EngineFS only marks a wire as a seeder when peerPieces.length equals the
// piece count exactly. A bitfield is stored per byte (8 pieces), so when the
// piece count is not a multiple of 8 no seeder is ever detected. Accept any
// bitfield long enough to cover all pieces.
module.exports = function patchEngineFsSeedDetection(source) {
  var code = String(source || "");
  if (code.indexOf("/* NUVIO_ENGINEFS_SEED_DETECTION */") >= 0) return code;
  var target =
    "checkseeder=function(){if(wire.peerPieces.length===torrent.pieces.length){for(;i<torrent.pieces.length;++i)if(!wire.peerPieces[i])return;wire.isSeeder=!0}}";
  var fixed =
    "checkseeder=function(){if(wire.peerPieces.length>=torrent.pieces.length){for(;i<torrent.pieces.length;++i)if(!wire.peerPieces[i])return;wire.isSeeder=!0}}";
  var index = code.indexOf(target);
  if (index < 0) {
    if (code.indexOf(fixed) >= 0) {
      return code + "\n/* NUVIO_ENGINEFS_SEED_DETECTION */\n";
    }
    throw new Error("Unsupported EngineFS seed detection layout");
  }
  if (code.indexOf(target, index + target.length) >= 0) {
    throw new Error("Unsupported EngineFS seed detection layout: duplicate target");
  }
  return code.replace(target, fixed) + "\n/* NUVIO_ENGINEFS_SEED_DETECTION */\n";
};
