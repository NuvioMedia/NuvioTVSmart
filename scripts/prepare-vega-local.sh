#!/usr/bin/env bash
# Builds the pinned Nuvio Usenet Engine (GPL-3.0) with the local services of
# vega/engine/local as a shared library: armv7 for the Fire TV sticks, aarch64
# for the simulator on Apple Silicon. Needs git and CMake; uses the pinned Go
# from PATH or a verified temporary copy. With "test" it runs their tests on this
# computer instead.
set -euo pipefail
module=$(cd "$(dirname "$0")/../vega/engine" && pwd)
commit=aaaf67ef1fd08db4c8e6202816f7a2d51ae10452
go_version=1.27.2
go_sha256=76812b213b1b2302c978d28fa52fa92d541704b9e7d9d5db8002c50e4018c4c5
arch=${1:?usage: $0 armv7|aarch64 [test]}
case $arch in
  armv7) goarch=arm arch_flags="-mcpu=cortex-a7 -mthumb -mfpu=neon-vfpv4" ;;
  aarch64) goarch=arm64 arch_flags="" ;;
  *) echo "Unsupported architecture: $arch" >&2; exit 2 ;;
esac
out=$module/native/$arch/local
stamp=$({ echo "$commit $go_version"; cat "$0" "$module"/local/*.{go,c}; } | shasum -a 256 | cut -c1-64)
[[ "${2:-}" == test || "$(cat "$out/stamp" 2>/dev/null || true)" != "$stamp" ]] || exit 0

work=$(mktemp -d)
trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT
go=$(command -v go || true)
if [[ -z "$go" || "$(GOTOOLCHAIN=local "$go" env GOVERSION)" != "go$go_version" ]]; then
  curl -fsSL "https://go.dev/dl/go$go_version.darwin-arm64.tar.gz" -o "$work/go.tar.gz"
  echo "$go_sha256  $work/go.tar.gz" | shasum -a 256 -c -
  tar -xzf "$work/go.tar.gz" -C "$work"
  go=$work/go/bin/go
  export GOPATH=$work/gopath
fi
engine=$work/engine
git clone --quiet https://github.com/NuvioMedia/nuvio-usenet-engine.git "$engine"
git -C "$engine" checkout --quiet --detach "$commit"
mkdir "$engine/cmd/nuvio-vega"
cp "$module"/local/*.{go,c} "$engine/cmd/nuvio-vega/"
if [[ "${2:-}" == test ]]; then
  cd "$engine" && GOTOOLCHAIN=local "$go" test -race ./cmd/nuvio-vega
  exit
fi

sysroot=$(vega native sysroot "$arch" | tail -1)
toolchain=$(vega native toolchain "$arch" | tail -1)
triple=$(vega native target-triple "$arch" | tail -1)
resource=$(echo "$toolchain"/$arch/lib/clang/*)
flags="--target=$triple --sysroot=$sysroot -resource-dir=$resource -fPIC -ffunction-sections -fdata-sections -Qunused-arguments $arch_flags"
cat > "$work/toolchain.cmake" <<T
set(CMAKE_SYSTEM_NAME Linux)
set(CMAKE_SYSTEM_PROCESSOR $arch)
set(CMAKE_C_COMPILER "$toolchain/bin/clang")
set(CMAKE_CXX_COMPILER "$toolchain/bin/clang++")
set(CMAKE_AR "$toolchain/bin/llvm-ar" CACHE FILEPATH "")
set(CMAKE_RANLIB "$toolchain/bin/llvm-ranlib" CACHE FILEPATH "")
set(CMAKE_C_FLAGS_INIT "$flags")
set(CMAKE_CXX_FLAGS_INIT "$flags -stdlib=libc++")
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
T
cmake -S "$engine/third_party/rapidyenc-native" -B "$work/rapidyenc" -DCMAKE_TOOLCHAIN_FILE="$work/toolchain.cmake" \
  -DTARGET_ARCH="$goarch" -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DDISABLE_SHARED=ON -DDISABLE_TOOL=ON -DDISABLE_CRC=ON
cmake --build "$work/rapidyenc" --target rapidyenc_static --parallel "$(sysctl -n hw.ncpu)"
# The vendored wrapper links prebuilt desktop archives; the shell links the one built here.
sed -i '' '/^#cgo linux,!android/d' "$engine/third_party/rapidyenc/cgo.go"

mkdir -p "$out"
(cd "$engine" && env CGO_ENABLED=1 GOOS=linux GOARCH=$goarch GOARM=7 GOTOOLCHAIN=local \
  CC="$toolchain/bin/clang" CXX="$toolchain/bin/clang++" AR="$toolchain/bin/llvm-ar" \
  CGO_CFLAGS="$flags -O2" CGO_CXXFLAGS="$flags -O2" \
  CGO_LDFLAGS="$flags -fuse-ld=lld $work/rapidyenc/rapidyenc_static/librapidyenc.a -Wl,-z,defs -Wl,-z,max-page-size=65536" \
  "$go" build -trimpath -buildvcs=false -buildmode=c-shared -ldflags="-s -w -buildid=" \
  -o "$out/libnuvio_local.so" ./cmd/nuvio-vega)
(cd "$engine" && for notice in LICENSE NOTICE.md licenses/*; do
  printf '\n===== %s =====\n\n' "$notice"
  cat "$notice"
done) > "$out/LICENSES.txt"
echo "$stamp" > "$out/stamp"
