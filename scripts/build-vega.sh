#!/usr/bin/env bash
# Builds the staged Vega OS app: armv7 for the Fire TV sticks (default), aarch64
# for the simulator on Apple Silicon.
set -euo pipefail
cd "$(dirname "$0")"
arch=${1:-armv7}
version=$(node -p "require('../package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
bash prepare-vega-shaka.sh
bash prepare-vega-engine.sh "$arch"
cd ../vega
cp "engine/native/$arch/local/LICENSES.txt" assets/Nuvio-Usenet-LICENSES.txt
# Keep the tracked template unchanged between releases.
backup=$(mktemp)
cp manifest.toml "$backup"
trap 'cp "$backup" manifest.toml; rm -f "$backup"' EXIT
node - "$version" <<'NODE'
const fs = require("node:fs");
const version = process.argv[2];
const [major, minor, patch] = version.split(".").map(Number);
if (minor >= 1000 || patch >= 1000) throw Error("Vega version overflow");
const build = major * 1000000 + minor * 1000 + patch;
const manifest = fs.readFileSync("manifest.toml", "utf8")
  .replace(/^version = .*$/m, 'version = "' + version + '"')
  .replace(/^build-number = .*$/m, "build-number = " + build);
fs.writeFileSync("manifest.toml", manifest);
NODE
npx react-native build-vega --build-type Release --target "$arch"
if [[ "$arch" == armv7 ]]; then
  cp build/armv7-release/nuvio-vega_armv7.vpkg "build/NuvioTV-Vega-armv7-$version.vpkg"
fi
