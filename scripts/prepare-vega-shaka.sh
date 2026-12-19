#!/usr/bin/env bash
# Build the release-only variant of Amazon's Vega port. Keep build dependencies
# out of the application and discard the temporary checkout after compilation.
set -euo pipefail
cd "$(dirname "$0")/../vega"
version=4.16.13
release="$version-r1.2"
target="vendor/shaka-$release"
if [[ -f "$target/shaka-player.compiled.js" ]]; then exit 0; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export npm_config_cache="$work/cache"
curl -fsSL "https://amzndevresources.com/vega/media-player/shaka-rel-v$release-devices_scope.tar.gz" -o "$work/port.tar.gz"
echo "1c06ca1c8502680f2e41609f7feb7483b5a16a78ec670e71a17eb3813e17d120  $work/port.tar.gz" | shasum -a 256 -c -
tar -xzf "$work/port.tar.gz" -C "$work"
git clone --depth 1 --branch "v$version" https://github.com/shaka-project/shaka-player.git "$work/source"
(
  cd "$work/source"
  test "$(git rev-parse HEAD)" = 969d23b040e5e2e19e06d99d27ff6ad2c24fc45f
  git apply ../shaka-rel/shaka-patch/*.patch
  python3 build/build.py --name compiled +@complete -@ui -@polyfillForUI
)
mkdir -p "$target"
cp -R "$work/shaka-rel/src/polyfills" "$target/"
cp "$work/source/dist/shaka-player.compiled.js" "$target/"
