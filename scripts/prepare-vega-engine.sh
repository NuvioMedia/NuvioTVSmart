#!/usr/bin/env bash
# Builds the pinned Nuvio Engine (GPL-3.0) and its Vega turbo module: armv7 for
# the Fire TV sticks, aarch64 for the simulator on Apple Silicon.
# Needs git, CMake, Ninja, Perl and several minutes on the first run.
set -euo pipefail
module=$(cd "$(dirname "$0")/../vega/engine" && pwd)
commit=735b8918a449a7882c8605cf69f1221fdb4e6d54
arch=${1:?usage: $0 armv7|aarch64}
case $arch in
  # Wide file offsets: the C library still defaults to 2 GB files on 32 bits.
  armv7) openssl_target=linux-armv4 arch_flags="-mcpu=cortex-a7 -mthumb -mfpu=neon-vfpv4 -D_FILE_OFFSET_BITS=64" ;;
  aarch64) openssl_target=linux-aarch64 arch_flags="" ;;
  *) echo "Unsupported architecture: $arch" >&2; exit 2 ;;
esac
native=$module/native/$arch
if [[ "$(cat "$native/commit" 2>/dev/null || true)" != "$commit" ]]; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  engine=$work/engine deps=$work/deps out=$work/out
  mkdir -p "$out"
  git clone --quiet https://github.com/NuvioMedia/nuvio-engine.git "$engine"
  git -C "$engine" checkout --quiet --detach "$commit"
  git -C "$engine" apply "$module/compat/clang15.patch"
  bash "$engine/scripts/prepare-native-dependencies.sh" "$deps"
  sysroot=$(vega native sysroot $arch | tail -1)
  toolchain=$(vega native toolchain $arch | tail -1)
  triple=$(vega native target-triple $arch | tail -1)
  resource=$(echo "$toolchain"/$arch/lib/clang/*)
  flags="--target=$triple --sysroot=$sysroot -resource-dir=$resource -fPIC -fstack-protector-strong -fdata-sections -ffunction-sections -Qunused-arguments $arch_flags"
  compat=$module/compat
  jobs=$(sysctl -n hw.ncpu)
  openssl_version=3.5.7
  openssl_sha256=a8c0d28a529ca480f9f36cf5792e2cd21984552a3c8e4aa11a24aa31aeac98e8
  openssl_source=$deps/sources/openssl-$openssl_version
  openssl=$out/openssl
  archive=$deps/downloads/openssl-$openssl_version.tar.gz
  curl -fsSL "https://github.com/openssl/openssl/releases/download/openssl-$openssl_version/openssl-$openssl_version.tar.gz" -o "$archive"
  echo "$openssl_sha256  $archive" | shasum -a 256 -c -
  tar -xzf "$archive" -C "$deps/sources"
  mkdir -p "$out/openssl-build"
  (cd "$out/openssl-build"
    CC="$toolchain/bin/clang" AR="$toolchain/bin/llvm-ar" RANLIB="$toolchain/bin/llvm-ranlib" CFLAGS="$flags -O2" \
      perl "$openssl_source/Configure" $openssl_target --prefix="$openssl" --openssldir=/etc/ssl --libdir=lib \
      no-shared no-tests no-apps no-docs no-module no-legacy no-fips no-comp no-zlib no-zstd no-autoload-config
    make -s -j"$jobs" build_sw && make -s install_dev)
  cat > "$out/toolchain.cmake" <<T
set(CMAKE_SYSTEM_NAME Linux)
set(CMAKE_SYSTEM_PROCESSOR $arch)
set(CMAKE_C_COMPILER "$toolchain/bin/clang")
set(CMAKE_CXX_COMPILER "$toolchain/bin/clang++")
set(CMAKE_AR "$toolchain/bin/llvm-ar" CACHE FILEPATH "")
set(CMAKE_RANLIB "$toolchain/bin/llvm-ranlib" CACHE FILEPATH "")
set(CMAKE_C_FLAGS_INIT "$flags")
set(CMAKE_CXX_FLAGS_INIT "$flags -stdlib=libc++ -D_LIBCPP_ENABLE_EXPERIMENTAL -isystem $compat")
set(CMAKE_FIND_ROOT_PATH "$sysroot")
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
set(THREADS_PREFER_PTHREAD_FLAG ON)
T
  cmake -S "$engine" -B "$out/engine" -G Ninja -DCMAKE_TOOLCHAIN_FILE="$out/toolchain.cmake" -DCMAKE_BUILD_TYPE=Release \
    -DNUVIO_ENGINE_ENABLE_LIBTORRENT=ON -DNUVIO_ENGINE_BUILD_TESTS=OFF \
    -DFETCHCONTENT_SOURCE_DIR_NUVIO_BOOST="$deps/sources/boost_1_86_0" \
    -DFETCHCONTENT_SOURCE_DIR_NUVIO_LIBTORRENT="$deps/sources/libtorrent-2.0.12" \
    -DOPENSSL_ROOT_DIR="$openssl" -DOPENSSL_INCLUDE_DIR="$openssl/include" \
    -DOPENSSL_SSL_LIBRARY="$openssl/lib/libssl.a" -DOPENSSL_CRYPTO_LIBRARY="$openssl/lib/libcrypto.a" -DOPENSSL_USE_STATIC_LIBS=TRUE
  cmake --build "$out/engine" --parallel "$jobs"
  mkdir -p "$native/lib" "$native/include"
  cp -R "$engine/include/nuvio_engine" "$native/include/"
  cp "$openssl/lib/libssl.a" "$openssl/lib/libcrypto.a" "$native/lib/"
  for library in libnuvio_engine.a libtorrent-rasterbar.a; do
    cp "$(find "$out/engine" -name "$library" | head -1)" "$native/lib/"
  done
  echo "$commit" > "$native/commit"
fi

bash "$(dirname "$0")/prepare-vega-audio.sh" "$arch"
bash "$(dirname "$0")/prepare-vega-local.sh" "$arch"
cd "$module"
[[ -d node_modules ]] || npm ci
vega build -b Release -t "$arch"
